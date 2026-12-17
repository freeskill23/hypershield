import { useEffect, useState, useCallback } from 'react';
import { adminSupabase, isAdminSupabaseConfigured } from './adminSupabase';
import {
  Profile, SubscriptionPlan, Category, Product, ProductOption, Order, OrderItem, Post, Setting, Inquiry, Review, TrialApplication,
  B2BApplication, B2BApplicationStatus, ProductChannel, GuestOrder,
} from './types';

function useAdminCollection<T>(
  table: string,
  order?: { column: string; ascending?: boolean },
  enabled: boolean = true,
  filter?: { column: string; value: any },
) {
  const [items, setItems] = useState<T[]>([]);
  const [loading, setLoading] = useState(true);

  const orderCol = order?.column;
  const orderAsc = order?.ascending;
  const filterCol = filter?.column;
  const filterVal = filter?.value;

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      if (!isAdminSupabaseConfigured || !adminSupabase) {
        setItems([]);
        return;
      }
      let q = adminSupabase.from(table).select('*');
      if (filterCol && filterVal !== undefined) q = q.eq(filterCol, filterVal);
      if (orderCol) q = q.order(orderCol, { ascending: orderAsc ?? false });
      const { data, error } = await q;
      if (error) throw error;
      setItems((data as T[]) ?? []);
    } catch (e) {
      console.error(`${table} load error`, e);
      setItems([]);
    } finally {
      setLoading(false);
    }
  }, [table, orderCol, orderAsc, filterCol, filterVal]);

  useEffect(() => {
    if (!enabled) return;
    refresh();
  }, [refresh, enabled]);

  return { items, loading, refresh };
}

export function useAdminProducts(enabled: boolean = true) {
  return useAdminCollection<Product>('products', { column: 'sort_order', ascending: true }, enabled);
}
export function useAdminCategories(enabled: boolean = true) {
  return useAdminCollection<Category>('categories', { column: 'sort_order', ascending: true }, enabled);
}
export function useAdminOrders(enabled: boolean = true) {
  return useAdminCollection<Order>('orders', { column: 'created_at', ascending: false }, enabled);
}

export function useAdminGuestOrders(enabled: boolean = true) {
  return useAdminCollection<GuestOrder>('guest_orders', { column: 'created_at', ascending: false }, enabled);
}

export function useAdminOrderItems(enabled: boolean = true) {
  return useAdminCollection<OrderItem>('order_items', { column: 'created_at', ascending: true }, enabled);
}
export function useAdminProfiles(enabled: boolean = true) {
  return useAdminCollection<Profile>('profiles', { column: 'created_at', ascending: false }, enabled);
}
export function useAdminPosts(enabled: boolean = true) {
  return useAdminCollection<Post>('posts', { column: 'created_at', ascending: false }, enabled);
}
export function useAdminPlans(enabled: boolean = true) {
  return useAdminCollection<SubscriptionPlan>('subscription_plans', { column: 'sort_order', ascending: true }, enabled);
}
export function useAdminSettings(enabled: boolean = true) {
  return useAdminCollection<Setting>('settings', undefined, enabled);
}
export function useAdminInquiries(enabled: boolean = true) {
  return useAdminCollection<Inquiry>('inquiries', { column: 'created_at', ascending: false }, enabled);
}

