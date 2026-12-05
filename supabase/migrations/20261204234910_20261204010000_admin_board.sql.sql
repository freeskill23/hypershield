/*
# Create admin board (관리자 전용 게시판)

1. New Tables
- `admin_posts`
  - `id` (uuid, primary key, default gen_random_uuid())
  - `title` (text, not null) — 게시글 제목
  - `content` (text, not null) — 게시글 본문 (HTML)
  - `created_by` (uuid, not null) — 작성한 관리자 프로필 id
  - `author_name` (text, not null) — 표시용 작성자 이름
  - `created_at` (timestamptz, default now())
  - `updated_at` (timestamptz, default now())
- `admin_post_attachments`
  - `id` (uuid, primary key, default gen_random_uuid())
  - `post_id` (uuid, not null, references admin_posts(id) ON DELETE CASCADE)
  - `file_name` (text, not null) — 표시용 원본 파일명
  - `storage_path` (text, not null) — 스토리지 버킷 내부 경로
  - `file_size` (integer, not null, default 0) — 바이트
  - `created_at` (timestamptz, default now())

2. Security
- Enable RLS on both tables.
- 관리자 전용: 모든 정책은 프로필의 role = 'admin'인 인증 사용자에게만 허용.
  (is_admin() 헬퍼 함수는 auth.uid()로 profiles.role을 확인)
- 모든 CRUD 정책은 authenticated + admin 조건으로 일관되게 적용.
- service_role(엣지 함수)은 RLS를 우회하므로 별도 정책 불필요.

3. Grants
- SELECT/INSERT/UPDATE/DELETE는 authenticated에만 부여 (RLS가 admin만 통과시킴).

4. Storage
- `admin-attachments` 버킷 (관리자 전용 첨부파일) — 정책은 별도 아래 SQL에서 처리.
*/

-- admin role check helper (stable, searchable)
CREATE OR REPLACE FUNCTION public.is_admin()
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  );
$$;

CREATE TABLE IF NOT EXISTS public.admin_posts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  title text NOT NULL,
  content text NOT NULL DEFAULT '',
  created_by uuid NOT NULL DEFAULT auth.uid(),
  author_name text NOT NULL DEFAULT '관리자',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.admin_post_attachments (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  post_id uuid NOT NULL REFERENCES public.admin_posts(id) ON DELETE CASCADE,
  file_name text NOT NULL,
  storage_path text NOT NULL,
  file_size integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_admin_posts_created_at ON public.admin_posts (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_admin_post_attachments_post_id ON public.admin_post_attachments (post_id);

ALTER TABLE public.admin_posts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_post_attachments ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_posts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.admin_post_attachments TO authenticated;

DROP POLICY IF EXISTS "admin posts select" ON public.admin_posts;
CREATE POLICY "admin posts select" ON public.admin_posts FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "admin posts insert" ON public.admin_posts;
CREATE POLICY "admin posts insert" ON public.admin_posts FOR INSERT TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin posts update" ON public.admin_posts;
CREATE POLICY "admin posts update" ON public.admin_posts FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin posts delete" ON public.admin_posts;
CREATE POLICY "admin posts delete" ON public.admin_posts FOR DELETE TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "admin attachments select" ON public.admin_post_attachments;
CREATE POLICY "admin attachments select" ON public.admin_post_attachments FOR SELECT TO authenticated USING (public.is_admin());

DROP POLICY IF EXISTS "admin attachments insert" ON public.admin_post_attachments;
CREATE POLICY "admin attachments insert" ON public.admin_post_attachments FOR INSERT TO authenticated WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin attachments update" ON public.admin_post_attachments;
CREATE POLICY "admin attachments update" ON public.admin_post_attachments FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admin attachments delete" ON public.admin_post_attachments;
CREATE POLICY "admin attachments delete" ON public.admin_post_attachments FOR DELETE TO authenticated USING (public.is_admin());

REVOKE EXECUTE ON FUNCTION public.is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_admin() TO authenticated;
