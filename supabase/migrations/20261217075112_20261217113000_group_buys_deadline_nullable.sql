/*
# group_buys 등록 실패 수정 — 구형 deadline NOT NULL 완화

1. 원인
   - 구형 group_buying_platform 마이그레이션의 `deadline timestamptz NOT NULL` 컬럼이
     남아 있어, 신규 공동구매 등록(등록 화면이 deadline을 채우지 않음)에서
     NOT NULL 위반(23502)이 발생.
2. 변경 (데이터 삭제·변경 없음)
   - deadline을 NULL 허용으로 변경. 신규 로직(starts_at/ends_at)과 무관한
     구형 호환 컬럼이며, 기존 행의 deadline 값은 그대로 유지됨.
   - deadline이 비어 있는 기존 행이 없으므로 데이터 영향 없음.
   - 앞으로 deadline은 자동으로 ends_at과 동일하게 기록(표시용 동기화).
3. 보안
   - RLS 정책 변경 없음. 권한 변경 없음.
*/

ALTER TABLE public.group_buys ALTER COLUMN deadline DROP NOT NULL;

-- 기존/신규 행의 deadline을 ends_at과 동기화 (구형 UI 호환용)
DROP FUNCTION IF EXISTS public.group_buys_sync_deadline;
CREATE FUNCTION public.group_buys_sync_deadline()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  NEW.deadline := COALESCE(NEW.ends_at, NEW.deadline, now() + interval '30 days');
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS group_buys_sync_deadline_trg ON public.group_buys;
CREATE TRIGGER group_buys_sync_deadline_trg
BEFORE INSERT OR UPDATE ON public.group_buys
FOR EACH ROW EXECUTE FUNCTION public.group_buys_sync_deadline();
