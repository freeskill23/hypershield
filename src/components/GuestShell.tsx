import { useEffect, useState } from 'react';
import {
  LogIn, ShoppingCart, Package, ArrowRight, Minus, Plus, Trash2,
  Search, Zap, Check,
} from 'lucide-react';
import { Product, Category, Setting, SelectedOption } from '../lib/types';
import { formatKRW, calcDiscountRate } from '../lib/format';
import { getSettingValue } from '../lib/data';
import {
  GuestCartItem, getGuestCart, addToGuestCart, updateGuestCartItem, removeGuestCartItem, clearGuestCart,
} from '../lib/guestCart';
import GuestCheckout from './GuestCheckout';
import GroupBuyView from './GroupBuyView';
import { useGroupBuys } from '../lib/groupBuy';

type GuestRoute =
  | { name: 'shop'; categoryId?: string | null }
  | { name: 'product'; productId: string }
  | { name: 'cart' }
  | { name: 'checkout' }
  | { name: 'group_buys' }
  | { name: 'group_buy'; slug: string };

interface Props {
  route: GuestRoute;
  navigate: (r: GuestRoute) => void;
  products: Product[];
  categories: Category[];
  settings: Setting[];
  onEnterAuth: () => void;
}

// 비회원(게스트) 쇼핑 화면 — 로그인 없이 상품 열람과 일반 판매가 구매만 가능
export default function GuestShell({ route, navigate, products, categories, settings, onEnterAuth }: Props) {
  const [cartVersion, setCartVersion] = useState(0);
  const [guestCategoryId, setGuestCategoryId] = useState<string | null>(null);
  const [buyNow, setBuyNow] = useState<{ product: Product; quantity: number; selected_options?: SelectedOption[] } | null>(null);
  const { items: groupBuys } = useGroupBuys(true);
  const cartItems = getGuestCart();
  const cartCount = cartItems.reduce((s, it) => s + it.quantity, 0);

  const bump = () => setCartVersion((v) => v + 1);
  useEffect(() => { bump(); }, []);

  // 상단: 로고 + 로그인 + 장바구니
  const header = (
    <header className="sticky top-0 z-40 border-b border-navy-700 bg-white/80 backdrop-blur-md">
      <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-3 md:px-8">
        <button onClick={() => navigate({ name: 'shop' })} className="text-left transition hover:text-cyan">
          <div className="text-[9px] font-medium uppercase tracking-[0.3em] text-slate-500">HYPERSHIELD</div>
          <div className="font-gothic text-base font-bold tracking-tight text-slate-800">하이퍼쉴드</div>
        </button>
        <div className="flex items-center gap-3">
          <button onClick={() => navigate({ name: 'group_buys' })} className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition ${route.name === 'group_buys' || route.name === 'group_buy' ? 'text-cyan' : 'text-slate-400 hover:text-slate-700'}`}>
            공동구매
          </button>
          <button onClick={() => navigate({ name: 'cart' })} className={`relative flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition ${route.name === 'cart' ? 'text-cyan' : 'text-slate-400 hover:text-slate-700'}`}>
            <ShoppingCart className="h-4 w-4" />
            {cartCount > 0 && (
              <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-cyan px-1 text-[10px] font-bold text-white">{cartCount}</span>
            )}
          </button>
          <button onClick={onEnterAuth} className="btn-ghost flex items-center gap-1.5 px-3 py-2 text-sm">
            <LogIn className="h-4 w-4" /> 로그인
          </button>
        </div>
      </div>
    </header>
  );

  return (
    <div className="min-h-screen bg-navy-950" data-cart-version={cartVersion}>
      {header}
      <main className="mx-auto max-w-7xl px-5 py-6 md:px-8 md:py-8">
        {route.name === 'shop' ? (
          <GuestShopMain
            products={products}
            categories={categories}
            selectedCategoryId={guestCategoryId}
            onSelectCategory={setGuestCategoryId}
            onSelectProduct={(id) => navigate({ name: 'product', productId: id })}
          />
        ) : route.name === 'product' ? (
          <GuestProductDetail
            product={products.find((p) => p.id === route.productId) ?? null}
            settings={settings}
            onBack={() => navigate({ name: 'shop' })}
            onAddToCart={(product, qty, opts) => {
              addToGuestCart(product.id, qty, opts);
              bump();
              navigate({ name: 'cart' });
            }}
            onBuyNow={(product, qty, opts) => {
              setBuyNow({ product, quantity: qty, selected_options: opts });
              navigate({ name: 'checkout' });
            }}
          />
        ) : route.name === 'group_buys' || route.name === 'group_buy' ? (
          <GroupBuyView
            groupBuys={groupBuys}
            products={products}
            channel="member"
            isAuthenticated={false}
            profile={null}
            selectedSlug={route.name === 'group_buy' ? route.slug : null}
            onSelectProduct={(id) => navigate({ name: 'product', productId: id })}
            onBack={() => navigate({ name: 'shop' })}
            onRefreshProfile={() => {}}
          />
        ) : route.name === 'cart' ? (
          <GuestCart
            products={products}
            onBack={() => navigate({ name: 'shop' })}
            onCheckout={() => navigate({ name: 'checkout' })}
            onChange={(index, qty) => { updateGuestCartItem(index, qty); bump(); }}
            onRemove={(index) => { removeGuestCartItem(index); bump(); }}
          />
        ) : (
          <GuestCheckout
            products={products}
            settings={settings}
            cartItems={cartItems}
            buyNow={buyNow}
            onBack={() => navigate(buyNow ? { name: 'shop' } : { name: 'cart' })}
            onComplete={() => {
              if (!buyNow) clearGuestCart();
              setBuyNow(null);
              navigate({ name: 'shop' });
            }}
          />
        )}
      </main>
      <footer className="border-t border-navy-700 px-5 py-6 text-center text-xs text-slate-600 md:px-8">
        <div className="mx-auto max-w-3xl space-y-2 leading-relaxed">
          <p>제이피지 대표자 : 김진수</p>
          <p>사업자등록번호 : 132-18-80228</p>
          <p>주소 : 경기도 포천시 내촌면 금강로 2480-47</p>
          <p>연락처 : 031-535-1799</p>
        </div>
        <div className="mt-4">© {new Date().getFullYear()} Hypershield · 하이퍼쉴드</div>
      </footer>
    </div>
  );
}

// ---------------- 상품 목록 ----------------

function GuestShopMain({ products, categories, selectedCategoryId, onSelectCategory, onSelectProduct }: {
  products: Product[];
  categories: Category[];
  selectedCategoryId: string | null;
  onSelectCategory: (id: string | null) => void;
  onSelectProduct: (id: string) => void;
}) {
  const [search, setSearch] = useState('');

  const filtered = products.filter((p) => {
    if (!p.is_active) return false;
    if ((p.channel ?? 'both') === 'b2b') return false; // 사업자몰 전용 상품은 비회원 화면에서 숨김
    if (selectedCategoryId) {
      const catIds = p.category_ids && p.category_ids.length > 0 ? p.category_ids : (p.category_id ? [p.category_id] : []);
      if (!catIds.includes(selectedCategoryId)) return false;
    }
    if (search.trim()) {
      const q = search.toLowerCase();
      return p.name.toLowerCase().includes(q) || (p.description ?? '').toLowerCase().includes(q);
    }
    return true;
  });

  return (
    <div className="space-y-6">
      <div className="card-surface flex flex-col gap-2 p-5 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">하이퍼쉴드 몰</h1>
          <p className="mt-1 text-sm text-slate-500">로그인 없이 일반 판매가로 구매하실 수 있습니다. 멤버쉽 구독 회원은 더 저렴한 멤버쉽가로 구매할 수 있습니다.</p>
        </div>
      </div>

      <div className="flex flex-col gap-4 md:flex-row md:items-center md:justify-between">
        <div className="relative md:w-64">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="상품 검색..." className="input-field pl-10" />
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => onSelectCategory(null)}
            className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${!selectedCategoryId ? 'border-cyan bg-cyan text-white' : 'border-navy-700 text-slate-400 hover:text-slate-700'}`}
          >
            전체
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => onSelectCategory(cat.id)}
              className={`rounded-full border px-3 py-1.5 text-sm font-medium transition ${selectedCategoryId === cat.id ? 'border-cyan bg-cyan text-white' : 'border-navy-700 text-slate-400 hover:text-slate-700'}`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 ? (
        <div className="card-surface grid place-items-center py-16 text-center">
          <Package className="mb-3 h-10 w-10 text-slate-700" />
          <p className="text-sm text-slate-500">해당하는 상품이 없습니다.</p>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
          {filtered.map((product) => {
            const discount = calcDiscountRate(product.original_price, product.club_price);
            return (
              <button
                key={product.id}
                onClick={() => onSelectProduct(product.id)}
                className="card-surface group overflow-hidden text-left transition hover:border-cyan/40 hover:shadow-card-lg"
              >
                <div className="relative aspect-square overflow-hidden bg-navy-900">
                  {product.image_url ? (
                    <img src={product.image_url} alt={product.name} className="h-full w-full object-cover transition duration-300 group-hover:scale-105" />
                  ) : (
                    <div className="grid h-full w-full place-items-center"><Package className="h-10 w-10 text-slate-700" /></div>
                  )}
                  {discount > 0 && (
                    <div className="absolute right-2 top-2 rounded-lg bg-red-500/90 px-2 py-0.5 text-xs font-bold text-white">{discount}%</div>
                  )}
                </div>
                <div className="p-3">
                  <h3 className="line-clamp-2 text-sm font-medium text-slate-800 transition group-hover:text-cyan">{product.name}</h3>
                  <div className="mt-2 flex items-baseline gap-1.5">
                    <span className="font-gothic text-base font-bold text-cyan">{formatKRW(product.original_price)}</span>
                    {product.club_price < product.original_price && (
                      <span className="text-xs text-slate-500 line-through">{formatKRW(product.club_price)}</span>
                    )}
                  </div>
                  {product.club_price < product.original_price && (
                    <div className="mt-1 text-xs font-medium text-gold-deep">멤버쉽 구독 시 {formatKRW(product.club_price)}</div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

// ---------------- 상품 상세 ----------------

function GuestProductDetail({ product, settings, onBack, onAddToCart, onBuyNow }: {
  product: Product | null;
  settings: Setting[];
  onBack: () => void;
  onAddToCart: (product: Product, qty: number, opts?: SelectedOption[]) => void;
  onBuyNow: (product: Product, qty: number, opts?: SelectedOption[]) => void;
}) {
  const [qty, setQty] = useState(1);
  const [selectedOptions, setSelectedOptions] = useState<Record<number, number>>({});
  const [added, setAdded] = useState(false);

  if (!product) {
    return (
      <div className="grid place-items-center py-20 text-slate-500">
        <p>상품을 찾을 수 없습니다.</p>
        <button onClick={onBack} className="btn-ghost mt-4 px-4 py-2 text-sm">목록</button>
      </div>
    );
  }

  const options = product.options ?? [];
  const optionAddition = options.reduce((sum, opt, oi) => {
    const vi = selectedOptions[oi];
    if (vi === undefined) return sum;
    return sum + (opt.values[vi]?.price_addition ?? 0);
  }, 0);
  const allOptionsSelected = options.length === 0 || options.every((_, oi) => selectedOptions[oi] !== undefined);
  const totalPrice = (product.original_price + optionAddition) * qty;
  const discount = calcDiscountRate(product.original_price, product.club_price);
  const sellDiscount = 0; // 비회원은 일반 판매가 기준

  const defaultFee = parseInt(getSettingValue(settings, 'shipping_default_fee') ?? '3000', 10);
  const freeThreshold = parseInt(getSettingValue(settings, 'shipping_free_threshold') ?? '50000', 10);
  const productShippingFee = product.use_default_shipping ? defaultFee : (product.shipping_fee ?? 0);
  const isFreeShipping = totalPrice >= freeThreshold;

  function buildOpts(): SelectedOption[] | undefined {
    const opts: SelectedOption[] = options.map((opt, oi) => {
      const vi = selectedOptions[oi]!;
      return { name: opt.name, value: opt.values[vi].label, price_addition: opt.values[vi].price_addition };
    });
    return opts.length > 0 ? opts : undefined;
  }

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">목록</button>
      <div className="grid gap-6 lg:grid-cols-2">
        <div className="card-surface overflow-hidden">
          <div className="relative aspect-square w-full overflow-hidden bg-navy-900">
            {product.image_url ? (
              <img src={product.image_url} alt={product.name} className="h-full w-full object-cover" />
            ) : (
              <div className="grid h-full w-full place-items-center"><Package className="h-12 w-12 text-slate-700" /></div>
            )}
          </div>
        </div>
        <div className="space-y-4">
          <div className="card-surface p-5">
            <h1 className="font-gothic text-xl font-bold text-slate-800">{product.name}</h1>
            {product.sku && <p className="mt-1 text-xs text-slate-500">SKU: {product.sku}</p>}
            <div className="mt-4 flex items-baseline gap-3">
              <span className="font-gothic text-2xl font-bold text-cyan">{formatKRW(product.original_price)}</span>
              {product.club_price < product.original_price && (
                <span className="text-base text-slate-500 line-through">{formatKRW(product.club_price)}</span>
              )}
            </div>
            {product.club_price < product.original_price && (
              <div className="mt-1 rounded-lg border border-gold/30 bg-gold/5 px-4 py-2 text-sm">
                <span className="font-medium text-gold-deep">멤버쉽 구독 시 {formatKRW(product.club_price)}</span>
                {discount > 0 && <span className="ml-2 text-xs text-slate-500">({discount}% 추가 할인)</span>}
              </div>
            )}
            {product.description && (
              <p className="mt-4 whitespace-pre-line text-sm leading-relaxed text-slate-400">{product.description}</p>
            )}
            <div className="mt-4 rounded-lg border border-navy-700 bg-navy-900/50 p-3">
              <div className="flex items-center gap-2 text-sm">
                <Package className="h-4 w-4 shrink-0 text-cyan" />
                <span className="text-slate-600">배송비</span>
                <span className="font-bold text-slate-800">{isFreeShipping ? '무료' : formatKRW(productShippingFee)}</span>
                <span className="text-xs text-slate-500">({formatKRW(freeThreshold)} 이상 무료)</span>
              </div>
            </div>
            {options.length > 0 && options.map((opt, oi) => (
              <div key={oi} className="mt-4">
                <label className="mb-1.5 block text-sm font-semibold text-slate-700">
                  <span className="text-cyan">●</span> {opt.name}
                  <span className="ml-1 text-xs font-normal text-red-400">* 필수</span>
                </label>
                <select
                  value={selectedOptions[oi] ?? ''}
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '') setSelectedOptions((prev) => { const next = { ...prev }; delete next[oi]; return next; });
                    else setSelectedOptions((prev) => ({ ...prev, [oi]: parseInt(val, 10) }));
                  }}
                  className="w-full rounded-lg border border-navy-600 bg-white px-4 py-3 text-sm font-medium text-slate-700 focus:outline-none focus:ring-2 focus:ring-cyan/30"
                >
                  <option value="">{opt.name}을(를) 선택하세요</option>
                  {opt.values.map((v, vi) => (
                    <option key={vi} value={vi}>{v.label}{v.price_addition !== 0 ? ` (+${formatKRW(v.price_addition)})` : ''}</option>
                  ))}
                </select>
              </div>
            ))}
          </div>
          <div className="card-surface p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm font-medium text-slate-600">수량</span>
              <div className="flex items-center gap-3">
                <button onClick={() => setQty((q) => Math.max(1, q - 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-navy-700 text-slate-400 hover:border-cyan hover:text-cyan"><Minus className="h-4 w-4" /></button>
                <span className="w-8 text-center font-gothic text-lg font-bold text-slate-800">{qty}</span>
                <button onClick={() => setQty((q) => Math.min(product.stock, q + 1))} className="grid h-8 w-8 place-items-center rounded-lg border border-navy-700 text-slate-400 hover:border-cyan hover:text-cyan"><Plus className="h-4 w-4" /></button>
              </div>
            </div>
            <div className="mt-4 flex items-center justify-between border-t border-navy-700 pt-4 text-sm">
              <span className="text-slate-400">총 상품 금액</span>
              <span className="font-gothic text-xl font-bold text-cyan">{formatKRW(totalPrice)}</span>
            </div>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => { onAddToCart(product, qty, buildOpts()); setAdded(true); setTimeout(() => setAdded(false), 2000); }}
                disabled={!allOptionsSelected}
                className="btn-ghost flex-1"
              >
                {added ? <><Check className="h-4 w-4" /> 추가됨</> : <><ShoppingCart className="h-4 w-4" /> 장바구니 담기</>}
              </button>
              <button onClick={() => onBuyNow(product, qty, buildOpts())} disabled={!allOptionsSelected} className="btn-primary flex-1">
                <Zap className="h-4 w-4" /> 바로 구매
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

// ---------------- 장바구니 ----------------

function GuestCart({ products, onBack, onCheckout, onChange, onRemove }: {
  products: Product[];
  onBack: () => void;
  onCheckout: () => void;
  onChange: (index: number, qty: number) => void;
  onRemove: (index: number) => void;
}) {
  const cartItems = getGuestCart();
  const rows = cartItems.map((it, idx) => ({ it, idx, product: products.find((p) => p.id === it.product_id) ?? null }));
  const visible = rows.filter((r) => r.product);

  const totalAmount = visible.reduce((sum, r) => {
    const optAdd = (r.it.selected_options ?? []).reduce((s, o) => s + (o.price_addition ?? 0), 0);
    return sum + (r.product!.original_price + optAdd) * r.it.quantity;
  }, 0);

  if (visible.length === 0) {
    return (
      <div className="card-surface grid place-items-center py-20 text-center">
        <ShoppingCart className="mb-4 h-12 w-12 text-slate-700" />
        <p className="text-sm text-slate-500">장바구니가 비어 있습니다.</p>
        <button onClick={onBack} className="btn-primary mt-5 px-5 py-2.5 text-sm">쇼핑 계속하기 <ArrowRight className="ml-1 inline h-4 w-4" /></button>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">쇼핑몰</button>
      <h1 className="font-gothic text-2xl font-bold text-slate-800">장바구니</h1>
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-3 lg:col-span-2">
          {visible.map(({ it, idx, product }) => {
            const optAdd = (it.selected_options ?? []).reduce((s, o) => s + (o.price_addition ?? 0), 0);
            return (
              <div key={idx} className="card-surface p-4">
                <div className="flex gap-4">
                  <div className="h-20 w-20 shrink-0 overflow-hidden rounded-lg bg-navy-900">
                    {product!.image_url && <img src={product!.image_url} alt="" className="h-full w-full object-cover" />}
                  </div>
                  <div className="flex-1">
                    <h3 className="text-sm font-medium text-slate-800">{product!.name}</h3>
                    {it.selected_options && it.selected_options.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-1">
                        {it.selected_options.map((o, i) => (
                          <span key={i} className="rounded-md bg-cyan/10 px-2 py-0.5 text-xs text-cyan">{o.name}: {o.value}</span>
                        ))}
                      </div>
                    )}
                    <div className="mt-1 font-gothic text-base font-bold text-cyan">{formatKRW(product!.original_price + optAdd)}</div>
                    <div className="mt-3 flex items-center gap-2">
                      <button onClick={() => onChange(idx, it.quantity - 1)} className="grid h-7 w-7 place-items-center rounded-lg border border-navy-700 text-slate-400 hover:border-cyan hover:text-cyan"><Minus className="h-3.5 w-3.5" /></button>
                      <span className="w-8 text-center text-sm font-medium text-slate-800">{it.quantity}</span>
                      <button onClick={() => onChange(idx, it.quantity + 1)} className="grid h-7 w-7 place-items-center rounded-lg border border-navy-700 text-slate-400 hover:border-cyan hover:text-cyan"><Plus className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                  <div className="text-right">
                    <button onClick={() => onRemove(idx)} className="grid h-7 w-7 place-items-center rounded-lg text-slate-500 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
                    <div className="mt-2 font-gothic text-base font-bold text-slate-800">{formatKRW((product!.original_price + optAdd) * it.quantity)}</div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
        <div className="space-y-4">
          <div className="card-surface p-5">
            <h3 className="font-gothic text-base font-semibold text-slate-800">결제 요약</h3>
            <div className="mt-4 border-t border-navy-700 pt-2">
              <div className="flex justify-between">
                <span className="font-medium text-slate-800">결제 금액</span>
                <span className="font-gothic text-xl font-bold text-cyan">{formatKRW(totalAmount)}</span>
              </div>
            </div>
            <button onClick={onCheckout} className="btn-primary mt-5 w-full">주문하기 <ArrowRight className="ml-1 inline h-4 w-4" /></button>
          </div>
        </div>
      </div>
    </div>
  );
}
