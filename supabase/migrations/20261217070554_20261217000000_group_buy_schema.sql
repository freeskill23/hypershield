/*
# 공동구매 기능 스키마 (group_buys 개편 + 주문 연동 + 사업자 확인 + 마케팅 동의)

1. 배경
- 멤버몰/사업자몰에 공동구매를 추가한다. 기존 orders/guest_orders 결제 흐름을 재사용하며
  기존 테이블은 컬럼 추가만 한다 (데이터 삭제·변경 없음).
2. 테이블 변경
- 기존 `group_buys` (0행, 구형 구조) 재사용: 캠페인 컬럼 다수 추가, 기존 컬럼 유지.
  신규: buy_type(일반/사업자), detail_html, product_id 연결, total_quantity, per_person_limit,
  sold_count, starts_at, ends_at, shipping_fee, is_visible, is_ended, share_slug(공유 URL용).
- `orders` / `guest_orders`에 `group_buy_id uuid NULL` 추가.
- `profiles`에 `b2b_marketing_agreed_at timestamptz NULL` 추가.
3. 새 테이블
- `group_buy_orders`: 공동구매 판매 실적 (포트원 결제ID unique — 중복 반영 방지).
- `group_buy_biz_verifications`: 사업자 확인 요청 (OCR 결과, 등록증 비공개 저장 경로,
  국세청 확인 상태, 관리자 수동 승인).
- `b2b_marketing_consents`: 사업자 마케팅 수신 동의 기록 (동의/철회 시각).
4. 보안
- RLS는 다음 마이그레이션에서 정책과 함께 적용. 여기서는 권한(grant)만 선행 부여.
- 사업자등록증 원본은 기존 비공개 버킷 `b2b-documents` 재사용.
*/

-- ============================================================
-- 1. group_buys 컬럼 확장 (기존 0행 테이블)
-- ============================================================
ALTER TABLE public.group_buys
  ADD COLUMN IF NOT EXISTS buy_type text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS detail_html text,
  ADD COLUMN IF NOT EXISTS product_id uuid REFERENCES public.products(id) ON DELETE SET NULL,
  ADD COLUMN IF NOT EXISTS product_name text,
  ADD COLUMN IF NOT EXISTS total_quantity integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS per_person_limit integer,
  ADD COLUMN IF NOT EXISTS sold_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS starts_at timestamptz,
  ADD COLUMN IF NOT EXISTS ends_at timestamptz,
  ADD COLUMN IF NOT EXISTS shipping_fee integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS is_visible boolean NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS is_ended boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS share_slug text NOT NULL DEFAULT encode(gen_random_bytes(11), 'hex'),
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE public.group_buys DROP CONSTRAINT IF EXISTS group_buys_type_check;
ALTER TABLE public.group_buys ADD CONSTRAINT group_buys_type_check CHECK (buy_type IN ('member','b2b'));
ALTER TABLE public.group_buys DROP CONSTRAINT IF EXISTS group_buys_price_check;
ALTER TABLE public.group_buys ADD CONSTRAINT group_buys_price_check CHECK (group_price > 0);
ALTER TABLE public.group_buys DROP CONSTRAINT IF EXISTS group_buys_qty_check;
ALTER TABLE public.group_buys ADD CONSTRAINT group_buys_qty_check CHECK (total_quantity >= 0 AND sold_count >= 0);
ALTER TABLE public.group_buys DROP CONSTRAINT IF EXISTS group_buys_time_check;
ALTER TABLE public.group_buys ADD CONSTRAINT group_buys_time_check CHECK (ends_at IS NULL OR starts_at IS NULL OR ends_at > starts_at);

-- 기존 deadline NULL 허용 여부와 무관하게 신규 로직은 starts_at/ends_at 사용
ALTER TABLE public.group_buys ALTER COLUMN starts_at SET DEFAULT now();

CREATE UNIQUE INDEX IF NOT EXISTS group_buys_share_slug_key ON public.group_buys (share_slug);
CREATE INDEX IF NOT EXISTS group_buys_visible_idx ON public.group_buys (is_visible, starts_at DESC);

