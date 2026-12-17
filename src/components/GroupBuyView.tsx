import { useEffect, useState } from 'react';
import { Users, Clock, Package, Loader2, Check, ShieldCheck, Building2, ShoppingCart } from 'lucide-react';
import { Product, GroupBuy, Profile, ShopChannel } from '../lib/types';
import { formatKRW, formatDateTime } from '../lib/format';
import { computeGroupBuyStatus, groupBuyStatusLabel, quoteGroupBuy, attachGroupBuyOrder } from '../lib/groupBuy';
import { requestProductPayment, generatePaymentId, isPaymentConfigured } from '../lib/payment';
import { createOrder, createGuestOrder } from '../lib/data';
import { supabase, supabaseUrl } from '../lib/supabase';
import GroupBuyBizVerify, { BizVerifyResult } from './GroupBuyBizVerify';

interface Props {
  groupBuys: GroupBuy[];
  products: Product[];
  channel: ShopChannel;
  isAuthenticated: boolean;
  profile: Profile | null;
  selectedSlug?: string | null;
  onSelectProduct: (id: string) => void;
  onBack: () => void;
  onRefreshProfile: () => void;
}

export default function GroupBuyView({
  groupBuys, products, channel, isAuthenticated, profile,
  selectedSlug, onSelectProduct, onBack, onRefreshProfile,
}: Props) {
  const [selected, setSelected] = useState<GroupBuy | null>(null);
  const [quantity, setQuantity] = useState(1);
  const [quote, setQuote] = useState<{ unit_price: number; shipping_fee: number; total_amount: number } | null>(null);
  const [quoteError, setQuoteError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  // 결제 완료 후에만 성공 화면으로 전환 (인증 안내는 구매 화면 안에 표시)
  const [purchaseDone, setPurchaseDone] = useState(false);
  // 결제 완료 화면에 표시할 주문 정보 (서버 확인 후 표시)
  const [purchaseInfo, setPurchaseInfo] = useState<{ orderId: string; paymentId: string; productName: string; quantity: number; totalAmount: number } | null>(null);
  const [purchaseCheck, setPurchaseCheck] = useState<'idle' | 'checking' | 'ok' | 'fail'>('idle');
  const [showBizVerify, setShowBizVerify] = useState(false);
  // 비회원 사업자 확인 완료 토큰 — 검증 통과 시에만 사업자 공동구매 구매 가능
  const [guestBizToken, setGuestBizToken] = useState<string | null>(null);

  // 배송지 입력 (비회원 공동구매)
  const [shipName, setShipName] = useState('');
  const [shipPhone, setShipPhone] = useState('');
  const [shipAddress, setShipAddress] = useState('');

  useEffect(() => {
    if (selectedSlug && groupBuys.length > 0) {
      const gb = groupBuys.find((g) => g.share_slug === selectedSlug);
      if (gb) setSelected(gb);
    }
  }, [selectedSlug, groupBuys]);

  const runQuote = async (gb: GroupBuy, qty: number) => {
    setQuoteError(null);
    const result = await quoteGroupBuy(gb.id, qty, { guestToken: guestBizToken });
    if (!result.ok || !result.quote) {
      setQuote(null);
      setQuoteError(result.error ?? '구매 자격을 확인하지 못했습니다.');
      return;
    }
    setQuote(result.quote);
  };

  useEffect(() => {
    if (selected && !showBizVerify) runQuote(selected, quantity);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, quantity, guestBizToken, showBizVerify]);

  const visible = groupBuys.filter((gb) => gb.is_visible || profile?.role === 'admin');

  const handleVerified = (result: BizVerifyResult, message?: string) => {
    if (result.guestToken) setGuestBizToken(result.guestToken);
    setShowBizVerify(false);
    onRefreshProfile();
    if (message) setSuccess(message);
  };

  const handlePurchaseComplete = (info: { orderId: string; paymentId: string; productName: string; quantity: number; totalAmount: number }) => {
    setPurchaseDone(true);
    setSuccess('공동구매 결제가 완료되었습니다.');
    setPurchaseInfo(info);
    setPurchaseCheck('ok');
    onRefreshProfile();
  };

  // 리디렉션 복귀·새로고침 시 서버에 실제 결제 상태를 재확인 (verify-payment 멱등 재호출)
  useEffect(() => {
    if (!selected) return;
    const raw = window.localStorage.getItem('gb_pending_purchase');
    if (!raw) return;
    let pending: { orderId: string; paymentId: string; productName: string; quantity: number; totalAmount: number } | null = null;
    try { pending = JSON.parse(raw); } catch { window.localStorage.removeItem('gb_pending_purchase'); return; }
    if (!pending?.orderId || !pending?.paymentId) { window.localStorage.removeItem('gb_pending_purchase'); return; }
    window.localStorage.removeItem('gb_pending_purchase');
    setPurchaseCheck('checking');
    setPurchaseInfo(pending);
    (async () => {
      try {
        const { data: sessionData } = await supabase!.auth.getSession();
        const token = sessionData.session?.access_token ?? `guest:${pending!.orderId}:${pending!.paymentId}`;
        const res = await fetch(`${supabaseUrl}/functions/v1/verify-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
          body: JSON.stringify({ paymentId: pending!.paymentId, orderId: pending!.orderId }),
        });
        const body = await res.json().catch(() => null);
        if (res.ok && body?.ok && body?.paid) {
          setPurchaseDone(true);
          setSuccess('공동구매 결제가 완료되었습니다.');
          setPurchaseCheck('ok');
        } else {
          // 취소·실패·대기 — 완료 화면을 표시하지 않는다
          setPurchaseDone(false);
          setPurchaseCheck('fail');
        }
      } catch {
        setPurchaseDone(false);
        setPurchaseCheck('fail');
      }
    })();
  }, [selected?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (selected) {
    const st = computeGroupBuyStatus(selected);
    const purchasable = st === 'active';
    const isB2B = selected.buy_type === 'b2b';
    const bizApproved = profile?.b2b_status === 'approved' || (isB2B && !!guestBizToken);
    const needsBizVerify = isB2B && !bizApproved;
    const needsShippingInput = true;

    return (
      <div className="space-y-5">
        <button onClick={() => setSelected(null)} className="text-sm text-slate-500 transition hover:text-cyan">
          ← 공동구매 목록으로
        </button>

        <div className="card-surface overflow-hidden">
          {selected.image_url && (
            <img src={selected.image_url} alt={selected.title} className="aspect-[16/9] w-full object-cover" />
          )}
          <div className="space-y-3 p-5">
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-full border px-2.5 py-0.5 text-xs font-medium ${
                st === 'active' ? 'border-cyan/40 text-cyan bg-cyan/5'
                : st === 'upcoming' ? 'border-gold/40 text-gold-light bg-gold/5'
                : st === 'soldout' ? 'border-red-500/40 text-red-400 bg-red-500/5'
                : 'border-slate-600 text-slate-500 bg-slate-700/20'}`}>
                {groupBuyStatusLabel[st]}
              </span>
              <span className="rounded-full border border-navy-700 px-2.5 py-0.5 text-xs text-slate-400">
                {isB2B ? '사업자 공동구매' : '일반 공동구매'}
              </span>
            </div>
            <h1 className="font-gothic text-2xl font-bold text-slate-800">{selected.title}</h1>
            <div className="flex flex-wrap items-baseline gap-2">
              <span className="font-gothic text-3xl font-bold text-cyan">{formatKRW(selected.group_price)}</span>
              {selected.original_price > selected.group_price && (
                <>
                  <span className="text-sm text-slate-500 line-through">{formatKRW(selected.original_price)}</span>
                  <span className="text-sm font-bold text-red-500">
                    {Math.round((1 - selected.group_price / selected.original_price) * 100)}%
                  </span>
                </>
              )}
            </div>
            {selected.total_quantity > 0 && (
              <p className="flex items-center gap-1.5 text-sm text-slate-500">
                <Users className="h-4 w-4" /> {selected.sold_count}/{selected.total_quantity} 판매
                {selected.per_person_limit ? ` · 1인 ${selected.per_person_limit}개 제한` : ''}
              </p>
            )}
            <p className="flex items-center gap-1.5 text-xs text-slate-400">
              <Clock className="h-3.5 w-3.5" />
              {formatDateTime(selected.starts_at)} ~ {selected.ends_at ? formatDateTime(selected.ends_at) : '종료 시까지'}
            </p>
            <p className="text-xs text-slate-500">배송비 {selected.shipping_fee === 0 ? '무료' : formatKRW(selected.shipping_fee)}</p>
            {selected.detail_html && (
              <div className="prose prose-sm mt-3 max-w-none text-sm leading-relaxed text-slate-700"
                dangerouslySetInnerHTML={{ __html: selected.detail_html }} />
            )}
          </div>
        </div>

        {purchaseDone && purchaseCheck === 'ok' ? (
          <div className="card-surface mx-auto max-w-md space-y-4 p-6 text-center">
            <Check className="mx-auto h-10 w-10 text-green-500" />
            <h2 className="font-gothic text-xl font-bold text-slate-800">공동구매 결제가 완료되었습니다.</h2>
            <p className="text-sm text-slate-500">하이퍼쉴드를 이용해 주셔서 감사합니다.</p>
            {purchaseInfo && (
              <div className="space-y-1.5 rounded-lg border border-navy-700 bg-slate-50 p-4 text-left text-sm">
                <div className="mb-2 text-xs font-semibold text-slate-500">주문 정보</div>
                <div className="flex justify-between"><span className="text-slate-500">주문번호</span><span className="font-mono text-slate-800">{purchaseInfo.orderId.slice(0, 8)}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">상품명</span><span className="max-w-[60%] text-right text-slate-800">{purchaseInfo.productName}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">구매 수량</span><span className="text-slate-800">{purchaseInfo.quantity}개</span></div>
                <div className="flex justify-between border-t border-navy-700 pt-1.5 font-bold"><span className="text-slate-600">총 결제금액 (배송비 포함)</span><span className="text-cyan">{formatKRW(purchaseInfo.totalAmount)}</span></div>
              </div>
            )}
            <div className="rounded-lg border border-navy-700 bg-slate-50 p-4 text-left text-xs leading-relaxed text-slate-600">
              <p className="font-semibold text-slate-700">배송 안내</p>
              <p className="mt-1">공동구매 특성상 상품 발송까지 최대 7일이 소요될 수 있습니다. 최대한 빠르게 받아보실 수 있도록 준비하겠습니다. 감사합니다.</p>
            </div>
            <button onClick={() => { setSelected(null); setPurchaseDone(false); setPurchaseInfo(null); setSuccess(null); }} className="btn-gold flex w-full items-center justify-center gap-2 py-3">
              <ShoppingCart className="h-4 w-4" /> 쇼핑몰로 돌아가기
            </button>
          </div>
        ) : purchaseDone && purchaseCheck === 'checking' ? (
          <div className="card-surface grid place-items-center p-10 text-center text-sm text-slate-500">
            <Loader2 className="mb-3 h-6 w-6 animate-spin text-cyan" /> 결제 확인 중...
          </div>
        ) : purchasable && !showBizVerify ? (
          <div className="card-surface space-y-4 p-5">
            <h2 className="font-bold text-slate-800">구매하기</h2>
            {quoteError ? (
              <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-500">{quoteError}</div>
            ) : quote ? (
              <div className="space-y-1.5 rounded-lg border border-navy-700 bg-slate-50 p-4 text-sm">
                <div className="flex justify-between"><span className="text-slate-500">공동구매가</span><span>{formatKRW(quote.unit_price)} × {quantity}</span></div>
                <div className="flex justify-between"><span className="text-slate-500">배송비</span><span>{quote.shipping_fee === 0 ? '무료' : formatKRW(quote.shipping_fee)}</span></div>
                <div className="flex justify-between border-t border-navy-700 pt-1.5 font-bold text-slate-800"><span>총 결제 금액</span><span className="text-cyan">{formatKRW(quote.total_amount)}</span></div>
              </div>
            ) : (
              <div className="flex items-center gap-2 text-sm text-slate-500"><Loader2 className="h-4 w-4 animate-spin" /> 금액 확인 중...</div>
            )}
            <div className="flex items-center gap-3">
              <span className="text-sm text-slate-500">수량</span>
              <div className="flex items-center gap-2">
                <button onClick={() => setQuantity(Math.max(1, quantity - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-navy-700 text-slate-600">-</button>
                <span className="w-8 text-center font-bold">{quantity}</span>
                <button onClick={() => setQuantity(quantity + 1)} className="grid h-8 w-8 place-items-center rounded-lg border border-navy-700 text-slate-600">+</button>
              </div>
            </div>

            {needsShippingInput && (
              <div className="space-y-2 rounded-lg border border-navy-700 p-4">
                <p className="text-xs font-medium text-slate-500">배송지 정보 (공동구매 배송)</p>
                <input value={shipName} onChange={(e) => setShipName(e.target.value)} placeholder="주문자명" className="input-field" />
                <input value={shipPhone} onChange={(e) => setShipPhone(e.target.value)} placeholder="연락처 (예: 010-1234-5678)" className="input-field" inputMode="tel" />
                <input value={shipAddress} onChange={(e) => setShipAddress(e.target.value)} placeholder="배송 주소" className="input-field" />
              </div>
            )}

            {success && !purchaseDone && (
              <div className="rounded-lg border border-cyan/40 bg-cyan/5 p-3 text-sm text-cyan">
                <ShieldCheck className="mr-1.5 inline h-4 w-4" />{success}
              </div>
            )}

            {error && <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-500">{error}</div>}
            <button
              onClick={() => (needsBizVerify ? setShowBizVerify(true) : handlePurchase())}
              disabled={
                busy ||
                (needsBizVerify
                  ? false
                  : !quote || !isPaymentConfigured() || !shipName.trim() || !shipPhone.trim() || !shipAddress.trim())
              }
              className="btn-gold flex w-full items-center justify-center gap-2 py-3"
            >
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> 결제 진행 중...</> : needsBizVerify ? <><ShieldCheck className="h-4 w-4" /> 사업자 확인하고 구매하기</> : <><Check className="h-4 w-4" /> 카드 결제하기</>}
            </button>
            {needsBizVerify && (
              <p className="text-xs text-slate-500">
                사업자 공동구매는 사업자 확인(등록증 첨부 + 국세청 확인) 후 구매할 수 있습니다. 승인된 사업자회원은 바로 구매할 수 있습니다.
              </p>
            )}
            {isAuthenticated && !isB2B && (
              <p className="text-xs text-slate-500">배송지를 입력한 후 카드 결제를 진행해 주세요.</p>
            )}
            {!isAuthenticated && !isB2B && (
              <p className="text-xs text-slate-500">비회원도 구매할 수 있습니다. 멤버십 가입 없이 이 공동구매만 이용하실 수 있습니다.</p>
            )}
          </div>
        ) : showBizVerify ? (
          <GroupBuyBizVerify
            groupBuyId={selected.id}
            profile={profile}
            onVerified={handleVerified}
            onCancel={() => setShowBizVerify(false)}
          />
        ) : (
          <div className="card-surface p-5 text-center text-sm text-slate-500">
            {st === 'upcoming' ? '공동구매 시작 전입니다.' : st === 'soldout' ? '판매 수량이 모두 소진되었습니다.' : '종료된 공동구매입니다.'}
          </div>
        )}
      </div>
    );
  }

  // 목록
  const list = visible.filter((gb) => channel === 'b2b' ? gb.buy_type === 'b2b' : gb.buy_type === 'member');
  return (
    <div className="space-y-5">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="font-gothic text-2xl font-bold text-slate-800">공동구매</h1>
          <p className="mt-1 text-sm text-slate-500">
            {channel === 'b2b' ? '사업자 전용 공동구매입니다.' : '회원·비회원 모두 참여할 수 있습니다.'}
          </p>
        </div>
        <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">쇼핑몰로</button>
      </div>
      {list.length === 0 ? (
        <div className="card-surface grid place-items-center py-16 text-center">
          <Package className="mb-3 h-10 w-10 text-slate-700" />
          <p className="text-sm text-slate-500">진행 중인 공동구매가 없습니다.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {list.map((gb) => {
            const st = computeGroupBuyStatus(gb);
            return (
              <button key={gb.id} onClick={() => { setSelected(gb); setQuantity(1); setQuote(null); setSuccess(null); setPurchaseDone(false); setPurchaseInfo(null); setGuestBizToken(null); }}
                className="card-surface group overflow-hidden text-left transition hover:border-cyan/40 hover:shadow-card-lg">
                <div className="relative aspect-square overflow-hidden bg-navy-900">
                  {gb.image_url ? (
                    <img src={gb.image_url} alt={gb.title} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                  ) : (
                    <div className="grid h-full w-full place-items-center"><Package className="h-10 w-10 text-slate-700" /></div>
                  )}
                  <div className="absolute left-2 top-2">
                    <span className={`rounded-lg px-2 py-0.5 text-xs font-bold ${
                      st === 'active' ? 'bg-cyan text-white'
                      : st === 'upcoming' ? 'bg-gold text-white'
                      : 'bg-slate-700 text-slate-300'}`}>
                      {groupBuyStatusLabel[st]}
                    </span>
                  </div>
                </div>
                <div className="p-3">
                  <h3 className="line-clamp-2 text-sm font-medium text-slate-800 transition group-hover:text-cyan">{gb.title}</h3>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-gothic text-base font-bold text-cyan">{formatKRW(gb.group_price)}</span>
                    {gb.original_price > gb.group_price && <span className="text-xs text-slate-500 line-through">{formatKRW(gb.original_price)}</span>}
                  </div>
                  {gb.total_quantity > 0 && (
                    <div className="mt-1 text-xs text-slate-500">{gb.sold_count}/{gb.total_quantity} 판매</div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );

  // ── 결제 (회원/비회원) ──
  async function handlePurchase() {
    if (!selected || !quote || busy) return;
    if (!isAuthenticated && (!shipName.trim() || !shipPhone.trim() || !shipAddress.trim())) {
      setError('배송지 정보를 입력해 주세요.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const paymentId = generatePaymentId('gb');
      const orderName = `[공동구매] ${selected.title}`;
      let orderId: string;

      if (isAuthenticated && profile) {
        // 회원: 기존 createOrder 재사용 — 실제 입력한 배송지를 주문에 저장
        if (!shipName.trim() || !shipPhone.trim() || !shipAddress.trim()) {
          setError('배송지 정보를 입력해 주세요.');
          return;
        }
        const { data: userData } = await supabase!.auth.getUser();
        if (!userData.user) throw new Error('로그인이 필요합니다.');
        const order = await createOrder(
          userData.user.id,
          [{ product_id: selected.product_id!, quantity, product: products.find((p) => p.id === selected.product_id) } as any],
          {
            recipient_name: shipName.trim(),
            recipient_phone: shipPhone.trim(),
            address: shipAddress.trim(),
            address_detail: '',
            payment_method: 'card',
            portone_payment_id: paymentId,
            channel: selected.buy_type === 'b2b' ? 'b2b' : 'member',
          } as any,
          0,
          true,
          quote.shipping_fee,
        );
        if (!order) throw new Error('주문 생성에 실패했습니다.');
        orderId = order.id;
      } else {
        // 비회원: 기존 createGuestOrder RPC 재사용
        const created = await createGuestOrder({
          items: [{ product_id: selected.product_id!, quantity }],
          guest_name: shipName.trim(),
          guest_phone: shipPhone.trim(),
          guest_email: undefined,
          recipient_name: shipName.trim(),
          recipient_phone: shipPhone.trim(),
          address: shipAddress.trim(),
          address_detail: '',
          shipping_fee: quote.shipping_fee,
          payment_method: 'card',
          payment_id: paymentId,
        });
        if (!created) throw new Error('주문 생성에 실패했습니다.');
        orderId = created.order_id;
      }

      // 서버에서 기간·재고·권한 재검증 후 확정 금액으로 주문 금액 확정 (공동구매 연결)
      const attached = await attachGroupBuyOrder(orderId, paymentId, selected.id, guestBizToken);
      if (!attached.ok) throw new Error(attached.error ?? '공동구매 참여 자격 확인에 실패했습니다.');
      const confirmedAmount = attached.totalAmount!;

      // 리디렉션 복귀·새로고침 시 서버 상태 재확인용 잔여 정보 저장
      const purchaseRecord = { orderId, paymentId, productName: selected.title, quantity, totalAmount: confirmedAmount };
      window.localStorage.setItem('gb_pending_purchase', JSON.stringify(purchaseRecord));

      // 결제 요청 → 서버 검증 (기존 verify-payment 재사용, 결제 코드 미변경)
      const redirectUrl = `${window.location.origin}${window.location.pathname}#group-buy/${selected.share_slug}`;
      if (isAuthenticated && profile) {
        const response = await requestProductPayment({
          paymentId, orderName, totalAmount: confirmedAmount,
          customer: { fullName: profile.full_name, email: profile.email },
          redirectUrl,
        });
        if (response && 'code' in (response as any)) { window.localStorage.removeItem('gb_pending_purchase'); throw new Error((response as any).message ?? '결제가 취소되었습니다.'); }
        const { data: sessionData } = await supabase!.auth.getSession();
        const verifyRes = await fetch(`${supabaseUrl}/functions/v1/verify-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${sessionData.session?.access_token}` },
          body: JSON.stringify({ paymentId, orderId }),
        });
        const verifyBody = await verifyRes.json().catch(() => null);
        if (!verifyRes.ok || !verifyBody?.ok) throw new Error(verifyBody?.error ?? '결제 확인에 실패했습니다.');
      } else {
        const response = await requestProductPayment({
          paymentId, orderName, totalAmount: confirmedAmount,
          customer: {},
          redirectUrl,
        });
        if (response && 'code' in (response as any)) { window.localStorage.removeItem('gb_pending_purchase'); throw new Error((response as any).message ?? '결제가 취소되었습니다.'); }
        const verifyRes = await fetch(`${supabaseUrl}/functions/v1/verify-payment`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: `Bearer guest:${orderId}:${paymentId}` },
          body: JSON.stringify({ paymentId, orderId }),
        });
        const verifyBody = await verifyRes.json().catch(() => null);
        if (!verifyRes.ok || !verifyBody?.ok) throw new Error(verifyBody?.error ?? '결제 확인에 실패했습니다.');
      }

      window.localStorage.removeItem('gb_pending_purchase');
      handlePurchaseComplete(purchaseRecord);
    } catch (e: any) {
      window.localStorage.removeItem('gb_pending_purchase');
      setError(e.message ?? '결제 중 문제가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  }
}