export async function answerInquiry(inquiryId: string, answer: string, adminId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('inquiries')
    .update({
      answer,
      status: 'answered',
      answered_at: new Date().toISOString(),
      answered_by: adminId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inquiryId);
  if (error) throw new Error(`답변 작성 실패: ${error.message}`);
}

export async function deleteInquiry(inquiryId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('inquiries').delete().eq('id', inquiryId);
  if (error) throw new Error(`문의 삭제 실패: ${error.message}`);
}

export async function updateInquiryAnswer(inquiryId: string, answer: string, adminId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('inquiries')
    .update({
      answer,
      answered_at: new Date().toISOString(),
      answered_by: adminId,
      updated_at: new Date().toISOString(),
    })
    .eq('id', inquiryId);
  if (error) throw new Error(`답변 수정 실패: ${error.message}`);
}

export function getSettingValue(settings: Setting[], key: string): string | null {
  return settings.find((s) => s.key === key)?.value ?? null;
}

export async function updateSetting(key: string, value: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('settings')
    .upsert({ key, value, updated_at: new Date().toISOString() });
  if (error) console.error('update setting error', error);
}

export async function createProduct(input: {
  name: string; category: string; category_id?: string | null; category_ids?: string[] | null;
  original_price: number; club_price: number; b2b_price?: number | null; description?: string;
  image_url?: string | null; b2b_image_url?: string | null; sub_images?: string[] | null; detail_images?: string[] | null;
  sku?: string | null; stock?: number; sort_order?: number;
  detail_link?: string | null; options?: ProductOption[] | null;
  youtube_urls?: string[] | null;
  use_default_shipping?: boolean; shipping_fee?: number | null; shipping_type?: string;
  channel?: ProductChannel;
  is_trial_available?: boolean;
  is_b2b_active?: boolean;
}): Promise<Product | null> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return null;
  const { data, error } = await adminSupabase.from('products').insert({
    name: input.name, category: input.category, category_id: input.category_id ?? null,
    category_ids: input.category_ids ?? null,
    original_price: input.original_price, club_price: input.club_price,
    b2b_price: input.b2b_price ?? null,
    is_b2b_active: input.is_b2b_active ?? false,
    description: input.description || null, image_url: input.image_url ?? null, b2b_image_url: input.b2b_image_url ?? null,
    sub_images: input.sub_images ?? null, detail_images: input.detail_images ?? null,
    sku: input.sku ?? null, stock: input.stock ?? 100, sort_order: input.sort_order ?? 0, is_active: true,
    detail_link: input.detail_link ?? null,
    options: input.options ?? null,
    youtube_urls: input.youtube_urls ?? null,
    use_default_shipping: input.use_default_shipping ?? true,
    shipping_fee: input.shipping_fee ?? null,
    shipping_type: input.shipping_type ?? 'default',
    channel: input.channel ?? 'both',
    is_trial_available: input.is_trial_available ?? false,
  }).select().single();
  if (error) { console.error('create product error', error); return null; }
  return data as Product;
}

export async function updateProduct(id: string, patch: Partial<Product>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('products').update(patch).eq('id', id);
  if (error) console.error('update product error', error);
}

// ============================================================
// B2B applications (승인 관리)
// ============================================================

export function useAdminB2BApplications(enabled: boolean = true) {
  return useAdminCollection<B2BApplication>('b2b_applications', { column: 'created_at', ascending: false }, enabled);
}

export async function reviewB2BApplication(
  applicationId: string,
  userId: string,
  status: B2BApplicationStatus,
  companyName: string,
  rejectReason?: string,
) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const now = new Date().toISOString();
  const { error: appError } = await adminSupabase
    .from('b2b_applications')
    .update({ status, reject_reason: rejectReason ?? null, reviewed_at: now })
    .eq('id', applicationId);
  if (appError) throw new Error(`B2B 신청 처리 실패: ${appError.message}`);
  const { error: profileError } = await adminSupabase
    .from('profiles')
    .update({
      b2b_status: status === 'approved' ? 'approved' : 'rejected',
      ...(status === 'approved' ? { b2b_approved_at: now, b2b_company_name: companyName } : {}),
    })
    .eq('id', userId);
  if (profileError) throw new Error(`회원 B2B 상태 변경 실패: ${profileError.message}`);
}

export async function revokeB2BAccess(userId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('profiles').update({ b2b_status: 'none' }).eq('id', userId);
  if (error) throw new Error(`B2B 권한 해제 실패: ${error.message}`);
}

export async function createB2BLicenseUrl(path: string): Promise<string | null> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return null;
  const { data, error } = await adminSupabase.storage.from('b2b-documents').createSignedUrl(path, 300);
  if (error || !data) return null;
  return data.signedUrl;
}

export async function deleteProduct(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('products').delete().eq('id', id);
  if (error) console.error('delete product error', error);
}

