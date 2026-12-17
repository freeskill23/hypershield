import { supabase, supabaseUrl } from './supabase';
import { adminSupabase } from './adminSupabase';
import { useCollection } from './data';
import { GroupBuy } from './types';

// ============================================================
// Group buy (공동구매) data helpers
// ============================================================

export function useGroupBuys(enabled: boolean = true) {
  return useCollection<GroupBuy>('group_buys', { column: 'starts_at', ascending: false }, enabled);
}

export function useGroupBuySales(enabled: boolean = false) {
  return useCollection<any>('group_buy_orders', { column: 'created_at', ascending: false }, enabled);
}

export type GroupBuyStatus = 'upcoming' | 'active' | 'soldout' | 'ended';

export function computeGroupBuyStatus(gb: GroupBuy): GroupBuyStatus {
  if (gb.is_ended) return 'ended';
  const now = Date.now();
  if (gb.starts_at && now < new Date(gb.starts_at).getTime()) return 'upcoming';
  if (gb.ends_at && now >= new Date(gb.ends_at).getTime()) return 'ended';
  if (gb.total_quantity > 0 && gb.sold_count >= gb.total_quantity) return 'soldout';
  return 'active';
}

export const groupBuyStatusLabel: Record<GroupBuyStatus, string> = {
  upcoming: '예정',
  active: '진행중',
  soldout: '품절',
  ended: '종료',
};

// 공동구매 쓰기는 관리자 전용 인증 클라이언트로 수행 (관리자 세션이 일반 클라이언트에 없으면 RLS 위반)
function gbAdminClient() {
  return adminSupabase ?? supabase;
}

let createGroupBuyLastError: string | null = null;

export function getLastGroupBuyError(): string | null {
  return createGroupBuyLastError;
}

export async function createGroupBuy(input: Partial<GroupBuy>): Promise<GroupBuy | null> {
  const client = gbAdminClient();
  if (!client) return null;
  const { data, error } = await client.from('group_buys').insert(input).select().single();
  if (error) {
    console.error('create group buy error', error);
    createGroupBuyLastError = error.message;
    return null;
  }
  createGroupBuyLastError = null;
  return data as GroupBuy;
}

export async function updateGroupBuy(id: string, patch: Partial<GroupBuy>) {
  const client = gbAdminClient();
  if (!client) return;
  const { error } = await client.from('group_buys').update({ ...patch, updated_at: new Date().toISOString() }).eq('id', id);
  if (error) console.error('update group buy error', error);
}

export async function endGroupBuy(id: string) {
  await updateGroupBuy(id, { is_ended: true });
}

export async function fetchGroupBuyBySlug(slug: string): Promise<GroupBuy | null> {
  if (!supabase) return null;
  const { data, error } = await supabase.from('group_buys').select('*').eq('share_slug', slug).maybeSingle();
  if (error) return null;
  return data as GroupBuy | null;
}

// 구매 자격·금액 확정 (서버 검증)
export async function quoteGroupBuy(
  groupBuyId: string,
  quantity: number,
  opts?: { buyerPhone?: string | null; guestToken?: string | null },
): Promise<{ ok: boolean; quote?: { unit_price: number; shipping_fee: number; total_amount: number; remaining: number | null }; error?: string }> {
  if (!supabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { data, error } = await supabase.rpc('group_buy_quote', {
    p_group_buy_id: groupBuyId,
    p_quantity: quantity,
    p_buyer_phone: opts?.buyerPhone ?? null,
    p_guest_token: opts?.guestToken ?? null,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, quote: data as any };
}

// 주문에 공동구매 연결 + 서버 확정 금액 기록 (기간·재고·권한·금액 서버 재검증)
export async function attachGroupBuyOrder(
  orderId: string,
  paymentId: string,
  groupBuyId: string,
  guestToken?: string | null,
): Promise<{ ok: boolean; totalAmount?: number; error?: string }> {
  if (!supabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { data, error } = await supabase.rpc('group_buy_attach_order', {
    p_order_id: orderId,
    p_payment_id: paymentId,
    p_group_buy_id: groupBuyId,
    p_guest_token: guestToken ?? null,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true, totalAmount: data as number };
}

// 사업자 확인 요청 (엣지 함수 — 국세청 진위확인)
export async function verifyGroupBuyBusiness(input: {
  groupBuyId: string;
  businessNumber: string;
  companyName: string;
  representativeName?: string;
  openedAt?: string;
  licensePath: string;
  ocrStatus?: 'success' | 'failed' | 'manual_input';
}): Promise<{
  ok: boolean;
  verificationId?: string;
  ntsStatus?: 'verified' | 'failed' | 'manual';
  guestToken?: string | null;
  alreadyApproved?: boolean;
  ntsConfigured?: boolean;
  message?: string;
  error?: string;
}> {
  try {
    const { data: sessionData } = await supabase!.auth.getSession();
    const token = sessionData.session?.access_token;
    const res = await fetch(`${supabaseUrl}/functions/v1/group-buy-verify-biz`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(input),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body?.ok) return { ok: false, error: body?.error ?? '사업자 확인에 실패했습니다.' };
    return { ok: true, ...body };
  } catch (e: any) {
    console.error('verify biz error', e);
    return { ok: false, error: '사업자 확인 서버에 연결하지 못했습니다.' };
  }
}

// 사업자회원 전환 신청 (공동구매 팝업에서 '네' 선택 시)
export async function applyB2BFromGroupBuy(input: {
  companyName: string;
  businessNumber: string;
  representativeName?: string;
  licensePath?: string | null;
  marketingAgreed?: boolean;
}): Promise<{ ok: boolean; error?: string }> {
  if (!supabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return { ok: false, error: '로그인이 필요합니다.' };

  const { error: appError } = await supabase.from('b2b_applications').insert({
    user_id: userData.user.id,
    company_name: input.companyName,
    business_number: input.businessNumber,
    representative_name: input.representativeName ?? null,
    license_path: input.licensePath ?? null,
    status: 'pending',
  });
  if (appError) return { ok: false, error: '사업자회원 등록 신청에 실패했습니다.' };

  const { error: profileError } = await supabase
    .from('profiles')
    .update({ b2b_status: 'requested', b2b_company_name: input.companyName })
    .eq('id', userData.user.id);
  if (profileError) console.error('profile b2b_status update error', profileError);

  if (input.marketingAgreed) {
    await recordMarketingConsent(true, input.businessNumber);
  }
  return { ok: true };
}

// 마케팅 수신 동의 기록/철회
export async function recordMarketingConsent(agreed: boolean, businessNumber?: string | null) {
  if (!supabase) return;
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return;
  const now = new Date().toISOString();
  await supabase.from('b2b_marketing_consents').insert({
    user_id: userData.user.id,
    business_number: businessNumber ?? null,
    agreed,
    agreed_at: agreed ? now : null,
    revoked_at: agreed ? null : now,
  });
  if (agreed) {
    await supabase.from('profiles').update({ b2b_marketing_agreed_at: now }).eq('id', userData.user.id);
  }
}

export async function revokeMarketingConsent() {
  if (!supabase) return;
  const { data: userData, error: userError } = await supabase.auth.getUser();
  if (userError || !userData.user) return;
  const now = new Date().toISOString();
  await supabase.from('b2b_marketing_consents').update({ agreed: false, revoked_at: now })
    .eq('user_id', userData.user.id).eq('agreed', true);
  await supabase.from('profiles').update({ b2b_marketing_agreed_at: null }).eq('id', userData.user.id);
}
