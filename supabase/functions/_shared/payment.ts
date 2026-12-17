import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const url = Deno.env.get("SUPABASE_URL") ?? "";
const anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const role = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const secret = Deno.env.get("PORTONE_API_SECRET") ?? "";
const channelType = Deno.env.get("PORTONE_EXPECTED_CHANNEL_TYPE") === "TEST" ? "TEST" : "LIVE";
const channel = Deno.env.get("PORTONE_CHANNEL_KEY") ?? Deno.env.get("VITE_PORTONE_CHANNEL_KEY") ?? "";
const store = Deno.env.get("PORTONE_STORE_ID") ?? Deno.env.get("VITE_PORTONE_STORE_ID") ?? "";
export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Client-Info, Apikey",
};
export const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, "Content-Type": "application/json" },
});
export const admin = () => {
  if (!url || !role) throw new Error("DB_CONFIG");
  return createClient(url, role, { auth: { persistSession: false, autoRefreshToken: false } });
};
export async function currentUser(req: Request) {
  const token = req.headers.get("Authorization")?.replace(/^Bearer\s+/i, "");
  if (!token || !url || !anon) return null;
  const { data, error } = await createClient(url, anon, { auth: { persistSession: false } }).auth.getUser(token);
  return error ? null : data.user;
}
export const validId = (id: unknown): id is string => typeof id === "string" && /^[A-Za-z0-9_-]{1,40}$/.test(id);
export const validUuid = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);

let cached: { token: string; expires: number } | undefined;
async function accessToken() {
  if (cached && Date.now() < cached.expires) return cached.token;
  if (!secret) throw new Error("PORTONE_CONFIG");
  const response = await fetch("https://api.portone.io/login/api-secret", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiSecret: secret }), signal: AbortSignal.timeout(6000),
  });
  const body = await response.json().catch(() => null);
  if (!response.ok || typeof body?.accessToken !== "string") throw new Error("PORTONE_AUTH_" + response.status);
  cached = { token: body.accessToken, expires: Date.now() + 30000 };
  return cached.token;
}

export async function lookupPayment(id: string) {
  if (!store) throw new Error("PORTONE_STORE_CONFIG");
  const target = "https://api.portone.io/payments/" + encodeURIComponent(id) + "?storeId=" + encodeURIComponent(store);
  let response = await fetch(target, { headers: { Authorization: "Bearer " + await accessToken() }, signal: AbortSignal.timeout(7000) });
  if (response.status === 401) {
    cached = undefined;
    response = await fetch(target, { headers: { Authorization: "Bearer " + await accessToken() }, signal: AbortSignal.timeout(7000) });
  }
  if (response.status === 404) return { status: "NOT_FOUND" };
  if (!response.ok) throw new Error("PORTONE_LOOKUP_" + response.status);
  const payment = await response.json();
  if (payment.id !== id || payment.storeId !== store) throw new Error("PORTONE_ID_MISMATCH");
  return payment;
}

export async function findPayment(id: string) {
  const db = admin();
  const queries = await Promise.all([
    db.from("orders").select("id,user_id,status,total_amount,payment_method,payment_prepared_secure").eq("portone_payment_id", id).limit(2),
    db.from("guest_orders").select("id,user_id,status,total_amount,payment_method,payment_prepared_secure").eq("portone_payment_id", id).limit(2),
    db.from("subscription_payments").select("id,user_id,status,amount,payment_method,payment_prepared_secure").eq("portone_payment_id", id).limit(2),
  ]);
  if (queries.some(q => q.error)) throw new Error("DB_LOOKUP");
  const kinds = ["order", "guest", "subscription"];
  const matches = queries.flatMap((q, i) => (q.data ?? []).map(row => ({ ...row, kind: kinds[i] })));
  if (matches.length > 1) throw new Error("DUPLICATE_PAYMENT_ID");
  return matches[0] ?? null;
}

export async function reconcile(id: string, row: NonNullable<Awaited<ReturnType<typeof findPayment>>>) {
  if (row.payment_method !== "card") throw new Error("NOT_CARD");
  const payment = await lookupPayment(id);
  if (payment.status !== "PAID") {
    const terminal = ["FAILED", "CANCELLED"].includes(payment.status);
    // Do not alter local order from unconfirmed or partially cancelled data.
    return { ok: false, state: terminal ? "terminal" : "pending", status: payment.status };
  }
  const expected = Number("amount" in row ? row.amount : row.total_amount);
  const verified = payment.amount?.total;
  if (!Number.isSafeInteger(verified) || verified <= 0 || verified !== expected || payment.currency !== "KRW") {
    throw new Error("PAYMENT_AMOUNT_OR_CURRENCY_MISMATCH");
  }
  // Legacy pending records were prepared under browser-writable policies.
  // Do not grant benefits or fulfill them automatically without manual review.
  if (row.status === "pending" && !row.payment_prepared_secure) {
    return { ok:false, state:"review", status:"PAID", error:"과거 결제 승인 확인: 기존 주문 정보와 중복 반영 여부를 관리자에서 확인해야 합니다." };
  }
  if (row.status === "paid" && !row.payment_prepared_secure) return {ok:true,state:"paid",status:"PAID",alreadyConfirmed:true};
  if (!channel || payment.channel?.type !== channelType || payment.channel?.key !== channel || payment.method?.type !== "PaymentMethodCard" || payment.billingKey) {
    throw new Error("PAYMENT_CHANNEL_OR_METHOD_MISMATCH");
  }
  const { data, error } = await admin().rpc("finalize_verified_card_payment", {
    p_kind: row.kind, p_id: row.id, p_payment_id: id, p_amount: verified,
  });
  if (error || !data?.ok) {
    console.error("payment finalize failed", error?.code ?? data?.state ?? "unknown");
    throw new Error("DB_FINALIZE");
  }
  return { ...data, ok: true, state: "paid", status: "PAID" };
}

export function failure(error: unknown) {
  console.error("payment check failed", error instanceof Error ? error.message : "unknown");
  return json({ ok: false, state: "pending", error: "결제 확인이 지연되고 있습니다. 다시 결제하지 말고 잠시 후 확인해 주세요." }, 503);
}

export async function confirm(req: Request, onlySubscription = false) {
  if (req.method === "OPTIONS") return new Response(null, { headers: cors });
  if (req.method !== "POST") return json({ ok: false }, 405);
  try {
    const body = await req.json();
    if (!validId(body.paymentId)) return json({ ok: false, error: "결제 정보가 올바르지 않습니다." }, 400);
    const row = await findPayment(body.paymentId);
    if (!row || (onlySubscription && row.kind !== "subscription")) return json({ ok: false, error: "결제 내역을 찾을 수 없습니다." }, 404);
    if (row.kind === "guest") {
      if (!validUuid(body.orderId) || body.orderId !== row.id) {
        const user = await currentUser(req);
        if (!user) return json({ ok: false }, 403);
        const { data: profile } = await admin().from("profiles").select("role").eq("id", user.id).maybeSingle();
        if (profile?.role !== "admin") return json({ ok: false }, 403);
      }
    } else {
      const user = await currentUser(req);
      if (!user) return json({ ok: false, state: "auth", error: "로그인 후 기존 결제를 확인해 주세요." }, 401);
      if (user.id !== row.user_id) {
        const { data: profile } = await admin().from("profiles").select("role").eq("id", user.id).maybeSingle();
        if (profile?.role !== "admin") return json({ ok: false }, 403);
      }
      if (body.orderId && body.orderId !== row.id) return json({ ok: false }, 403);
    }
    return json(await reconcile(body.paymentId, row));
  } catch (error) { return failure(error); }
}