export async function createCategory(name: string, sortOrder: number = 0, visibleGrades: string[] | null = null) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('categories').insert({ name, sort_order: sortOrder, visible_grades: visibleGrades });
}
export async function updateCategory(id: string, patch: Partial<Category>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('categories').update(patch).eq('id', id);
}
export async function deleteCategory(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('categories').delete().eq('id', id);
}

export async function createPost(input: {
  title: string; content: string; excerpt?: string; category?: string;
  visibility: 'public' | 'members'; is_pinned?: boolean;
}): Promise<Post | null> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return null;
  const { data, error } = await adminSupabase.from('posts').insert({
    title: input.title, content: input.content, excerpt: input.excerpt || null,
    category: input.category || null, visibility: input.visibility, is_pinned: input.is_pinned ?? false,
  }).select().single();
  if (error) { console.error('create post error', error); return null; }
  return data as Post;
}
export async function updatePost(id: string, patch: Partial<Post>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('posts').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
}
export async function deletePost(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('posts').delete().eq('id', id);
}

export async function createPlan(input: Omit<SubscriptionPlan, 'id' | 'created_at'>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('subscription_plans').insert({
    name: input.name, description: input.description, monthly_price: input.monthly_price,
    tier: input.tier, discount_rate: input.discount_rate, is_active: input.is_active, sort_order: input.sort_order,
  });
}
export async function updatePlan(id: string, patch: Partial<SubscriptionPlan>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('subscription_plans').update(patch).eq('id', id);
}
export async function deletePlan(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('subscription_plans').delete().eq('id', id);
}

export async function updateOrderStatus(orderId: string, status: Order['status'], extra?: Partial<Order>) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const patch: Partial<Order> & { status: Order['status'] } = { status, ...extra };
  if (status === 'shipped' && !extra?.shipped_at) patch.shipped_at = new Date().toISOString();
  if (status === 'delivered' && !extra?.delivered_at) patch.delivered_at = new Date().toISOString();
  if (status === 'cancelled' && !extra?.cancelled_at) patch.cancelled_at = new Date().toISOString();
  const { error } = await adminSupabase.from('orders').update(patch).eq('id', orderId);
  if (error) throw new Error(`주문 상태 변경 실패: ${error.message}`);
}

export async function batchUpdateOrderStatus(orderIds: string[], status: Order['status']) {
  if (!isAdminSupabaseConfigured || !adminSupabase || orderIds.length === 0) return;
  const patch: Partial<Order> & { status: Order['status'] } = { status };
  if (status === 'delivered') patch.delivered_at = new Date().toISOString();
  const { error } = await adminSupabase.from('orders').update(patch).in('id', orderIds);
  if (error) throw new Error(`일괄 주문 상태 변경 실패: ${error.message}`);
}

export async function deleteOrder(orderId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('orders').delete().eq('id', orderId);
  if (error) throw new Error(`주문 삭제 실패: ${error.message}`);
}

export async function batchDeleteOrders(orderIds: string[]) {
  if (!isAdminSupabaseConfigured || !adminSupabase || orderIds.length === 0) return;
  const { error } = await adminSupabase.from('orders').delete().in('id', orderIds);
  if (error) throw new Error(`일괄 주문 삭제 실패: ${error.message}`);
}

// ============================================================
// Guest orders (비회원 주문 — 공동구매 비회원 참여 포함)
// ============================================================

export async function updateGuestOrderStatus(
  orderId: string,
  status: Order['status'],
  extra?: Partial<Pick<GuestOrder, 'carrier' | 'tracking_number' | 'shipped_at' | 'delivered_at' | 'cancelled_at'>>,
) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const patch: Record<string, any> = { status, ...extra };
  if (status === 'shipped' && !extra?.shipped_at) patch.shipped_at = new Date().toISOString();
  if (status === 'delivered' && !extra?.delivered_at) patch.delivered_at = new Date().toISOString();
  if (status === 'cancelled' && !extra?.cancelled_at) patch.cancelled_at = new Date().toISOString();
  const { error } = await adminSupabase.from('guest_orders').update(patch).eq('id', orderId);
  if (error) throw new Error(`비회원 주문 상태 변경 실패: ${error.message}`);
}

export async function setProfileRole(user_id: string, role: 'member' | 'admin') {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('profiles').update({ role }).eq('id', user_id);
}

