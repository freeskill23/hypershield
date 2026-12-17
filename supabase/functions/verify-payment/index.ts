import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const PORTONE_API_SECRET = Deno.env.get("PORTONE_API_SECRET") ?? "";
// verify_jwt=false: 비회원 공동구매 검증은 게스트 주문 토큰(guest:<order>:<paymentId>)으로
// 자체 인증하므로 게이트웨이 JWT 검증을 거치지 않는다 (함수 내부에서 검증 수행).
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_ANON_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" },
  });
}

async function portoneAccessToken(): Promise<string> {
  const response = await fetch("https://api.portone.io/login/api-secret", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiSecret: PORTONE_API_SECRET }),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.accessToken !== "string") {
    throw new Error(`PortOne 인증 실패 (${response.status})`);
  }
  return body.accessToken;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const authorization = req.headers.get("Authorization");
    if (!authorization || !SUPABASE_URL || !SUPABASE_ANON_KEY || !SERVICE_ROLE_KEY) {
      return json({ ok: false, error: "결제를 확인할 수 없습니다." }, 401);
    }

    // 비회원 게스트 주문은 게스트 토큰(주문 생성 시 발급)으로도 검증할 수 있다.
    const accessToken = authorization.replace(/^Bearer\s+/i, "");
    const isGuestToken = accessToken.startsWith("guest:");
    let guestOrderId: string | null = null;
    if (isGuestToken) {
      // guest:<orderUuid>:<portonePaymentId> 형식 — 주문별 1회용 식별 토큰
      const parts = accessToken.split(":");
      if (parts.length !== 3) {
        return json({ ok: false, error: "로그인이 필요합니다." }, 401);
      }
      guestOrderId = parts[1];
    }
    const userClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
    let authUserId: string | null = null;
    if (!isGuestToken) {
      const { data: authData, error: authError } = await userClient.auth.getUser(accessToken);
      if (authError || !authData.user) {
        return json({ ok: false, error: "로그인이 필요합니다." }, 401);
      }
      authUserId = authData.user.id;
    }

    const body = await req.json();
    const paymentId = typeof body?.paymentId === "string" ? body.paymentId : "";
    const orderId = typeof body?.orderId === "string" ? body.orderId : "";
    if (!paymentId || !orderId) {
      return json({ ok: false, error: "결제 정보가 올바르지 않습니다." }, 400);
    }

    if (!PORTONE_API_SECRET) {
      return json({ ok: false, error: "결제 검증 설정이 완료되지 않았습니다." }, 500);
    }

    const adminClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY);

    // 회원 주문(orders)과 비회원 주문(guest_orders)을 모두 확인
    let order: any = null;
    let orderError: any = null;
    {
      const res = await adminClient
        .from("orders")
        .select("id, user_id, status, total_amount, portone_payment_id")
        .eq("id", orderId)
        .maybeSingle();
      order = res.data;
      orderError = res.error;
    }
    if (!order && !orderError) {
      const guestRes = await adminClient
        .from("guest_orders")
        .select("id, user_id, status, total_amount, portone_payment_id")
        .eq("id", orderId)
        .maybeSingle();
      order = guestRes.data;
      orderError = guestRes.error;
    }

    if (orderError) {
      console.error("verify-payment: order lookup failed", orderError);
      return json({ ok: false, error: "주문 정보를 확인하지 못했습니다." }, 500);
    }
    if (!order || order.portone_payment_id !== paymentId) {
      return json({ ok: false, error: "주문 정보를 확인하지 못했습니다." }, 403);
    }
    // 비회원 주문: 주문 생성 시 발급한 게스트 토큰과 주문번호가 일치해야 한다.
    if (order.user_id) {
      if (!authUserId || order.user_id !== authUserId) {
        return json({ ok: false, error: "주문 정보를 확인하지 못했습니다." }, 403);
      }
    } else {
      if (!isGuestToken || guestOrderId !== order.id) {
        return json({ ok: false, error: "주문 정보를 확인하지 못했습니다." }, 403);
      }
    }
    const isGuestOrder = !order.user_id;
    if (order.status === "paid") return json({ ok: true, paid: true, alreadyConfirmed: true });
    if (order.status !== "pending") {
      return json({ ok: false, error: "현재 결제할 수 없는 주문 상태입니다." }, 409);
    }

    const portoneToken = await portoneAccessToken();
    let paidPayment: any = null;
    let lastError = "";

    for (let attempt = 0; attempt < 4 && !paidPayment; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(2000 * attempt, 6000)));
      try {
        const verifyRes = await fetch(
          `https://api.portone.io/payments/${encodeURIComponent(paymentId)}`,
          { method: "GET", headers: { Authorization: `Bearer ${portoneToken}` } },
        );
        const payment = await verifyRes.json().catch(() => null);
        if (verifyRes.ok && payment?.status === "PAID") {
          const paidAmount = Number(payment?.amount?.total);
          if (!Number.isFinite(paidAmount) || paidAmount !== Number(order.total_amount)) {
            return json({ ok: false, error: "결제 금액이 주문 금액과 일치하지 않습니다." }, 409);
          }
          paidPayment = payment;
          break;
        }
        lastError = verifyRes.ok ? `결제 상태: ${payment?.status ?? "알 수 없음"}` : `PortOne 응답 오류 (${verifyRes.status})`;
        if (["FAILED", "CANCELLED", "REFUNDED"].includes(payment?.status)) break;
      } catch (error) {
        console.error("verify-payment: PortOne lookup failed", error);
        lastError = "결제 확인 서버에 연결하지 못했습니다.";
      }
    }

    if (!paidPayment) {
      return json({ ok: false, error: `결제가 아직 확인되지 않았습니다. ${lastError}` }, 400);
    }

    let updateQuery: any = adminClient
      .from(isGuestOrder ? "guest_orders" : "orders")
      .update({ status: "paid", ...(isGuestOrder ? { paid_at: new Date().toISOString() } : {}) })
      .eq("id", orderId)
      .eq("status", "pending");
    if (!isGuestOrder) updateQuery = updateQuery.eq("user_id", authUserId!);
    const { data: updatedOrder, error: updateError } = await updateQuery.select("id").maybeSingle();

    if (updateError) {
      console.error("verify-payment: order update failed", updateError);
      return json({ ok: false, error: "결제는 확인되었지만 주문 완료 처리에 실패했습니다." }, 409);
    }

    if (!updatedOrder) {
      const { data: currentOrder } = await adminClient
        .from(isGuestOrder ? "guest_orders" : "orders")
        .select("status")
        .eq("id", orderId)
        .maybeSingle();
      if (currentOrder?.status !== "paid") {
        return json({ ok: false, error: "결제는 확인되었지만 주문 완료 처리에 실패했습니다." }, 409);
      }
    }

    // 공동구매 주문: 결제가 확인된 건만 판매 실적에 반영 (결제ID unique — 중복 반영은 멱등하게 무시)
    {
      const { error: markError } = await adminClient.rpc("group_buy_mark_paid", {
        p_order_id: isGuestOrder ? null : orderId,
        p_guest_order_id: isGuestOrder ? orderId : null,
        p_portone_payment_id: paymentId,
      });
      if (markError) console.error("verify-payment: group_buy_mark_paid failed", markError);
    }

    return json({ ok: true, paid: true });
  } catch (error) {
    console.error("verify-payment error", error);
    return json({ ok: false, error: "결제 확인 중 문제가 발생했습니다." }, 500);
  }
});
