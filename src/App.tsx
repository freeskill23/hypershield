import { useState, useCallback, useEffect } from 'react';
import { LogOut, User, ShoppingCart, Building2, Users } from 'lucide-react';
import { AuthProvider, useAuth } from './lib/auth';
import {
  useProducts, useCategories, useOrders, useUserOrderItems, useProfiles, usePosts,
  useSubscriptionPlans, useCart, useAddresses, useSettings, useInquiries, useReviews,
  useTrialApplications, getMyPendingCardOrders, confirmOrderPayment,
  getMyPendingCardPayments, confirmManualSubscriptionPayment, useMyB2BApplication,
} from './lib/data';
import { Profile, Post, Setting, Product, SelectedOption, Inquiry, TrialApplication, ShopChannel, B2BApplication } from './lib/types';
import Gatekeeper from './components/Gatekeeper';
import B2BGatekeeper from './components/B2BGatekeeper';
import SubscriptionGate from './components/SubscriptionGate';
import LandingPage from './components/LandingPage';
import GuestShell from './components/GuestShell';
import BoardList from './components/BoardList';
import BoardDetail from './components/BoardDetail';
import ShopMain from './components/ShopMain';
import ProductDetail from './components/ProductDetail';
import Cart from './components/Cart';
import Checkout from './components/Checkout';
import ShippingPolicy from './components/ShippingPolicy';
import MyPage from './components/MyPage';
import MyTrials from './components/MyTrials';
import B2BGate from './components/B2BGate';
import AdminApp from './components/AdminApp';
import ErrorBoundary from './components/ErrorBoundary';
import { logPageView } from './lib/analytics';
import { useGroupBuys } from './lib/groupBuy';
import GroupBuyView from './components/GroupBuyView';

export type Route =
  | { name: 'landing' }
  | { name: 'board' }
  | { name: 'post'; postId: string }
  | { name: 'shop'; categoryId?: string | null }
  | { name: 'product'; productId: string }
  | { name: 'cart' }
  | { name: 'checkout' }
  | { name: 'trials' }
  | { name: 'subscribe' }
  | { name: 'b2b_apply' }
  | { name: 'shipping_policy' }
  | { name: 'group_buys' }
  | { name: 'group_buy'; slug: string }
  | { name: 'mypage' };

function routeToHash(r: Route): string {
  switch (r.name) {
    case 'landing': return '';
    case 'board': return '#board';
    case 'post': return `#post/${r.postId}`;
    case 'shop': return r.categoryId ? `#shop/${r.categoryId}` : '#shop';
    case 'product': return `#product/${r.productId}`;
    case 'cart': return '#cart';
    case 'trials': return '#trials';
    case 'subscribe': return '#subscribe';
    case 'b2b_apply': return '#b2b-apply';
    case 'shipping_policy': return '#shipping-policy';
    case 'group_buys': return '#group-buys';
    case 'group_buy': return `#group-buy/${r.slug}`;
    case 'checkout': return '#checkout';
    case 'mypage': return '#mypage';
  }
}

function hashToRoute(hash: string): Route {
  const h = hash.replace('#', '');
  if (h === 'board') return { name: 'board' };
  if (h.startsWith('post/')) return { name: 'post', postId: h.slice(5) };
  if (h.startsWith('shop/')) return { name: 'shop', categoryId: h.slice(5) };
  if (h === 'shop') return { name: 'shop' };
  if (h.startsWith('product/')) return { name: 'product', productId: h.slice(8) };
  if (h === 'cart') return { name: 'cart' };
  if (h === 'checkout') return { name: 'checkout' };
  if (h === 'trials') return { name: 'trials' };
  if (h === 'subscribe') return { name: 'subscribe' };
  if (h === 'b2b-apply') return { name: 'b2b_apply' };
  if (h === 'group-buys') return { name: 'group_buys' };
  if (h.startsWith('group-buy/')) return { name: 'group_buy', slug: h.slice(10) };
  if (h === 'shipping-policy') return { name: 'shipping_policy' };
  if (h === 'mypage') return { name: 'mypage' };
  return { name: 'landing' };
}