export async function setSpecialMemberStatus(user_id: string, status: 'requested' | 'approved' | null) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('profiles').update({ special_member_status: status }).eq('id', user_id);
}

export async function batchSetSpecialMemberStatus(userIds: string[], status: 'requested' | 'approved' | null) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('profiles')
    .update({ special_member_status: status })
    .in('id', userIds);
  if (error) console.error('batch set special member status error', error);
}
export async function deleteProfile(user_id: string, admin_id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { ok: false, error: 'Supabase가 설정되지 않았습니다.' };
  if (user_id === admin_id) return { ok: false, error: '자기 자신은 삭제할 수 없습니다.' };
  const apiUrl = `${(adminSupabase as any).supabaseUrl}/functions/v1/admin-delete-user`;
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(adminSupabase as any).supabaseKey}`,
      apikey: (adminSupabase as any).supabaseKey,
    },
    body: JSON.stringify({ user_id, admin_id }),
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    return { ok: false, error: errBody.error || `회원 삭제에 실패했습니다. (${response.status})` };
  }
  const data = await response.json();
  if (data.error) return { ok: false, error: data.error };
  return { ok: true };
}

export async function changeMemberGrade(userId: string, planId: string, tier: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('profiles').update({
    subscription_plan_id: planId, subscription_tier: tier,
  }).eq('id', userId);
}

export async function manuallyActivateSubscription(
  userId: string,
  input: { planId: string; tier: string; expiresAt: string; billingPeriod?: 'monthly' | 'annual' | null },
) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const now = new Date().toISOString();
  const patch: Record<string, any> = {
    subscription_status: 'active',
    subscription_plan_id: input.planId,
    subscription_tier: input.tier,
    subscription_expires_at: input.expiresAt,
    subscription_started_at: now,
  };
  if (input.billingPeriod) patch.subscription_billing_period = input.billingPeriod;
  const { error } = await adminSupabase.from('profiles').update(patch).eq('id', userId);
  if (error) throw new Error(`구독 활성화 실패: ${error.message}`);
}

export async function deactivateSubscription(userId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('profiles').update({
    subscription_status: 'none',
    subscription_expires_at: null,
    subscription_started_at: null,
    subscription_billing_period: null,
  }).eq('id', userId);
  if (error) throw new Error(`구독 해제 실패: ${error.message}`);
}

export async function fetchPendingBankTransfers() {
  if (!isAdminSupabaseConfigured || !adminSupabase) return [];
  const { data, error } = await adminSupabase
    .from('subscription_payments')
    .select('id, user_id, plan_id, amount, status, depositor_name, billing_period, payment_method, created_at')
    .eq('payment_method', 'bank_transfer')
    .eq('status', 'pending')
    .order('created_at', { ascending: true });
  if (error) { console.error('fetch pending bank transfers error', error); return []; }
  return data ?? [];
}

export async function fetchCardSubscriptionPayments() {
  if (!isAdminSupabaseConfigured || !adminSupabase) return [];
  const { data, error } = await adminSupabase
    .from('subscription_payments')
    .select('id, user_id, plan_id, portone_payment_id, amount, status, billing_period, error_message, created_at, confirmed_at')
    .eq('payment_method', 'card')
    .order('created_at', { ascending: false })
    .limit(100);
  if (error) { console.error('fetch card subscription payments error', error); return []; }
  return data ?? [];
}

export async function confirmBankTransferPayment(
  paymentId: string,
  userId: string,
  planId: string,
  tier: string,
  billingPeriod: 'monthly' | 'annual',
  adminId: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { ok: false, error: 'Supabase가 설정되지 않았습니다.' };
  const now = new Date();
  const expiresAt = new Date(now);
  if (billingPeriod === 'annual') expiresAt.setFullYear(expiresAt.getFullYear() + 1);
  else expiresAt.setMonth(expiresAt.getMonth() + 1);

  const { error: profileError } = await adminSupabase
    .from('profiles')
    .update({
      subscription_status: 'active',
      subscription_plan_id: planId,
      subscription_tier: tier,
      subscription_started_at: now.toISOString(),
      subscription_expires_at: expiresAt.toISOString(),
      subscription_billing_period: billingPeriod,
    })
    .eq('id', userId);
  if (profileError) return { ok: false, error: `구독 활성화 실패: ${profileError.message}` };

  const { error: payError } = await adminSupabase
    .from('subscription_payments')
    .update({
      status: 'paid',
      confirmed_at: now.toISOString(),
      confirmed_by: adminId,
    })
    .eq('id', paymentId);
  if (payError) return { ok: false, error: `결제 기록 업데이트 실패: ${payError.message}` };
  return { ok: true };
}

export async function rejectBankTransferPayment(paymentId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('subscription_payments')
    .update({ status: 'rejected' })
    .eq('id', paymentId);
  if (error) throw new Error(`입금 확인 거절 실패: ${error.message}`);
}

export async function batchChangeMemberGrade(userIds: string[], planId: string, tier: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('profiles').update({
    subscription_plan_id: planId, subscription_tier: tier,
  }).in('id', userIds);
  if (error) console.error('batch change grade error', error);
}

export async function resetMemberPassword(userId: string, newPassword: string, adminId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) throw new Error('Supabase가 설정되지 않았습니다.');
  const apiUrl = `${(adminSupabase as any).supabaseUrl}/functions/v1/admin-reset-password`;
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(adminSupabase as any).supabaseKey}`,
      apikey: (adminSupabase as any).supabaseKey,
    },
    body: JSON.stringify({ user_id: userId, new_password: newPassword, admin_id: adminId }),
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error || `비밀번호 변경에 실패했습니다. (${response.status})`);
  }
  const data = await response.json();
  if (data.error) throw new Error(data.error);
}

