import { createClient } from "npm:@supabase/supabase-js@2.57.4";

// 공동구매 사업자 확인 엣지 함수
// - 등록증 OCR은 무료 공공 방식이 없어 사용자 확인/수정 입력 + 국세청 진위확인 조합으로 처리
// - 국세청 사업자등록 상태조회 API (공공데이터포털, 무료) — NTS_SERVICE_KEY 시크릿 필요
// - API 키 미설정 또는 검증 실패 시 nts_status='manual' 로 저장해 관리자 수동 확인 대기
// - 검증되지 않은 사업자를 자동 승인하지 않는다

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const NTS_SERVICE_KEY = Deno.env.get("NTS_SERVICE_KEY") ?? "";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

function digitsOnly(s: string): string {
  return (s ?? "").replace(/\D/g, "");
}

// 사업자등록번호 10자리 체크섬 (국세청 검증 알고리즘)
function isValidBusinessNumber(no: string): boolean {
  const digits = digitsOnly(no);
  if (digits.length !== 10) return false;
  const weights = [1, 3, 7, 1, 3, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) {
    sum += Number(digits[i]) * weights[i];
  }
  const check = (10 - ((sum + Math.floor((Number(digits[8]) * 5) / 10)) % 10)) % 10;
  return check === Number(digits[9]);
}

async function checkNts(businessNumber: string): Promise<{
  ok: boolean;
  status: "verified" | "failed" | "manual";
  message: string;
  apiConfigured: boolean;
}> {
  if (!NTS_SERVICE_KEY) {
    return { ok: false, status: "manual", message: "국세청 확인 키가 설정되지 않아 관리자 확인이 필요합니다.", apiConfigured: false };
  }
  try {
    const url = `https://api.odcloud.kr/api/nts-businessman/v1/status?serviceKey=${encodeURIComponent(NTS_SERVICE_KEY)}&returnMsg=`;
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", accept: "application/json" },
      body: JSON.stringify({ b_no: [digitsOnly(businessNumber)] }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || body?.status_code !== "OK" || !Array.isArray(body?.data) || body.data.length === 0) {
      return { ok: false, status: "manual", message: `국세청 확인 실패 (${res.status})`, apiConfigured: true };
    }
    const stt = String(body.data[0]?.b_stt ?? "");
    const bno = String(body.data[0]?.b_no ?? "");
    // b_stt: 01=등록(영업중), 02=휴폐업, 03=확인불가 등
    if (bno !== digitsOnly(businessNumber)) {
      return { ok: false, status: "failed", message: "국세청에 없는 사업자등록번호입니다.", apiConfigured: true };
    }
    if (stt === "01") {
      return { ok: true, status: "verified", message: "영업중인 사업자등록번호가 확인되었습니다.", apiConfigured: true };
    }
    return { ok: false, status: "failed", message: `사업자 상태가 영업중이 아닙니다 (${stt}).`, apiConfigured: true };
  } catch (e) {
    console.error("NTS check error", e);
    return { ok: false, status: "manual", message: "국세청 확인 중 오류가 발생해 관리자 확인이 필요합니다.", apiConfigured: true };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 200, headers: corsHeaders });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  try {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
      return json({ ok: false, error: "서버 설정 오류" }, 500);
    }

    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object") return json({ ok: false, error: "요청이 올바르지 않습니다." }, 400);

    const groupBuyId: string | null = typeof body.groupBuyId === "string" ? body.groupBuyId : null;
    const businessNumber = digitsOnly(String(body.businessNumber ?? ""));
    const companyName = String(body.companyName ?? "").trim().slice(0, 100);
    const representativeName = String(body.representativeName ?? "").trim().slice(0, 50);
    const openedAt = String(body.openedAt ?? "").trim().slice(0, 20) || null;
    const licensePath: string | null = typeof body.licensePath === "string" ? body.licensePath : null;
    const ocrStatus = body.ocrStatus === "failed" || body.ocrStatus === "manual_input" ? body.ocrStatus : "success";

    if (!groupBuyId) return json({ ok: false, error: "공동구매 정보가 없습니다." }, 400);
    if (!isValidBusinessNumber(businessNumber)) {
      return json({ ok: false, error: "사업자등록번호 형식이 올바르지 않습니다 (10자리)." }, 400);
    }
    if (!companyName) return json({ ok: false, error: "상호명을 입력해 주세요." }, 400);
    if (!licensePath) return json({ ok: false, error: "사업자등록증을 첨부해 주세요." }, 400);

    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // 회원/비회원 식별
    let userId: string | null = null;
    const authHeader = req.headers.get("Authorization");
    if (authHeader && !authHeader.replace(/^Bearer\s+/i, "").startsWith("guest:")) {
      const anonClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
      const { data } = await anonClient.auth.getUser(authHeader.replace(/^Bearer\s+/i, ""));
      if (data?.user) userId = data.user.id;
    }

    // 이미 승인된 사업자회원이면 즉시 구매 가능
    if (userId) {
      const { data: profile } = await adminClient
        .from("profiles")
        .select("b2b_status")
        .eq("id", userId)
        .maybeSingle();
      if (profile?.b2b_status === "approved") {
        return json({ ok: true, ntsStatus: "verified", alreadyApproved: true, message: "승인된 사업자회원입니다." });
      }
    }

    const nts = await checkNts(businessNumber);

    // 비회원용 게스트 토큰 발급 (검증 후 구매 권한 확인에 사용)
    const guestToken = userId ? null : `gbv-${crypto.randomUUID()}`;

    const { data: inserted, error: insertError } = await adminClient
      .from("group_buy_biz_verifications")
      .insert({
        group_buy_id: groupBuyId,
        user_id: userId,
        guest_token: guestToken,
        business_number: businessNumber,
        company_name: companyName,
        representative_name: representativeName || null,
        opened_at: openedAt,
        license_path: licensePath,
        ocr_status: ocrStatus,
        nts_status: nts.status,
        nts_checked_at: nts.status === "verified" || nts.status === "failed" ? new Date().toISOString() : null,
        nts_message: nts.message,
      })
      .select("id, nts_status, guest_token, business_number, company_name, representative_name, opened_at")
      .single();

    if (insertError || !inserted) {
      console.error("gbv insert error", insertError);
      return json({ ok: false, error: "사업자 확인 요청 저장에 실패했습니다." }, 500);
    }

    return json({
      ok: true,
      verificationId: inserted.id,
      ntsStatus: inserted.nts_status,
      guestToken: inserted.guest_token,
      alreadyApproved: false,
      ntsConfigured: nts.apiConfigured,
      message: nts.message,
      extracted: {
        businessNumber: inserted.business_number,
        companyName: inserted.company_name,
        representativeName: inserted.representative_name,
        openedAt: inserted.opened_at,
      },
    });
  } catch (error) {
    console.error("group-buy-verify-biz error", error);
    return json({ ok: false, error: "사업자 확인 중 문제가 발생했습니다." }, 500);
  }
});
