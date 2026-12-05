/*
# 관리자 게시판 게시글 정렬 순서 추가

1. 목적
- 관리자 게시판 목록에서 드래그로 게시글 노출 순서를 바꿀 수 있도록 정렬 순서 칼럼 추가.

2. Modified Tables
- `admin_posts`
  - `sort_order` (integer, NOT NULL, DEFAULT 0) — 값이 작을수록 위에 표시.

3. Security
- RLS/정책 변경 없음. 기존 관리자 전용 UPDATE 정책으로 sort_order 수정도 관리자만 가능.
- authenticated에 이미 UPDATE(전 칼럼) GRANT가 있어 별도 GRANT 불필요.
*/

ALTER TABLE admin_posts ADD COLUMN IF NOT EXISTS sort_order integer NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS idx_admin_posts_sort ON admin_posts(sort_order ASC, created_at DESC);