export interface ReviewImage {
  url: string;
  author?: string | null;
}

export interface ScrapedProductInfo {
  title: string | null; description: string | null; image_url: string | null;
  original_price: number | null; store_name: string | null;
  review_images: ReviewImage[];
  review_count: number | null;
  review_rating: number | null;
}

export async function fetchProductInfo(url: string): Promise<ScrapedProductInfo> {
  if (!isAdminSupabaseConfigured || !adminSupabase) throw new Error('Supabase가 설정되지 않았습니다.');
  const apiUrl = `${(adminSupabase as any).supabaseUrl}/functions/v1/fetch-product-info`;
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${(adminSupabase as any).supabaseKey}`,
      apikey: (adminSupabase as any).supabaseKey,
    },
    body: JSON.stringify({ url }),
  });
  if (!response.ok) {
    const errBody = await response.json().catch(() => ({}));
    throw new Error(errBody.error || `상품 정보를 가져오지 못했습니다. (${response.status})`);
  }
  const data = await response.json();
  if (data.error) throw new Error(data.error);
  return data as ScrapedProductInfo;
}

// ============================================================
// Reviews (admin)
// ============================================================

export function useAdminReviews(enabled: boolean = true) {
  return useAdminCollection<Review>('product_reviews', { column: 'created_at', ascending: false }, enabled);
}

export async function createAdminReview(input: {
  product_id: string;
  author_email: string;
  rating: number;
  content: string;
  images?: string[];
  created_at?: string;
}): Promise<boolean> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return false;
  const { error } = await adminSupabase.rpc('admin_create_product_review', {
    p_product_id: input.product_id,
    p_author_email: input.author_email,
    p_rating: input.rating,
    p_content: input.content,
    p_images: input.images && input.images.length > 0 ? input.images : [],
    p_created_at: input.created_at ?? null,
  });
  if (error) { console.error('create admin review error', error); return false; }
  return true;
}

export async function deleteAdminReview(reviewId: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  await adminSupabase.from('product_reviews').delete().eq('id', reviewId);
}

// ============================================================
// Trial applications (체험단 관리)
// ============================================================

export function useAdminTrialApplications(enabled: boolean = true) {
  return useAdminCollection<TrialApplication>('trial_applications', { column: 'created_at', ascending: false }, enabled);
}

export async function approveTrialApplication(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('trial_applications')
    .update({ status: 'approved', updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`승인 실패: ${error.message}`);
}

export async function rejectTrialApplication(id: string, reason: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('trial_applications')
    .update({ status: 'rejected', reject_reason: reason, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`거절 실패: ${error.message}`);
}

export async function shipTrialApplication(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('trial_applications')
    .update({ status: 'shipped', shipped_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`발송 처리 실패: ${error.message}`);
}

export async function completeTrialApplication(id: string, comment: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('trial_applications')
    .update({ status: 'completed', admin_comment: comment, completed_at: new Date().toISOString(), updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`완료 처리 실패: ${error.message}`);
}

export async function deleteTrialApplication(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase.from('trial_applications').delete().eq('id', id);
  if (error) throw new Error(`삭제 실패: ${error.message}`);
}

export interface VisitorLogRow {
  id: string;
  session_id: string;
  path: string;
  referrer: string | null;
  search_keyword: string | null;
  user_agent: string | null;
  is_mobile: boolean;
  created_at: string;
}

export async function fetchVisitorLogs(days: number = 7): Promise<VisitorLogRow[]> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return [];
  const since = new Date(Date.now() - days * 86400000).toISOString();
  const { data, error } = await adminSupabase
    .from('visitor_logs')
    .select('*')
    .gte('created_at', since)
    .order('created_at', { ascending: false });
  if (error) { console.error('fetch visitor logs error', error); return []; }
  return (data as VisitorLogRow[]) ?? [];
}

export interface AnalyticsData {
  totalVisitors: number;
  uniqueVisitors: number;
  mobileVisitors: number;
  todayVisitors: number;
  todayUniqueVisitors: number;
  pathCounts: { path: string; count: number }[];
  referrerCounts: { referrer: string; count: number }[];
  keywordCounts: { keyword: string; count: number }[];
  dailyCounts: { date: string; count: number; unique: number }[];
  recentVisits: VisitorLogRow[];
}

export function analyzeVisitorLogs(logs: VisitorLogRow[]): AnalyticsData {
  const now = new Date();
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;

  const uniqueSessions = new Set(logs.map(l => l.session_id));
  const todayLogs = logs.filter(l => l.created_at.slice(0, 10) === todayStr);
  const todayUniqueSessions = new Set(todayLogs.map(l => l.session_id));

  const pathMap = new Map<string, number>();
  for (const l of logs) {
    pathMap.set(l.path, (pathMap.get(l.path) ?? 0) + 1);
  }
  const pathCounts = [...pathMap.entries()]
    .map(([path, count]) => ({ path, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  const referrerMap = new Map<string, number>();
  for (const l of logs) {
    if (!l.referrer) continue;
    let host = l.referrer;
    try { host = new URL(l.referrer).hostname; } catch {}
    referrerMap.set(host, (referrerMap.get(host) ?? 0) + 1);
  }
  const referrerCounts = [...referrerMap.entries()]
    .map(([referrer, count]) => ({ referrer, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 15);

  const keywordMap = new Map<string, number>();
  for (const l of logs) {
    if (!l.search_keyword) continue;
    keywordMap.set(l.search_keyword, (keywordMap.get(l.search_keyword) ?? 0) + 1);
  }
  const keywordCounts = [...keywordMap.entries()]
    .map(([keyword, count]) => ({ keyword, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 20);

  const dailyMap = new Map<string, { count: number; sessions: Set<string> }>();
  for (const l of logs) {
    const day = l.created_at.slice(0, 10);
    if (!dailyMap.has(day)) dailyMap.set(day, { count: 0, sessions: new Set() });
    const e = dailyMap.get(day)!;
    e.count++;
    e.sessions.add(l.session_id);
  }
  const dailyCounts = [...dailyMap.entries()]
    .map(([date, v]) => ({ date, count: v.count, unique: v.sessions.size }))
    .sort((a, b) => a.date.localeCompare(b.date));

  return {
    totalVisitors: logs.length,
    uniqueVisitors: uniqueSessions.size,
    mobileVisitors: logs.filter(l => l.is_mobile).length,
    todayVisitors: todayLogs.length,
    todayUniqueVisitors: todayUniqueSessions.size,
    pathCounts,
    referrerCounts,
    keywordCounts,
    dailyCounts,
    recentVisits: logs.slice(0, 50),
  };
}
