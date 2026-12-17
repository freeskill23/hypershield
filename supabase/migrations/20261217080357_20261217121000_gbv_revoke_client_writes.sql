/*
# group_buy_biz_verifications 클라이언트 직접 쓰기 차단

1. 원인
   - 기존 INSERT 정책(gbv_insert_requester)은 게스트 토큰만 있으면 누구든
     레코드를 생성할 수 있었고, anon/authenticated에 테이블 전체 INSERT
     grant가 있어 클라이언트가 nts_status='verified' 행을 직접 넣어
     인증 완료 상태를 위조할 수 있는 경로가 있었음.
   - 실제 서비스에서는 오직 group-buy-verify-biz 엣지 함수(service_role,
     RLS 우회)만 이 테이블에 기록하므로 클라이언트 INSERT grant는 불필요.
2. 변경
   - anon, authenticated의 INSERT/UPDATE/DELETE grant 회수(REVOKE).
     SELECT는 회원 본인 기록 조회용으로 유지.
   - grant 회수로 RLS 정책 이전에 권한 검사가 차단하므로
     검증 상태 위조 경로가 서버(service_role) 전용이 됨.
3. 데이터 영향
   - 데이터 변경·삭제 없음. 엣지 함수 동작 영향 없음(service_role은 grant와 무관하게
     소유자 권한으로 동작하나, 안전을 위해 service_role grant는 유지).
*/

REVOKE INSERT, UPDATE, DELETE ON public.group_buy_biz_verifications FROM anon, authenticated;

GRANT SELECT ON public.group_buy_biz_verifications TO anon, authenticated;
GRANT ALL ON public.group_buy_biz_verifications TO service_role;
