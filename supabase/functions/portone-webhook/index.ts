import * as PortOne from "npm:@portone/server-sdk@0.20.4";
import { findPayment, reconcile, validId } from "../_shared/payment.ts";

Deno.serve(async (req) => {
  if (req.method !== "POST") return new Response(null, { status: 405 });
  const secret = Deno.env.get("PORTONE_WEBHOOK_SECRET");
  if (!secret) return new Response("Webhook not configured", { status: 503 });
  let webhook: any;
  try {
    webhook = await PortOne.Webhook.verify(secret, await req.text(), Object.fromEntries(req.headers));
  } catch {
    return new Response("Invalid signature", { status: 400 });
  }
  if (webhook.type !== "Transaction.Paid") return new Response("Ignored", { status: 200 });
  const id = webhook.data?.paymentId;
  if (!validId(id)) return new Response("Invalid payment id", { status: 400 });
  try {
    const row = await findPayment(id);
    if (!row) return new Response("Unmatched payment", { status: 503 });
    const result = await reconcile(id, row);
    return new Response(result.ok ? "OK" : "Pending", { status: result.ok ? 200 : 503 });
  } catch (error) {
    console.error("webhook reconciliation failed", error instanceof Error ? error.message : "unknown");
    return new Response("Retry required", { status: 503 });
  }
});
