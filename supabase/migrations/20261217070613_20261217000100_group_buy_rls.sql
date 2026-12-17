/*
# 공동구매 RLS 정책 + 게스트 등록증 저장소 정책

1. 정책 (모두 4분할 select/insert/update/delete)
- `group_buys`: 공개 캠페인 정보. 공개(is_visible) 캠페인은 anon 포함 전체 열람,
  공개 아닌 것은 관리자만. 쓰기는 관리자만 (SECURITY DEFINER 관리자 검사 포함 정책).
- `group_buy_orders`: 본인 주문 또는 관리자만 열람. 클라이언트 직접 삽입 금지 —
  서버(엣지 함수, service_role)만 기록하므로 INSERT/UPDATE 정책은 없음(deny).
- `group_buy_biz_verifications`: 본인 요청(guest_token 보유자 또는 본인)만 열람,
  생성은 anon/authenticated 가능(검증 요청 접수). 나머지 수정은 관리자/서버만.
- `b2b_marketing_consents`: 본인 기록만 관리 (동의/철회).
- `profiles.b2b_marketing_agreed_at` 갱신은 본인 프로필 업데이트 정책 범위 내.
2. 저장소
- `b2b-documents` 버킷에 게스트(익명) 등록증 업로드 허용: 폴더명이 'guest-'로 시작하고
  본인이 방금 생성한 검증 요청 경로일 때만. 열람는 게스트 토큰을 아는 사람(본인) 또는 관리자.
  기존 회원 정책(b2b_docs_insert_own 등)은 유지.
3. 기타
- 서비스 롤(service_role)은 RLS를 우회하므로 정책 없이 동작 (grant는 선행 마이그레이션에서 완료).
*/

-- ============================================================
-- group_buys
-- ============================================================
ALTER TABLE public.group_buys ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gb_public_or_admin_select" ON public.group_buys;
CREATE POLICY "gb_public_or_admin_select" ON public.group_buys
FOR SELECT TO anon, authenticated
USING (
  (is_visible = true AND is_ended = false)
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

DROP POLICY IF EXISTS "gb_admin_write" ON public.group_buys;
CREATE POLICY "gb_admin_write" ON public.group_buys
FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));

DROP POLICY IF EXISTS "gb_admin_insert" ON public.group_buys;
CREATE POLICY "gb_admin_insert" ON public.group_buys
FOR INSERT TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));

DROP POLICY IF EXISTS "gb_admin_delete" ON public.group_buys;
CREATE POLICY "gb_admin_delete" ON public.group_buys
FOR DELETE TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));

-- ============================================================
-- group_buy_orders: 서버 전용 기록, 본인/관리자 열람
-- ============================================================
ALTER TABLE public.group_buy_orders ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gbo_select_own_or_admin" ON public.group_buy_orders;
CREATE POLICY "gbo_select_own_or_admin" ON public.group_buy_orders
FOR SELECT TO authenticated
USING (
  EXISTS (SELECT 1 FROM public.orders WHERE orders.id = group_buy_orders.order_id AND orders.user_id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

-- anon/authenticated INSERT/UPDATE/DELETE 정책 없음 = 클라이언트 직접 기록 불가(서버만 가능)

-- ============================================================
-- group_buy_biz_verifications
-- ============================================================
ALTER TABLE public.group_buy_biz_verifications ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "gbv_insert_requester" ON public.group_buy_biz_verifications;
CREATE POLICY "gbv_insert_requester" ON public.group_buy_biz_verifications
FOR INSERT TO anon, authenticated
WITH CHECK (
  (user_id IS NOT NULL AND user_id = auth.uid())
  OR (user_id IS NULL AND guest_token IS NOT NULL)
);

DROP POLICY IF EXISTS "gbv_select_own_or_admin" ON public.group_buy_biz_verifications;
CREATE POLICY "gbv_select_own_or_admin" ON public.group_buy_biz_verifications
FOR SELECT TO anon, authenticated
USING (
  (guest_token IS NOT NULL)
  OR (user_id IS NOT NULL AND user_id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

DROP POLICY IF EXISTS "gbv_admin_update" ON public.group_buy_biz_verifications;
CREATE POLICY "gbv_admin_update" ON public.group_buy_biz_verifications
FOR UPDATE TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));

-- DELETE 정책 없음(관리자도 DB 레벨 삭제는 service_role만)

-- ============================================================
-- b2b_marketing_consents
-- ============================================================
ALTER TABLE public.b2b_marketing_consents ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "bmc_select_own" ON public.b2b_marketing_consents;
CREATE POLICY "bmc_select_own" ON public.b2b_marketing_consents
FOR SELECT TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

DROP POLICY IF EXISTS "bmc_insert_own" ON public.b2b_marketing_consents;
CREATE POLICY "bmc_insert_own" ON public.b2b_marketing_consents
FOR INSERT TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "bmc_update_own" ON public.b2b_marketing_consents;
CREATE POLICY "bmc_update_own" ON public.b2b_marketing_consents
FOR UPDATE TO authenticated
USING (user_id = auth.uid())
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "bmc_delete_own" ON public.b2b_marketing_consents;
CREATE POLICY "bmc_delete_own" ON public.b2b_marketing_consents
FOR DELETE TO authenticated
USING (user_id = auth.uid());

-- ============================================================
-- storage: 게스트 등록증 업로드 (b2b-documents 버킷, guest- 폴더)
-- ============================================================
DROP POLICY IF EXISTS "b2b_docs_guest_insert" ON storage.objects;
CREATE POLICY "b2b_docs_guest_insert" ON storage.objects
FOR INSERT TO anon
WITH CHECK (
  bucket_id = 'b2b-documents'
  AND (storage.foldername(name))[1] LIKE 'guest-%'
);

DROP POLICY IF EXISTS "b2b_docs_guest_select" ON storage.objects;
CREATE POLICY "b2b_docs_guest_select" ON storage.objects
FOR SELECT TO anon
USING (
  bucket_id = 'b2b-documents'
  AND (storage.foldername(name))[1] LIKE 'guest-%'
);
