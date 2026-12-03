/*
# B2B 사업자몰 추가 (상품 채널 분리 + 사업자 입점 신청)

1. Modified Tables
- `products`
  - `b2b_price` (integer, nullable): B2B 사업자몰 판매가. NULL이면 B2B몰에서 가격 미설정.
  - `is_b2b_active` (boolean, default false): B2B몰 판매 여부.
  - 기존 멤버쉽몰 가격(original_price/club_price)은 그대로 유지.
- `profiles`
  - `b2b_status` (text, default 'none', check none/requested/approved/rejected): B2B 입점 승인 상태.
  - `b2b_company_name` (text, nullable): 신청 시 입력한 상호명.
  - `b2b_approved_at` (timestamptz, nullable): 승인 시각.

2. New Tables
- `b2b_applications`
  - 사업자등록증 첨부 기반 B2B 사업자몰 입점 신청.
  - `id` uuid PK, `user_id` uuid NOT NULL DEFAULT auth.uid() → auth.users(id) ON DELETE CASCADE,
    `company_name` text NOT NULL, `business_number` text, `representative_name` text,
    `license_path` text NOT NULL (storage 경로), `status` text NOT NULL DEFAULT 'pending' (pending/approved/rejected),
    `reject_reason` text, `reviewed_at` timestamptz, `created_at` timestamptz DEFAULT now().

3. Security
- `b2b_applications` RLS 활성화.
  - SELECT: 본인 행 또는 관리자(role='admin').
  - INSERT: 본인(user_id = auth.uid()).
  - UPDATE: 관리자만 (승인/거절 처리).
  - GRANT SELECT, INSERT, UPDATE TO authenticated.
- Storage: 비공개 버킷 `b2b-documents` 생성.
  - authenticated 사용자는 자기 폴더(b2b-documents/<user_id>/...)에만 업로드.
  - 읽기: 본인 폴더 또는 관리자.
  - 사업자등록증은 민감 문서이므로 public 버킷을 쓰지 않고, 관리자 화면에서 signed URL로 조회.

4. Data
- 현재 판매 중인 모든 상품을 B2B몰에 복사: is_b2b_active = true, b2b_price = club_price.
  (B2B 판매가는 관리자 화면에서 개별 조정 가능)
*/

ALTER TABLE public.products ADD COLUMN IF NOT EXISTS b2b_price integer CHECK (b2b_price > 0);
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS is_b2b_active boolean NOT NULL DEFAULT false;

ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS b2b_status text NOT NULL DEFAULT 'none'
  CHECK (b2b_status IN ('none','requested','approved','rejected'));
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS b2b_company_name text;
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS b2b_approved_at timestamptz;

CREATE TABLE IF NOT EXISTS public.b2b_applications (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL DEFAULT auth.uid() REFERENCES auth.users(id) ON DELETE CASCADE,
  company_name text NOT NULL,
  business_number text,
  representative_name text,
  license_path text NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  reject_reason text,
  reviewed_at timestamptz,
  created_at timestamptz DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_b2b_applications_user ON public.b2b_applications(user_id);
CREATE INDEX IF NOT EXISTS idx_b2b_applications_status ON public.b2b_applications(status);

ALTER TABLE public.b2b_applications ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.b2b_applications TO authenticated;

DROP POLICY IF EXISTS "b2b_applications_select_own_or_admin" ON public.b2b_applications;
CREATE POLICY "b2b_applications_select_own_or_admin"
ON public.b2b_applications FOR SELECT
TO authenticated
USING (
  user_id = auth.uid()
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

DROP POLICY IF EXISTS "b2b_applications_insert_own" ON public.b2b_applications;
CREATE POLICY "b2b_applications_insert_own"
ON public.b2b_applications FOR INSERT
TO authenticated
WITH CHECK (user_id = auth.uid());

DROP POLICY IF EXISTS "b2b_applications_update_admin" ON public.b2b_applications;
CREATE POLICY "b2b_applications_update_admin"
ON public.b2b_applications FOR UPDATE
TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));

-- 비공개 사업자등록증 버킷
INSERT INTO storage.buckets (id, name, public)
VALUES ('b2b-documents', 'b2b-documents', false)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "b2b_docs_insert_own" ON storage.objects;
CREATE POLICY "b2b_docs_insert_own"
ON storage.objects FOR INSERT
TO authenticated
WITH CHECK (
  bucket_id = 'b2b-documents'
  AND (storage.foldername(name))[1] = auth.uid()::text
);

DROP POLICY IF EXISTS "b2b_docs_select_own_or_admin" ON storage.objects;
CREATE POLICY "b2b_docs_select_own_or_admin"
ON storage.objects FOR SELECT
TO authenticated
USING (
  bucket_id = 'b2b-documents'
  AND (
    (storage.foldername(name))[1] = auth.uid()::text
    OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
  )
);

-- 현재 판매 중인 상품을 B2B몰에 복사 (B2B 가격 = 멤버쉽 회원가, 이후 관리자가 개별 조정)
UPDATE public.products SET is_b2b_active = true, b2b_price = club_price WHERE is_active = true;