-- ============================================================
-- 2. orders / guest_orders 연결 컬럼
-- ============================================================
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS group_buy_id uuid REFERENCES public.group_buys(id) ON DELETE SET NULL;
ALTER TABLE public.guest_orders ADD COLUMN IF NOT EXISTS group_buy_id uuid REFERENCES public.group_buys(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS orders_group_buy_idx ON public.orders (group_buy_id);
CREATE INDEX IF NOT EXISTS guest_orders_group_buy_idx ON public.guest_orders (group_buy_id);

-- ============================================================
-- 3. group_buy_orders (판매 실적)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.group_buy_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_buy_id uuid NOT NULL REFERENCES public.group_buys(id) ON DELETE CASCADE,
  order_id uuid REFERENCES public.orders(id) ON DELETE SET NULL,
  guest_order_id uuid REFERENCES public.guest_orders(id) ON DELETE SET NULL,
  buyer_type text NOT NULL DEFAULT 'member' CHECK (buyer_type IN ('member','guest','b2b_member','b2b_guest')),
  buyer_phone text,
  buyer_name text,
  quantity integer NOT NULL DEFAULT 1 CHECK (quantity >= 1),
  unit_price integer NOT NULL CHECK (unit_price > 0),
  total_amount integer NOT NULL CHECK (total_amount > 0),
  portone_payment_id text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','cancelled')),
  paid_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT group_buy_orders_order_single CHECK (order_id IS NOT NULL OR guest_order_id IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS group_buy_orders_gb_idx ON public.group_buy_orders (group_buy_id, status);
CREATE UNIQUE INDEX IF NOT EXISTS group_buy_orders_payment_uniq ON public.group_buy_orders (portone_payment_id)
  WHERE portone_payment_id IS NOT NULL;

-- ============================================================
-- 4. 사업자 확인 (OCR + 국세청 + 관리자 수동)
-- ============================================================
CREATE TABLE IF NOT EXISTS public.group_buy_biz_verifications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  group_buy_id uuid REFERENCES public.group_buys(id) ON DELETE CASCADE,
  user_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  guest_token text,
  business_number text,
  company_name text,
  representative_name text,
  opened_at text,
  license_path text,
  ocr_status text NOT NULL DEFAULT 'pending' CHECK (ocr_status IN ('pending','success','failed','manual_input')),
  ocr_raw text,
  nts_status text NOT NULL DEFAULT 'pending' CHECK (nts_status IN ('pending','verified','failed','manual')),
  nts_checked_at timestamptz,
  nts_message text,
  admin_note text,
  reviewed_by uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  reviewed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS gbv_guest_token_idx ON public.group_buy_biz_verifications (guest_token) WHERE guest_token IS NOT NULL;
CREATE INDEX IF NOT EXISTS gbv_user_idx ON public.group_buy_biz_verifications (user_id) WHERE user_id IS NOT NULL;

-- ============================================================
-- 5. 마케팅 수신 동의
-- ============================================================
CREATE TABLE IF NOT EXISTS public.b2b_marketing_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES public.profiles(id) ON DELETE CASCADE,
  business_number text,
  agreed boolean NOT NULL DEFAULT false,
  agreed_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS bmc_user_idx ON public.b2b_marketing_consents (user_id);

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS b2b_marketing_agreed_at timestamptz;

-- ============================================================
-- 6. 권한 부여
-- ============================================================
GRANT SELECT, INSERT, UPDATE ON public.group_buys TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.group_buy_orders TO anon, authenticated;
GRANT SELECT, INSERT ON public.group_buy_biz_verifications TO anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.b2b_marketing_consents TO anon, authenticated;
GRANT ALL ON public.group_buys TO service_role;
GRANT ALL ON public.group_buy_orders TO service_role;
GRANT ALL ON public.group_buy_biz_verifications TO service_role;
GRANT ALL ON public.b2b_marketing_consents TO service_role;
GRANT ALL ON public.orders TO service_role;
GRANT ALL ON public.guest_orders TO service_role;
