import * as PortOne from '@portone/browser-sdk/v2';
import { supabase, supabaseUrl, supabaseAnonKey } from './supabase';

// These are public build-time identifiers. No stale channel fallback.
const STORE_ID = import.meta.env.VITE_PORTONE_STORE_ID as string | undefined;
const CHANNEL_KEY = import.meta.env.VITE_PORTONE_CHANNEL_KEY as string | undefined;
const WEBHOOK_URL = supabaseUrl + '/functions/v1/portone-webhook';
export function isPaymentConfigured() { return !!STORE_ID && !!CHANNEL_KEY; }
export function generatePaymentId(prefix = 'pay') { return prefix.slice(0,3) + '-' + crypto.randomUUID(); }

export type PaymentContext = {
  paymentId: string;
  kind: 'order' | 'guest' | 'subscription';
  orderId?: string;
  owner?: string;
  channel?: 'member' | 'b2b';
  buyNow?: boolean;
  orderName?: string;
  totalAmount?: number;
};
const key = (ctx: Pick<PaymentContext, 'owner' | 'kind'>) => 'hs_pending_' + (ctx.owner || 'guest') + '_' + ctx.kind;
export function readPendingPayment(kind: PaymentContext['kind'], owner?: string): PaymentContext | null {
  try {
    const raw = localStorage.getItem(key({kind,owner}));
    const ctx = raw ? JSON.parse(raw) : null;
    return ctx?.paymentId && ctx.kind === kind && ctx.owner === owner ? ctx : null;
  } catch { return null; }
}
export function removePendingPayment(ctx: PaymentContext) {
  try {
    if (readPendingPayment(ctx.kind,ctx.owner)?.paymentId === ctx.paymentId) localStorage.removeItem(key(ctx));
  } catch {}
}
export function resultUrl(ctx: PaymentContext, includeId = true) {
  const url = new URL(window.location.origin + window.location.pathname);
  url.searchParams.set('checkoutKind',ctx.kind);
  if (ctx.orderId) url.searchParams.set('orderId',ctx.orderId);
  if (ctx.channel) url.searchParams.set('channel',ctx.channel);
  if (ctx.buyNow) url.searchParams.set('buyNow','1');
  if (includeId) url.searchParams.set('paymentId',ctx.paymentId);
  url.hash = 'payment-result';
  return url.toString();
}
export function resumePendingPayment(kind: PaymentContext['kind'], owner?: string) {
  const ctx = readPendingPayment(kind,owner);
  if (!ctx) return false;
  window.location.assign(resultUrl(ctx));
  return true;
}

export interface ProductPaymentInput {
  context: PaymentContext;
  orderName: string;
  totalAmount: number;
  customer: {fullName?: string; phoneNumber?: string; email?: string};
}
export async function requestProductPayment(input: ProductPaymentInput): Promise<void> {
  if (!STORE_ID || !CHANNEL_KEY) throw new Error('카드 결제 설정이 완료되지 않았습니다.');
  const ctx = {...input.context,orderName:input.orderName,totalAmount:input.totalAmount};
  // Store only opaque identifiers, not customer/payment-card details.
  try { localStorage.setItem(key(ctx),JSON.stringify(ctx)); } catch {
    throw new Error('결제 정보를 저장할 수 없습니다. 외부 브라우저에서 다시 시도해 주세요.');
  }
  // PortOne appends paymentId and failure information to redirectUrl.
  // If the SDK returns instead, or the browser does not redirect, the same
  // result screen performs verification; never cancel or create a new payment.
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      PortOne.requestPayment({
        storeId: STORE_ID, channelKey: CHANNEL_KEY, paymentId: ctx.paymentId,
        orderName: input.orderName, totalAmount: input.totalAmount,
        currency: PortOne.PaymentCurrency.KRW, payMethod: PortOne.PaymentPayMethod.CARD,
        forceRedirect: true, noticeUrls: [WEBHOOK_URL],
        customer: input.customer, redirectUrl: resultUrl(ctx,false),
      }),
      new Promise(resolve => { timer = setTimeout(resolve, 180000); }),
    ]);
  } catch { /* state is unknown until server check */ }
  finally { if (timer !== undefined) clearTimeout(timer); }
  window.location.assign(resultUrl(ctx));
}

export async function withDeadline<T>(promise: PromiseLike<T>, ms:number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([Promise.resolve(promise),new Promise<T>((_,reject)=>{timer=setTimeout(()=>reject(new Error('요청 시간 초과')),ms);})]);
  } finally { if(timer!==undefined) clearTimeout(timer); }
}
export type CheckResult = {ok: boolean; state?: string; status?: string; error?: string; expiresAt?: string|null};
export async function checkPayment(ctx: Pick<PaymentContext,'paymentId'|'orderId'|'kind'>): Promise<CheckResult> {
  try {
    const token = ctx.kind === 'guest' ? supabaseAnonKey : (supabase ? (await withDeadline(supabase.auth.getSession(),5000)).data.session?.access_token : undefined);
    if (!token) return {ok:false,state:'auth',error:'로그인 후 결제 확인을 다시 진행해 주세요.'};
    const res = await fetch(supabaseUrl + '/functions/v1/verify-payment', {
      method:'POST', headers:{'Content-Type':'application/json',apikey:supabaseAnonKey,Authorization:'Bearer '+token},
      body:JSON.stringify({paymentId:ctx.paymentId,orderId:ctx.orderId}),
      signal:AbortSignal.timeout(26000),
    });
    const data = await res.json().catch(() => null);
    if (res.ok && data?.ok === true && data.state === 'paid') return data;
    return {ok:false,state:data?.state ?? (res.status===401?'auth':'pending'),status:data?.status,error:data?.error};
  } catch { return {ok:false,state:'pending',error:'결제 확인이 지연되고 있습니다.'}; }
}
