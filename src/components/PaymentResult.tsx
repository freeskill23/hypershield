import { useEffect, useRef, useState } from 'react';
import { AlertCircle, CheckCircle2, Loader2 } from 'lucide-react';
import { checkPayment, readPendingPayment, removePendingPayment, PaymentContext, CheckResult, withDeadline, requestProductPayment } from '../lib/payment';
import { supabase } from '../lib/supabase';
import { clearCart } from '../lib/data';
import { clearGuestCart } from '../lib/guestCart';

function readContext(): PaymentContext | null {
  const query = new URLSearchParams(window.location.search);
  const kind = query.get('checkoutKind');
  const paymentId = query.get('paymentId');
  if (!paymentId || !/^[A-Za-z0-9_-]{1,40}$/.test(paymentId) || (kind !== 'order' && kind !== 'subscription' && kind !== 'guest')) return null;
  return {
    paymentId, kind, orderId: query.get('orderId') || undefined,
    channel: query.get('channel') === 'b2b' ? 'b2b' : 'member',
    buyNow: query.get('buyNow') === '1',
  };
}

export default function PaymentResult() {
  const [ctx] = useState(readContext);
  const [result,setResult] = useState<CheckResult | null>(null);
  const [busy,setBusy] = useState(false);
  const [retryContext,setRetryContext] = useState<PaymentContext|null>(null);
  const started = useRef(false);
  const running = useRef(false);
  const alive = useRef(true);
  async function verify() {
    if (!ctx || running.current) return;
    running.current = true; setBusy(true);
    try {
      const user = ctx.kind === 'guest' ? undefined : (supabase ? (await withDeadline(supabase.auth.getSession(),5000)).data.session?.user.id : undefined);
      const saved = readPendingPayment(ctx.kind,user);
      const matching = saved?.paymentId === ctx.paymentId ? saved : null;
      const response = await checkPayment(ctx);
      if (alive.current) setRetryContext(matching && ['READY','NOT_FOUND'].includes(response.status || '') ? matching : null);
      if (response.ok || response.state === 'terminal') {
        if (matching) removePendingPayment(matching);
        // Only clear a cart when the locally stored attempt matches; never touch another order.
        if (response.ok && matching && !matching.buyNow) {
          try {
            if (ctx.kind === 'guest') clearGuestCart();
            if (ctx.kind === 'order' && user) await clearCart(user,matching.channel || 'member');
          } catch { /* confirmed payment remains valid even if cart cleanup failed */ }
        }
      }
      if (alive.current) setResult(response);
    } catch {
      if (alive.current) setResult({ok:false,state:'pending',error:'결제 확인이 지연되고 있습니다.'});
    } finally {
      running.current=false; if(alive.current) setBusy(false);
    }
  }
  useEffect(() => {
    alive.current=true;
    if (!started.current) { started.current=true; void verify(); }
    return () => { alive.current=false; };
  }, []);
  const terminal = result?.state === 'terminal';
  const title = busy ? '결제 확인 중' : result?.ok ? '결제가 완료되었습니다' : terminal ? '결제가 완료되지 않았습니다' : '결제 확인이 필요합니다';
  const goBack = () => {
    const target = result?.ok && ctx?.kind === 'order' ? '#mypage' : '#shop';
    window.location.assign(window.location.origin + window.location.pathname + target);
  };
  return (
    <main className="grid min-h-screen place-items-center bg-navy-950 px-5 py-10">
      <section className="card-surface w-full max-w-lg space-y-5 p-8 text-center">
        <p className="text-xs font-medium tracking-widest text-slate-500">HYPERSHIELD</p>
        {busy ? <Loader2 className="mx-auto h-12 w-12 animate-spin text-cyan"/> :
          result?.ok ? <CheckCircle2 className="mx-auto h-12 w-12 text-green-600"/> :
            <AlertCircle className="mx-auto h-12 w-12 text-amber-600"/>}
        <h1 className="font-gothic text-xl font-bold text-slate-800">{ctx ? title : '결제 정보가 없습니다'}</h1>
        <p className="text-sm text-slate-600">
          {!ctx ? '쇼핑몰 또는 관리자에게 문의해 주세요.' :
          busy ? '카드사 승인 상태를 서버에서 확인하고 있습니다.' :
          result?.ok ? (ctx.kind==='subscription' ? '멤버십 이용권이 반영되었습니다.' : '주문이 정상적으로 접수되었습니다.') :
          terminal ? '포트원에서 미완료 또는 취소 상태가 확인되었습니다. 카드 승인 알림과 다르면 관리자에게 문의해 주세요.' :
          result?.state==='auth' ? '로그인 세션을 확인해 주세요. 로그인 후 기존 결제 내역을 다시 확인하세요.' :
          result?.error || '결제 상태가 아직 확정되지 않았습니다. 중복 결제를 막기 위해 다시 결제하지 말고, 아래 버튼으로 기존 결제를 확인해 주세요.'}
        </p>
        {ctx && <p className="break-all text-xs text-slate-500">결제번호: {ctx.paymentId}</p>}
        {!busy && ctx && !result?.ok && !terminal && <button className="btn-primary w-full py-3" onClick={() => void verify()}>기존 결제 다시 확인</button>}
        {!busy && retryContext?.orderName && retryContext.totalAmount && (
          <button className="btn-ghost w-full py-3" onClick={async () => {
            if (running.current || !retryContext.orderName || !retryContext.totalAmount) return;
            running.current=true; setBusy(true);
            try {
              await requestProductPayment({context:retryContext,orderName:retryContext.orderName,totalAmount:retryContext.totalAmount,customer:{}});
            } catch {setResult({ok:false,state:'pending',error:'결제창을 열 수 없습니다.'});}
            finally {running.current=false;setBusy(false);}
          }}>동일 결제번호로 결제창 다시 열기</button>
        )}
        <button disabled={busy} className="btn-ghost w-full py-3" onClick={goBack}>{result?.ok && ctx?.kind==='order' ? '주문 내역 보기' : '쇼핑몰로 돌아가기'}</button>
        {!busy && !result?.ok && <p className="text-xs text-slate-500">문의: 031-535-1799 (결제번호를 알려주세요)</p>}
      </section>
    </main>
  );
}
