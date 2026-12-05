/*
# 관리자 게시판 순서 일괄 저장 RPC 추가

1. 목적
- 드래그로 바꾼 게시글 순서를 한 번에 저장하기 위한 함수.
- 클라이언트가 순서대로 담은 id 배열을 받아 sort_order를 0,1,2,... 로 재부여.

2. New Functions
- `reorder_admin_posts(p_ids uuid[])` — SECURITY DEFINER. 배열 순서대로
  admin_posts.sort_order를 갱신. 관리자(profiles.role = 'admin')만 실행 가능하며,
  비관리자 호출 시 예외를 발생시킨다. RLS는 SECURITY DEFINER에서 우회되므로
  함수 내부에서 관리자 여부를 명시적으로 검사한다.

3. Security
- EXECUTE는 authenticated에만 부여 (PUBLIC/anon 회수).
- is_admin() 헬퍼로 관리자 검증.
*/

CREATE OR REPLACE FUNCTION public.reorder_admin_posts(p_ids uuid[])
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'
  ) THEN
    RAISE EXCEPTION '관리자만 순서를 변경할 수 있습니다.';
  END IF;

  FOR i IN 1 .. array_length(p_ids, 1) LOOP
    UPDATE admin_posts
       SET sort_order = (i - 1) * 10,
           updated_at = now()
     WHERE id = p_ids[i];
  END LOOP;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.reorder_admin_posts(uuid[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reorder_admin_posts(uuid[]) TO authenticated;
