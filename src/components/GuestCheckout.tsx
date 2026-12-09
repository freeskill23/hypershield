import { useState } from 'react';
import {
  ArrowLeft, Check, MapPin, User, Phone, Home, CreditCard, AlertCircle, Loader2,
} from 'lucide-react';
import { Product, Setting, SelectedOption, CartItemWithProduct } from '../lib/types';
import { formatKRW, formatPhoneNumber } from '../lib/format';
import { getSettingValue, createGuestOrder, cancelGuestOrder } from '../lib/data';
import { requestProductPayment, generatePaymentId, isPaymentConfigured } from '../lib/payment';
import { supabaseUrl, supabaseAnonKey } from '../lib/supabase';
import { GuestCartItem, clearGuestCart } from '../lib/guestCart';
import AddressSearchButton from './AddressSearchButton';

interface Props {
  products: Product[];
  settings: Setting[];
  cartItems: GuestCartItem[];
  buyNow: { product: Product; quantity: number; selected_options?: SelectedOption[] } | null;
  onBack: () => void;
  onComplete: () => void;
}

function isJeju(address: string): boolean {
  return /제주|서귀포|제주시/i.test(address);
}

function isValidPhoneNumber(phone: string): boolean {
  return /^(?:02-\d{3,4}-\d{4}|0(?:1[016789]|[3-6]\d|70)-\d{3,4}-\d{4})$/.test(phone);
}