function Shell() {
  const { profile, loading, signOut, refresh: refreshAuth } = useAuth();
  const [route, setRoute] = useState<Route>(() => hashToRoute(window.location.hash));
  const [showAuth, setShowAuth] = useState(false);
  const [buyNowItem, setBuyNowItem] = useState<{ product: Product; quantity: number; selected_options?: SelectedOption[] } | null>(null);

  const authReady = !loading && !!profile;

  const productsHook = useProducts(true);
  const categoriesHook = useCategories(true);
  const ordersHook = useOrders(authReady);
  const orderItemsHook = useUserOrderItems(profile?.id, authReady);
  const profilesHook = useProfiles(authReady && profile?.role === 'admin');
  const postsHook = usePosts(true);
  const plansHook = useSubscriptionPlans(true);
  const settingsHook = useSettings(true);
  const [channel, setChannel] = useState<ShopChannel>(() => {
    try { return (localStorage.getItem('shop_channel') as ShopChannel) || 'member'; } catch { return 'member'; }
  });
  const cartHook = useCart(profile?.id, channel);
  const addressesHook = useAddresses(profile?.id);
  const inquiriesHook = useInquiries(profile?.id, authReady);
  const reviewsHook = useReviews(true);
  const trialsHook = useTrialApplications(profile?.id, authReady);
  const b2bHook = useMyB2BApplication(profile?.id);
  const groupBuysHook = useGroupBuys(true);

  // 로그인한 사용자가 'member'인데 사업자몰 경로로 접근하면 승인 여부에 따라 분기
  useEffect(() => {
    if (!profile) return;
    if (channel === 'b2b' && profile.b2b_status !== 'approved') {
      setRoute({ name: 'b2b_apply' });
    }
  }, [profile, channel, profile?.b2b_status]);

  useEffect(() => {
    if (!profile) return;
    const saved = localStorage.getItem('shop_channel');
    if (saved === 'b2b' || saved === 'member') setChannel(saved);
  }, [profile?.id]);
  const switchChannel = useCallback((next: ShopChannel) => {
    setChannel(next);
    try { localStorage.setItem('shop_channel', next); } catch {}
  }, []);

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    (async () => {
      const pending = await getMyPendingCardOrders();
      for (const order of pending) {
        let confirmed = false;
        for (let attempt = 0; attempt < 8; attempt += 1) {
          if (cancelled) return;
          if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, Math.min(3000 * attempt, 12000)));
          const result = await confirmOrderPayment(order.id, order.portone_payment_id);
          if (result.ok) {
            confirmed = true;
            break;
          }
        }
        if (confirmed) {
          ordersHook.refresh();
          if (window.location.hash === '#checkout') {
            setBuyNowItem(null);
            setRoute({ name: 'mypage' });
            window.history.replaceState({}, '', '#mypage');
          }
        }
      }
    })();
    return () => { cancelled = true; };
  }, [profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!profile) return;
    let cancelled = false;
    (async () => {
      const pending = await getMyPendingCardPayments();
      for (const payment of pending) {
        if (cancelled) return;
        const result = await confirmManualSubscriptionPayment({
          paymentId: payment.portone_payment_id,
          planId: payment.plan_id,
          period: payment.billing_period === 'annual' ? 'annual' : 'monthly',
          amount: payment.amount,
        });
        if (result.ok) refreshAuth();
      }
    })();
    return () => { cancelled = true; };
  }, [profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const refreshAll = useCallback(() => {
    refreshAuth();
    productsHook.refresh();
    categoriesHook.refresh();
    ordersHook.refresh();
    orderItemsHook.refresh();
    profilesHook.refresh();
    postsHook.refresh();
    plansHook.refresh();
    settingsHook.refresh();
    cartHook.refresh();
    addressesHook.refresh();
    inquiriesHook.refresh();
    reviewsHook.refresh();
    trialsHook.refresh();
  }, [productsHook, categoriesHook, ordersHook, orderItemsHook, profilesHook, postsHook, plansHook, settingsHook, cartHook, addressesHook, inquiriesHook, reviewsHook, trialsHook, refreshAuth]);

  const navigate = useCallback((r: Route) => {
    setRoute(r);
    setShowAuth(false);
    const hash = routeToHash(r);
    if (window.location.hash !== hash) {
      window.history.pushState({}, '', hash || '#');
    }
  }, []);

  useEffect(() => {
    const onPopState = () => {
      setRoute(hashToRoute(window.location.hash));
      setShowAuth(false);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  useEffect(() => {
    const path = routeToHash(route).replace('#', '/') || '/';
    logPageView(path);
  }, [route]);

  useEffect(() => {
    if (loading) return;
    if (profile) return;
    if (showAuth) return;
    const hash = window.location.hash.replace('#', '');
    if (hash === 'board') setRoute({ name: 'board' });
    else if (hash.startsWith('post/')) setRoute({ name: 'post', postId: hash.slice(5) });
    else if (hash === 'shop' || hash.startsWith('shop/') || hash === 'b2b-apply'
      || hash.startsWith('product/') || hash === 'cart' || hash === 'checkout'
      || hash === 'group-buys' || hash.startsWith('group-buy/')) {
      setRoute(hashToRoute(hash));
    } else setRoute({ name: 'landing' });
  }, [profile, showAuth, loading]);

  if (loading) {
    return (
      <div className="grid min-h-screen place-items-center bg-navy-950">
        <div className="flex flex-col items-center gap-3 text-slate-400">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-cyan border-t-transparent" />
          <p className="text-sm">로딩 중...</p>
        </div>
      </div>
    );
  }

  if (showAuth && !profile) {
    return channel === 'b2b' ? <B2BGatekeeper /> : <Gatekeeper />;
  }

  if (!profile) {
    // 게스트(비회원)도 상품 목록/상세/장바구니/결제/공동구매 흐름을 이용할 수 있다.
    if (route.name === 'shop' || route.name === 'product' || route.name === 'cart' || route.name === 'checkout'
      || route.name === 'group_buys' || route.name === 'group_buy') {
      return (
        <ErrorBoundary>
          <GuestShell
            route={route}
            navigate={navigate}
            products={productsHook.items}
            categories={categoriesHook.items}
            settings={settingsHook.items}
            onEnterAuth={() => setShowAuth(true)}
          />
        </ErrorBoundary>
      );
    }
    if (route.name === 'board') {
      logPageView('/board');
      return (
        <BoardList
          posts={postsHook.items}
          onSelectPost={(id) => navigate({ name: 'post', postId: id })}
          onBack={() => navigate({ name: 'landing' })}
          isAuthenticated={false}
        />
      );
    }
    if (route.name === 'post') {
      const post = postsHook.items.find((p) => p.id === route.postId) ?? null;
      logPageView(`/post/${route.postId}`);
      return (
        <BoardDetail
          post={post}
          onBack={() => navigate({ name: 'board' })}
          onEnter={() => setShowAuth(true)}
          isAuthenticated={false}
        />
      );
    }
    logPageView('/');
    return (
      <LandingPage
        onEnter={() => { switchChannel('member'); navigate({ name: 'shop' }); setShowAuth(true); }}
        onEnterB2B={() => { switchChannel('b2b'); navigate({ name: 'shop' }); setShowAuth(true); }}
      />
    );
  }

  return (
    <ErrorBoundary>
      <ShellContent
        profile={profile}
        route={route}
        navigate={navigate}
        signOut={signOut}
        refreshAll={refreshAll}
        channel={channel}
        onSwitchChannel={switchChannel}
        b2bApplication={b2bHook.application}
        b2bRefresh={b2bHook.refresh}
        products={productsHook.items}
        categories={categoriesHook.items}
        orders={ordersHook.items}
        orderItems={orderItemsHook.items}
        profiles={profilesHook.items}
        posts={postsHook.items}
        plans={plansHook.items}
        settings={settingsHook.items}
        groupBuys={groupBuysHook.items}
        cartItems={cartHook.items}
        addresses={addressesHook.items}
        inquiries={inquiriesHook.items}
        reviews={reviewsHook.items}
        trials={trialsHook.items}
        onRefreshCart={cartHook.refresh}
        cartCount={cartHook.items.length}
        buyNowItem={buyNowItem}
        onBuyNow={(item) => { setBuyNowItem(item); navigate({ name: 'checkout' }); }}
        onGoBoard={() => navigate({ name: 'board' })}
        onGoTrials={() => navigate({ name: 'trials' })}
        onSubscribe={() => navigate({ name: 'subscribe' })}
      />
    </ErrorBoundary>
  );
}

function ShellContent({
  profile, route, navigate, signOut, refreshAll,
  channel, onSwitchChannel, b2bApplication, b2bRefresh,
  products, categories, orders, orderItems, profiles, posts, plans, settings,
  cartItems, addresses, inquiries, reviews, trials, onRefreshCart, cartCount,
  buyNowItem, onBuyNow, onGoBoard, onGoTrials, onSubscribe, groupBuys,
}: {
  profile: Profile;
  route: Route;
  navigate: (r: Route) => void;
  signOut: () => Promise<void>;
  refreshAll: () => void;
  channel: ShopChannel;
  onSwitchChannel: (c: ShopChannel) => void;
  b2bApplication: B2BApplication | null;
  b2bRefresh: () => void;
  products: any[];
  categories: any[];
  orders: any[];
  orderItems: any[];
  profiles: any[];
  posts: Post[];
  plans: any[];
  settings: Setting[];
  cartItems: any[];
  addresses: any[];
  inquiries: Inquiry[];
  reviews: any[];
  trials: TrialApplication[];
  onRefreshCart: () => void;
  cartCount: number;
  buyNowItem: { product: Product; quantity: number; selected_options?: SelectedOption[] } | null;
  groupBuys: any[];
  onBuyNow: (item: { product: Product; quantity: number; selected_options?: SelectedOption[] }) => void;
  onGoBoard: () => void;
  onGoTrials: () => void;
  onSubscribe: () => void;
}) {
  const [selectedCategoryId, setSelectedCategoryId] = useState<string | null>(
    route.name === 'shop' ? (route.categoryId ?? null) : null,
  );

  useEffect(() => {
    if (route.name === 'shop') {
      setSelectedCategoryId(route.categoryId ?? null);
    } else {
      setSelectedCategoryId(null);
    }
  }, [route]);

  return (
    <div className="min-h-screen bg-navy-950">
      <header className="sticky top-0 z-40 border-b border-navy-700 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between px-5 py-3 md:px-8">
          <button
            onClick={() => navigate({ name: 'shop' })}            className="text-left transition hover:text-cyan"
          >
            <div className="text-[9px] font-medium uppercase tracking-[0.3em] text-slate-500">HYPERSHIELD</div>
            <div className="font-gothic text-base font-bold tracking-tight text-slate-800">
            {channel === 'b2b' ? '하이퍼쉴드 사업자몰' : '하이퍼쉴드 멤버쉽'}
          </div>
          </button>

          <div className="flex items-center gap-3">
            {/* 일반 회원(미구독·사업자 아님)용 상단 진입 버튼 */}
            {channel === 'member' && profile.subscription_status !== 'active' && profile.b2b_status !== 'approved' && (
              <>
                <button
                  onClick={() => navigate({ name: 'b2b_apply' })}
                  className="hidden items-center gap-1.5 rounded-lg border border-navy-700 px-3 py-2 text-sm font-medium text-slate-600 transition hover:border-cyan hover:text-cyan sm:flex"
                >
                  <Building2 className="h-4 w-4" /> 사업자몰입장하기
                </button>
                <button
                  onClick={onSubscribe}
                  className="flex items-center gap-1.5 rounded-lg bg-gold px-3 py-2 text-sm font-bold text-white transition hover:opacity-90"
                >
                  멤버쉽구독하기
                </button>
              </>
            )}
            <button
              onClick={() => navigate({ name: 'group_buys' })}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition ${
                route.name === 'group_buys' || route.name === 'group_buy' ? 'text-cyan' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <Users className="h-4 w-4" /> 공동구매
            </button>
            <button
              onClick={() => navigate({ name: 'cart' })}
              className={`relative flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition ${
                route.name === 'cart' || route.name === 'checkout' ? 'text-cyan' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <ShoppingCart className="h-4 w-4" />
              {cartCount > 0 && (
                <span className="absolute -right-1 -top-1 grid h-4 min-w-[16px] place-items-center rounded-full bg-cyan px-1 text-[10px] font-bold text-white">
                  {cartCount}
                </span>
              )}
            </button>
            <button
              onClick={() => navigate({ name: 'mypage' })}
              className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium transition ${
                route.name === 'mypage' ? 'text-cyan' : 'text-slate-400 hover:text-slate-700'
              }`}
            >
              <User className="h-4 w-4" /> 마이
            </button>
            <div className="grid h-9 w-9 place-items-center rounded-full bg-cyan-sheen text-sm font-bold text-white">
              {profile.full_name.slice(0, 1)}
            </div>
            <button onClick={async () => { await signOut(); }} className="btn-ghost px-3 py-2" title="로그아웃">
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-5 py-6 md:px-8 md:py-8">
        {route.name === 'board' ? (
          <BoardList
            posts={posts}
            onSelectPost={(id) => navigate({ name: 'post', postId: id })}
            onBack={() => navigate({ name: 'shop' })}
            isAuthenticated={true}
          />
        ) : route.name === 'post' ? (
          <BoardDetail
            post={posts.find((p) => p.id === route.postId) ?? null}
            onBack={() => navigate({ name: 'board' })}
            isAuthenticated={true}
          />
        ) : channel === 'b2b' && profile.b2b_status !== 'approved' ? (
          <B2BGate
            profile={profile}
            application={b2bApplication}
            onRefresh={b2bRefresh}
            onBack={() => { onSwitchChannel('member'); navigate({ name: 'shop' }); }}
          />
        ) : route.name === 'b2b_apply' ? (
          <B2BGate
            profile={profile}
            application={b2bApplication}
            onRefresh={b2bRefresh}
            onBack={() => { onSwitchChannel('member'); navigate({ name: 'shop' }); }}
          />
        ) : route.name === 'product' ? (
          <ProductDetail
            product={products.find((p) => p.id === route.productId) ?? null}
            settings={settings}
            reviews={reviews.filter((r: any) => r.product_id === route.productId)}
            hasActiveSubscription={profile.subscription_status === 'active'}
            channel={channel}
            onBack={() => navigate({ name: 'shop' })}
            onBuyNow={onBuyNow}
            onAddedToCart={onRefreshCart}
          />
        ) : route.name === 'cart' ? (
          <Cart
            cartItems={cartItems}
            channel={channel}
            onBack={() => navigate({ name: 'shop' })}
            onCheckout={() => navigate({ name: 'checkout' })}
            onRefresh={onRefreshCart}
          />
        ) : route.name === 'checkout' ? (
          <Checkout
            cartItems={cartItems}
            buyNowItem={buyNowItem}
            addresses={addresses}
            userId={profile.id}
            settings={settings}
            channel={channel}
            onBack={() => navigate({ name: 'cart' })}
            onComplete={() => {
              refreshAll();
              navigate({ name: 'mypage' });
            }}
          />
        ) : route.name === 'trials' ? (
          channel === 'b2b' ? null : (
            <MyTrials
              trials={trials}
              products={products}
              userId={profile.id}
              onRefresh={refreshAll}
            />
          )
        ) : route.name === 'subscribe' ? (
          channel === 'b2b' ? null : (
            <SubscriptionGate
              profile={profile}
              plans={plans}
              settings={settings}
              onSignOut={signOut}
              onActivated={refreshAll}
            />
          )
        ) : route.name === 'shipping_policy' ? (
          <ShippingPolicy onBack={() => navigate({ name: 'shop' })} />
        ) : route.name === 'group_buys' || route.name === 'group_buy' ? (
          <GroupBuyView
            groupBuys={groupBuys}
            products={products}
            channel={channel}
            isAuthenticated={true}
            profile={profile}
            selectedSlug={route.name === 'group_buy' ? route.slug : null}
            onSelectProduct={(id) => navigate({ name: 'product', productId: id })}
            onBack={() => navigate({ name: 'shop' })}
            onRefreshProfile={refreshAll}
          />
        ) : route.name === 'mypage' ? (
          <MyPage
            profile={profile}
            orders={orders}
            orderItems={orderItems}
            addresses={addresses}
            plans={plans}
            inquiries={inquiries}
            reviews={reviews}
            products={products}
            settings={settings}
            onRefresh={refreshAll}
            channel={channel}
          />
        ) : (
          <ShopMain
            products={products}
            categories={categories}
            userTier={profile.subscription_tier}
            hasActiveSubscription={profile.subscription_status === 'active'}
            billingPeriod={profile.subscription_billing_period}
            channel={channel}
            onSwitchChannel={onSwitchChannel}
            onSelectProduct={(id) => navigate({ name: 'product', productId: id })}
            onSelectCategory={(id) => { setSelectedCategoryId(id); navigate({ name: 'shop', categoryId: id }); }}
            selectedCategoryId={selectedCategoryId}
            onGoBoard={onGoBoard}
            onGoTrials={onGoTrials}
            onSubscribe={onSubscribe}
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
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <button
            onClick={() => navigate({ name: 'shipping_policy' })}
            className="underline decoration-slate-400 underline-offset-2 transition hover:text-cyan"
          >
            배송 및 교환/환불 안내
          </button>
          <span>© {new Date().getFullYear()} Hypershield · 하이퍼쉴드</span>
        </div>
      </footer>
    </div>
  );
}

function AppRouter() {
  const [isAdminRoute, setIsAdminRoute] = useState(
    () => window.location.hash.replace('#', '').startsWith('admin'),
  );

  useEffect(() => {
    const onHashChange = () => {
      setIsAdminRoute(window.location.hash.replace('#', '').startsWith('admin'));
    };
    window.addEventListener('hashchange', onHashChange);
    return () => window.removeEventListener('hashchange', onHashChange);
  }, []);

  if (isAdminRoute) {
    return <AdminApp onBackToSite={() => { window.location.replace(window.location.pathname + window.location.search); }} />;
  }
  return (
    <AuthProvider>
      <Shell />
    </AuthProvider>
  );
}

export default function App() {
  return <AppRouter />;
}
