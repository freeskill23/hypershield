/*
# 업체 영업관리 (outreach companies)

1. Summary
   관리자가 사업자 대상 공동구매 홍보를 위해 CSV 업로드 또는 개별 등록한
   업체(리드) 목록을 관리하는 테이블. 회원/비회원 고객 데이터가 아니라
   관리자 전용 영업 대상 데이터이며, 스토어프론트·결제·공동구매 기능에는
   영향을 주지 않는다.

2. New Tables
   - `outreach_companies`
     - `id` (uuid, PK)
     - `company_name` (text, not null) — 업체명
     - `region` (text, not null) — 지역
     - `industry` (text, not null) — 업종
     - `instagram_username` (text, not null, unique) — 인스타그램 아이디
       (중복 등록 방지 기준, 소문자 정규화, 인덱스 있음)
     - `instagram_url` (text, null) — 인스타그램 URL
     - `contact_status` (text, not null, default '미연락') — 연락 상태
       (미연락/연락 완료/답변 수신/구매 완료/연락 제외)
     - `memo` (text, null) — 메모
     - `created_at` / `updated_at` (timestamptz)

3. Security
   - RLS 활성화.
   - 모든 정책 TO authenticated, 프로필 role='admin'인 사용자만 전체 CRUD.
     (관리자만 조회·수정 가능, 일반 회원/비회원은 접근 불가)
   - GRANT: authenticated에만 SELECT/INSERT/UPDATE/DELETE.
     service_role에는 SELECT/INSERT/UPDATE/DELETE 부여.

4. Notes
   - CSV 재업로드 시 중복(같은 instagram_username)은 무시되고
     기존 업체의 연락 상태와 메모는 유지됨 (애플리케이션에서
     upsert(on_conflict=instagram_username, ignore_duplicates)로 처리).
     상태 변경 이력은 별도로 저장하지 않는다(최소 구현).
*/

CREATE TABLE IF NOT EXISTS outreach_companies (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  company_name text NOT NULL,
  region text NOT NULL DEFAULT '',
  industry text NOT NULL DEFAULT '',
  instagram_username text NOT NULL,
  instagram_url text,
  contact_status text NOT NULL DEFAULT '미연락',
  memo text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS outreach_companies_instagram_username_key
  ON outreach_companies (instagram_username);
CREATE INDEX IF NOT EXISTS outreach_companies_status_idx
  ON outreach_companies (contact_status);

ALTER TABLE outreach_companies ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON outreach_companies TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON outreach_companies TO service_role;

DROP POLICY IF EXISTS "admin_select_outreach_companies" ON outreach_companies;
CREATE POLICY "admin_select_outreach_companies"
ON outreach_companies FOR SELECT
TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS "admin_insert_outreach_companies" ON outreach_companies;
CREATE POLICY "admin_insert_outreach_companies"
ON outreach_companies FOR INSERT
TO authenticated
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS "admin_update_outreach_companies" ON outreach_companies;
CREATE POLICY "admin_update_outreach_companies"
ON outreach_companies FOR UPDATE
TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));

DROP POLICY IF EXISTS "admin_delete_outreach_companies" ON outreach_companies;
CREATE POLICY "admin_delete_outreach_companies"
ON outreach_companies FOR DELETE
TO authenticated
USING (EXISTS (SELECT 1 FROM profiles p WHERE p.id = auth.uid() AND p.role = 'admin'));
