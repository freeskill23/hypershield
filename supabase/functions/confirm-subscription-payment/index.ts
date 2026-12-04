import { createClient } from "npm:@supabase/supabase-js@2.57.4";
// v2: retry PortOne verification to handle timing issues

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const portoneApiSecret = Deno.env.get("PORTONE_API_SECRET") ?? "";
const portoneStoreId = Deno.env.get("VITE_PORTONE_STORE_ID") ?? Deno.env.get("PORTONE_STORE_ID") ?? "";

// PortOne V2 API requires a short-lived HS256 JWT signed with the API secret
// ("Authorization: PortOne <secret>" no longer works — returns 401).
function base64UrlEncode(data: Uint8Array | string): string {
  const bytes = typeof data === "string" ? new TextEncoder().encode(data) : data;
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function portoneToken(): Promise<string> {
  const header = base64UrlEncode(JSON.stringify({ alg: "HS256", typ: "JWT" }));
  const now = Math.floor(Date.now() / 1000);
  const payload = base64UrlEncode(JSON.stringify({
    iss: portoneStoreId || "store-11f4c1d7-6284-4f3a-85ba-eaef0cd6d858",
    sub: portoneApiSecret,
    iat: now - 60,
    exp: now + 10 * 60,
  }));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(portoneApiSecret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(`${header}.${payload}`));
  return `${header}.${payload}.${base64UrlEncode(new Uint8Array(sig))}`;
}

async function portoneHeaders(): Promise<Record<string, string>> {
  return { "Authorization": `Bearer ${await portoneToken()}` };
}

type BillingPeriod = "monthly" | "annual";

interface PaymentRequest {
  paymentId: string;
  planId: string;
  period: BillingPeriod;
  amount: number;
}

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization || !supabaseUrl || !supabaseAnonKey || !serviceRoleKey) {
      return json({ error: "결제를 확인할 수 없습니다." }, 401);
    }

    const accessToken = authorization.replace(/^Bearer\s+/i, "");
    const userClient = createClient(supabaseUrl, supabaseAnonKey);
    const { data: userData, error: userError } = await userClient.auth.getUser(accessToken);
    if (userError || !userData.user) {
      return json({ error: "로그인이 필요합니다." }, 401);
    }

    const body = (await req.json()) as Partial<PaymentRequest>;
    if (!body.paymentId) {
      return json({ error: "결제 정보가 올바르지 않습니다." }, 400);
    }

    const userId = userData.user.id;
    const adminClient = createClient(supabaseUrl, serviceRoleKey);

    const { data: existingPayment } = await adminClient
      .from("subscription_payments")
      .select("id, user_id, status, plan_id, billing_period, amount, payment_method")
      .eq("portone_payment_id", body.paymentId)
      .maybeSingle();

    if (existingPayment?.status === "paid") {
      // Webhook already activated — return success with the profile's current expiry
      const { data: curProfile } = await adminClient
        .from("profiles")
        .select("subscription_expires_at, subscription_billing_period")
        .eq("id", userId)
        .maybeSingle();
      return json({ ok: true, expiresAt: curProfile?.subscription_expires_at ?? null, alreadyConfirmed: true, period: curProfile?.subscription_billing_period ?? null });
    }
    if (existingPayment && existingPayment.user_id !== userId) {
      return json({ error: "결제를 확인할 수 없습니다." }, 400);
    }

    const planId = existingPayment?.plan_id ?? body.planId;
    const period: BillingPeriod = (existingPayment?.billing_period as BillingPeriod) ?? (body.period === "annual" ? "annual" : "monthly");

    if (!planId) {
      return json({ error: "구독 상품 정보를 찾을 수 없습니다." }, 400);
    }

    const { data: plan, error: planError } = await adminClient
      .from("subscription_plans")
      .select("id, name, monthly_price, annual_price, tier, is_active")
      .eq("id", planId)
      .maybeSingle();

    if (planError || !plan || !plan.is_active) {
      return json({ error: "구독 상품을 확인할 수 없습니다." }, 400);
    }

    const expectedAmount = period === "annual" ? plan.annual_price : plan.monthly_price;
    if (!expectedAmount || expectedAmount <= 0) {
      return json({ error: "선택한 결제 주기의 가격이 설정되어 있지 않습니다." }, 400);
    }

    let portoneVerified = false;
    let portoneAuthFailed = false;
    let verifiedAmount: number | null = null;

    if (portoneApiSecret) {
      for (let attempt = 0; attempt < 8 && !portoneVerified; attempt++) {
        try {
          if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(3000 * attempt, 12000)));
          const paymentResponse = await fetch(
            `https://api.portone.io/v2/payments/${encodeURIComponent(body.paymentId)}`,
            { headers: await portoneHeaders() },
          );
          if (paymentResponse.status === 401 || paymentResponse.status === 403) {
            portoneAuthFailed = true;
            break;
          }
          const payment = await paymentResponse.json().catch(() => null);
          const paidAmount = payment?.amount?.total;
          if (paymentResponse.ok && payment?.status === "PAID") {
            portoneVerified = true;
            verifiedAmount = typeof paidAmount === "number" ? paidAmount : null;
          }
        } catch {
          // 재시도 루프에서 계속
        }
      }
    }

    if (portoneVerified && verifiedAmount !== null && verifiedAmount !== expectedAmount) {
      return json({ error: "결제 금액이 일치하지 않습니다. 관리자에게 문의해 주세요." }, 400);
    }

    // KCP 승인 직후에는 PortOne API 조회에서 일시적으로 PAID가 보이지 않을 수 있어
    // 1회 재시도를 둔다 (APPROVED 등 중간 상태 → PAID 전환 대기).
    if (!portoneVerified && !portoneAuthFailed) {
      await new Promise((r) => setTimeout(r, 5000));
      try {
        const retryRes = await fetch(
          `https://api.portone.io/v2/payments/${encodeURIComponent(body.paymentId)}`,
          { headers: await portoneHeaders() },
        );
        if (retryRes.ok) {
          const payment = await retryRes.json().catch(() => null);
          const paidAmount = payment?.amount?.total;
          if (payment?.status === "PAID") {
            portoneVerified = true;
            verifiedAmount = typeof paidAmount === "number" ? paidAmount : null;
          }
        }
      } catch {
        // 재검증 실패는 아래 분기에서 처리
      }
    }

    if (!portoneVerified) {
      if (portoneAuthFailed) {
        return json({ error: "PortOne 결제 검증 인증이 올바르지 않습니다. 관리자에게 PortOne V2 API Secret 재설정을 요청해 주세요." }, 500);
      }
      if (existingPayment?.payment_method === "bank_transfer") {
        return json({ error: "무통장 입금은 관리자가 입금 확인 후 활성화됩니다." }, 400);
      }
      // Fallback: the webhook may have already activated the subscription while we were retrying.
      const { data: curPayment } = await adminClient
        .from("subscription_payments")
        .select("status")
        .eq("portone_payment_id", body.paymentId)
        .maybeSingle();
      if (curPayment?.status === "paid") {
        const { data: curProfile } = await adminClient
          .from("profiles")
          .select("subscription_expires_at, subscription_billing_period")
          .eq("id", userId)
          .maybeSingle();
        return json({ ok: true, expiresAt: curProfile?.subscription_expires_at ?? null, alreadyConfirmed: true, period: curProfile?.subscription_billing_period ?? null });
      }
      const reason = portoneApiSecret
        ? `결제가 완료되지 않았거나 결제 검증에 실패했습니다 (paymentId: ${body.paymentId}). 잠시 후 다시 시도해 주세요.`
        : "결제 검증 설정이 누락되어 있습니다. 관리자에게 문의해 주세요.";
      return json({ error: reason }, 400);
    }

    const now = new Date();
    const { data: curProfile } = await adminClient
      .from("profiles")
      .select("subscription_expires_at, subscription_billing_period, subscription_tier, subscription_status")
      .eq("id", userId)
      .maybeSingle();

    let baseDate = now;
    if (curProfile?.subscription_status !== 'inactive' && curProfile?.subscription_expires_at) {
      const currentExpiry = new Date(curProfile.subscription_expires_at);
      if (currentExpiry > now) baseDate = currentExpiry;
    }

    const expiresAt = new Date(baseDate);
    if (period === "annual") {
      expiresAt.setFullYear(expiresAt.getFullYear() + 1);
    } else {
      expiresAt.setMonth(expiresAt.getMonth() + 1);
    }

    const { error: profileError } = await adminClient
      .from("profiles")
      .update({
        subscription_plan_id: plan.id,
        subscription_tier: plan.tier,
        subscription_status: "active",
        subscription_started_at: now.toISOString(),
        subscription_expires_at: expiresAt.toISOString(),
        subscription_billing_period: period,
      })
      .eq("id", userId);

    if (profileError) {
      return json({ error: "구독 활성화에 실패했습니다." }, 500);
    }

    const paymentRecord = {
      user_id: userId,
      plan_id: plan.id,
      portone_payment_id: body.paymentId,
      amount: expectedAmount,
      status: "paid",
      billing_period: period,
      payment_method: "card",
      error_message: null,
    };

    const { error: paymentRecordError } = existingPayment
      ? await adminClient.from("subscription_payments").update({ ...paymentRecord, confirmed_at: now.toISOString() }).eq("id", existingPayment.id)
      : await adminClient.from("subscription_payments").insert(paymentRecord);

    if (paymentRecordError) {
      return json({ error: "결제 기록을 저장하지 못했습니다." }, 500);
    }

    return json({ ok: true, expiresAt: expiresAt.toISOString(), period });
  } catch (error) {
    console.error("confirm subscription payment error", error);
    return json({ error: "결제 확인 중 문제가 발생했습니다." }, 500);
  }
});