// 비회원(게스트) 결제 화면 — 로그인 없이 일반 판매가로 카드 결제
export default function GuestCheckout({ products, settings, cartItems, buyNow, onBack, onComplete }: Props) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<{ orderId: string } | null>(null);
  const [form, setForm] = useState({
    guest_name: '',
    guest_phone: '',
    guest_email: '',
    recipient_name: '',
    recipient_phone: '',
    address: '',
    address_detail: '',
    shipping_message: '',
  });
  const [ordererSameAsRecipient, setOrdererSameAsRecipient] = useState(true);

  const isBuyNow = !!buyNow;

  const checkoutItems: { product: Product; quantity: number; selected_options: SelectedOption[] | null }[] = isBuyNow && buyNow
    ? [{ product: buyNow.product, quantity: buyNow.quantity, selected_options: buyNow.selected_options ?? null }]
    : cartItems
        .map((it) => ({ it, product: products.find((p) => p.id === it.product_id) ?? null }))
        .filter((r): r is { it: GuestCartItem; product: Product } => !!r.product)
        .map((r) => ({ product: r.product, quantity: r.it.quantity, selected_options: r.it.selected_options }));

  const totalAmount = checkoutItems.reduce((sum, it) => {
    const optAdd = (it.selected_options ?? []).reduce((s, o) => s + (o.price_addition ?? 0), 0);
    return sum + (it.product.original_price + optAdd) * it.quantity;
  }, 0);

  const defaultFee = parseInt(getSettingValue(settings, 'shipping_default_fee') ?? '3000', 10);
  const freeThreshold = parseInt(getSettingValue(settings, 'shipping_free_threshold') ?? '50000', 10);
  const jejuFee = parseInt(getSettingValue(settings, 'shipping_jeju_fee') ?? '3000', 10);
  const shippingFee = totalAmount >= freeThreshold ? 0 : (isJeju(form.address) ? defaultFee + jejuFee : defaultFee);
  const finalAmount = totalAmount + shippingFee;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!form.guest_name || !form.recipient_name || !form.address) {
      setError('주문자 및 배송지 정보를 입력해 주세요.');
      return;
    }
    if (!isValidPhoneNumber(form.guest_phone) || !isValidPhoneNumber(form.recipient_phone)) {
      setError('연락처를 올바른 형식으로 입력해 주세요. 예: 010-0000-0000');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      if (!isPaymentConfigured() || !supabaseUrl) {
        setError('결제 서비스를 사용할 수 없습니다.');
        return;
      }
      const paymentId = generatePaymentId('order');
      const created = await createGuestOrder({
        items: checkoutItems.map((it) => ({
          product_id: it.product.id,
          quantity: it.quantity,
          selected_options: it.selected_options,
        })),
        guest_name: form.guest_name,
        guest_phone: form.guest_phone,
        guest_email: form.guest_email,
        recipient_name: form.recipient_name,
        recipient_phone: form.recipient_phone,
        address: form.address,
        address_detail: form.address_detail,
        shipping_message: form.shipping_message,
        shipping_fee: shippingFee,
        payment_method: 'card',
        payment_id: paymentId,
      });
      if (!created) {
        setError('주문 준비에 실패했습니다. 결제를 진행하지 않았습니다.');
        return;
      }

      const orderName = checkoutItems.length === 1
        ? (checkoutItems[0].product.name)
        : `상품 ${checkoutItems.length}건 결제`;

      const response = await requestProductPayment({
        paymentId,
        orderName,
        totalAmount: finalAmount,
        customer: {
          fullName: form.guest_name,
          phoneNumber: form.guest_phone,
          email: form.guest_email || undefined,
        },
        redirectUrl: window.location.origin + window.location.pathname + '#checkout',
      });

      if (response && response.code) {
        await cancelGuestOrder(created.order_id, paymentId);
        setError(response.message || '결제에 실패했습니다.');
        return;
      }
      if (!response) {
        await cancelGuestOrder(created.order_id, paymentId);
        setError('결제가 완료되지 않았습니다.');
        return;
      }

      const verifyUrl = `${supabaseUrl}/functions/v1/verify-payment`;
      let verified = false;
      let verifyError: string | null = null;
      for (let attempt = 0; attempt < 8; attempt++) {
        if (attempt > 0) await new Promise((r) => setTimeout(r, Math.min(3000 * attempt, 15000)));
        try {
          const verifyRes = await fetch(verifyUrl, {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer guest:${created.order_id}:${paymentId}`,
              apikey: supabaseAnonKey,
            },
            body: JSON.stringify({ paymentId, orderId: created.order_id }),
          });
          if (verifyRes.ok) { verified = true; break; }
          const verifyBody = await verifyRes.json().catch(() => ({}));
          verifyError = verifyBody.error || '결제 확인에 실패했습니다.';
        } catch {
          verifyError = '결제 확인 중 오류가 발생했습니다.';
        }
      }
      if (verified) {
        if (!isBuyNow) clearGuestCart();
        setDone({ orderId: created.order_id });
        onComplete();
        return;
      }
      setError(verifyError || '카드 결제는 완료되었지만 주문 확인이 지연되고 있습니다. 잠시 후 다시 확인해 주세요.');
    } catch (e: any) {
      setError(e.message || '주문 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  }

  if (done) {
    return (
      <div className="mx-auto max-w-lg space-y-5">
        <div className="card-surface p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-xl bg-green-500/10">
            <Check className="h-7 w-7 text-green-500" />
          </div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">주문이 완료되었습니다</h1>
          <p className="mt-3 text-sm text-slate-500">
            주문 번호 <span className="font-mono font-medium text-slate-700">{done.orderId.slice(0, 8)}</span>
            <br />
            배송 현황은 문자 안내드립니다.
          </p>
          <button onClick={onComplete} className="btn-primary mt-6 px-6 py-3 text-sm">쇼핑 계속하기</button>
        </div>
      </div>
    );
  }

  if (checkoutItems.length === 0) {
    return (
      <div className="grid place-items-center py-20 text-slate-500">
        <p>주문할 상품이 없습니다.</p>
        <button onClick={onBack} className="btn-ghost mt-4 px-4 py-2 text-sm"><ArrowLeft className="inline h-4 w-4" /> 쇼핑몰</button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm"><ArrowLeft className="h-4 w-4" /> {isBuyNow ? '쇼핑몰' : '장바구니'}</button>
      <h1 className="font-gothic text-2xl font-bold text-slate-800">비회원 주문/결제</h1>

      <form onSubmit={handleSubmit} className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="card-surface p-5">
            <div className="mb-4 flex items-center gap-2 font-gothic text-base font-semibold text-slate-800">
              <User className="h-4 w-4 text-cyan" /> 주문자 정보
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">주문자 이름 *</label>
                <input required value={form.guest_name} onChange={(e) => setForm({ ...form, guest_name: e.target.value })} className="input-field" placeholder="홍길동" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">주문자 연락처 *</label>
                <input required value={form.guest_phone} onChange={(e) => setForm({ ...form, guest_phone: e.target.value })} className="input-field" placeholder="010-0000-0000" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">이메일 (선택)</label>
                <input type="email" value={form.guest_email} onChange={(e) => setForm({ ...form, guest_email: e.target.value })} className="input-field" placeholder="이메일 주소" />
              </div>
            </div>
            <label className="mt-3 flex items-center gap-2 text-sm text-slate-600">
              <input
                type="checkbox"
                checked={ordererSameAsRecipient}
                onChange={(e) => {
                  const checked = e.target.checked;
                  setOrdererSameAsRecipient(checked);
                  if (checked) setForm((f) => ({ ...f, recipient_name: f.guest_name, recipient_phone: f.guest_phone }));
                }}
              />
              배송지가 주문자와 같습니다.
            </label>
          </div>

          <div className="card-surface p-5">
            <div className="mb-4 flex items-center gap-2 font-gothic text-base font-semibold text-slate-800">
              <MapPin className="h-4 w-4 text-cyan" /> 배송지
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">받는 분 *</label>
                <input required value={form.recipient_name} onChange={(e) => setForm({ ...form, recipient_name: e.target.value })} className="input-field" placeholder="받는 분 이름" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">연락처 *</label>
                <input required value={form.recipient_phone} onChange={(e) => setForm({ ...form, recipient_phone: e.target.value })} className="input-field" placeholder="010-0000-0000" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">주소 *</label>
                <div className="flex gap-2">
                  <input required value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="input-field" placeholder="기본 주소" />
                  <AddressSearchButton onSelect={(addr: string) => setForm((f) => ({ ...f, address: addr }))} />
                </div>
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">상세 주소</label>
                <input value={form.address_detail} onChange={(e) => setForm({ ...form, address_detail: e.target.value })} className="input-field" placeholder="동/호수 등" />
              </div>
              <div className="sm:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">배송 메시지</label>
                <input value={form.shipping_message} onChange={(e) => setForm({ ...form, shipping_message: e.target.value })} className="input-field" placeholder="배송 시 요청 사항" />
              </div>
            </div>
          </div>

          <div className="card-surface p-5">
            <div className="mb-2 flex items-center gap-2 font-gothic text-base font-semibold text-slate-800">
              <CreditCard className="h-4 w-4 text-cyan" /> 결제 수단
            </div>
            <div className="rounded-lg border border-cyan/30 bg-cyan/5 px-4 py-3 text-sm font-medium text-slate-700">
              신용/체크카드 결제
            </div>
          </div>
        </div>

        <div className="space-y-4">
          <div className="card-surface p-5">
            <h3 className="font-gothic text-base font-semibold text-slate-800">결제 요약</h3>
            <div className="mt-4 space-y-2 text-sm">
              {checkoutItems.map((it, i) => {
                const optAdd = (it.selected_options ?? []).reduce((s, o) => s + (o.price_addition ?? 0), 0);
                return (
                  <div key={i} className="flex justify-between text-slate-400">
                    <span className="min-w-0 flex-1 truncate">{it.product.name} × {it.quantity}</span>
                    <span>{formatKRW((it.product.original_price + optAdd) * it.quantity)}</span>
                  </div>
                );
              })}
              <div className="flex justify-between text-slate-400">
                <span>배송비</span>
                <span>{shippingFee === 0 ? '무료' : formatKRW(shippingFee)}</span>
              </div>
              <div className="flex justify-between border-t border-navy-700 pt-2">
                <span className="font-medium text-slate-800">결제 금액</span>
                <span className="font-gothic text-xl font-bold text-cyan">{formatKRW(finalAmount)}</span>
              </div>
            </div>
            {error && (
              <div className="mt-4 flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-600">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            <button type="submit" disabled={busy} className="btn-primary mt-5 w-full">
              {busy ? <><Loader2 className="h-4 w-4 animate-spin" /> 결제 진행 중...</> : <><Check className="h-4 w-4" /> 결제하기</>}
            </button>
            <p className="mt-3 text-center text-xs text-slate-500">
              회원가입 없이 일반 판매가로 결제됩니다. 멤버쉽가로 구매하려면 로그인 후 구독해 주세요.
            </p>
          </div>
        </div>
      </form>
    </div>
  );
}
