const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, PUT, DELETE, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};

const PORTONE_API_SECRET = Deno.env.get("PORTONE_API_SECRET") ?? "";
const PORTONE_STORE_ID = Deno.env.get("VITE_PORTONE_STORE_ID") ?? Deno.env.get("PORTONE_STORE_ID") ?? "";
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SERVICE_ROLE_KEY = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";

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
    iss: PORTONE_STORE_ID || "store-11f4c1d7-6284-4f3a-85ba-eaef0cd6d858",
    sub: PORTONE_API_SECRET,
    iat: now - 60,
    exp: now + 10 * 60,
  }));
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(PORTONE_API_SECRET),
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

interface ChargeRequest {
  userId: string;
  planId: string;
  billingKey: string;
  paymentId: string;
  amount: number;
  orderName: string;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 200, headers: corsHeaders });
  }

  try {
    const body = (await req.json()) as ChargeRequest;
    const { userId, planId, billingKey, paymentId, amount, orderName } = body;

    if (!billingKey || !paymentId || !amount) {
      return new Response(JSON.stringify({ error: "필수 파라미터가 누락되었습니다." }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    if (!PORTONE_API_SECRET) {
      return new Response(JSON.stringify({ error: "PORTONE_API_SECRET이 설정되지 않았습니다." }), {
        status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    const chargeRes = await fetch(`https://api.portone.io/v2/payments/${encodeURIComponent(paymentId)}/instant`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "Authorization": `Bearer ${await portoneToken()}`,
      },
      body: JSON.stringify({
        storeId: PORTONE_STORE_ID,
        billingKey,
        orderName,
        amount: { total: amount },
        currency: "KRW",
        customer: { id: userId },
      }),
    });

    const chargeData = await chargeRes.json();

    if (!chargeRes.ok) {
      const errMsg = chargeData.message || chargeData.error?.message || "결제 승인 실패";
      if (SUPABASE_URL && SERVICE_ROLE_KEY) {
        await fetch(`${SUPABASE_URL}/rest/v1/subscription_payments`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "apikey": SERVICE_ROLE_KEY,
            "Authorization": `Bearer ${SERVICE_ROLE_KEY}`,
          },
          body: JSON.stringify({
            user_id: userId,
            plan_id: planId,
            portone_payment_id: paymentId,
            amount,
            status: "failed",
            error_message: errMsg,
          }),
        });
      }
      return new Response(JSON.stringify({ error: errMsg }), {
        status: 400, headers: { ...corsHeaders, "Content-Type": "application/json" },
      });
    }

    return new Response(JSON.stringify({ ok: true, paymentId, status: chargeData.status ?? "paid" }), {
      status: 200, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  } catch (e) {
    return new Response(JSON.stringify({ error: e.message || "서버 오류" }), {
      status: 500, headers: { ...corsHeaders, "Content-Type": "application/json" },
    });
  }
});
