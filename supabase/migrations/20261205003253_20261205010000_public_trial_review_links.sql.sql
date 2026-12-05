/*
# 공개 체험단 후기 링크 조회 함수

1. 목적
- 상품 상세페이지에서 "체험단 후기" 링크 목록을 보여주기 위함.
- 체험단 신청 내역(trial_applications)은 회원 개인정보(주소, 연락처 등)를 포함하고
  RLS로 본인/관리자만 볼 수 있으므로, 상품 페이지 방문자(비회원 포함)가
  후기 링크만 안전하게 읽을 수 있는 읽기 전용 창구가 필요하다.

2. New Functions
- `public_trial_reviews(p_product_id uuid)` — SECURITY DEFINER 함수로, 해당 상품의
  체험 완료(status = 'completed')이면서 후기 링크(review_url)가 있는 신청 건에 한해
  개인정보를 제외한 3개 컬럼만 반환:
  - `review_platform` (text, 후기 작성 플랫폼)
  - `review_url` (text, 후기 링크)
  - `completed_at` (timestamptz, 체험 완료일)
  완료일 최신순 정렬.

3. Security
- SECURITY DEFINER, STABLE, search_path 고정.
- 기본 PUBLIC 실행 권한 회수 후 anon(비회원 방문자)과 authenticated에만 EXECUTE 부여.
- 주소·연락처·성함 등 개인정보 컬럼은 반환하지 않으므로 노출 범위는 후기 링크뿐.
*/

CREATE OR REPLACE FUNCTION public.public_trial_reviews(p_product_id uuid)
RETURNS TABLE (
  review_platform text,
  review_url text,
  completed_at timestamptz
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT t.review_platform, t.review_url, t.completed_at
  FROM trial_applications t
  WHERE t.product_id = p_product_id
    AND t.status = 'completed'
    AND t.review_url IS NOT NULL
  ORDER BY t.completed_at DESC NULLS LAST;
$$;

REVOKE EXECUTE ON FUNCTION public.public_trial_reviews(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.public_trial_reviews(uuid) TO anon, authenticated;
