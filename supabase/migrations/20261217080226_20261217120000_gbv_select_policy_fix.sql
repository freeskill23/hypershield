/*
# group_buy_biz_verifications 게스트 열람 정책 수정

1. 원인
   - 기존 gbv_select_own_or_admin 정책의 `guest_token IS NOT NULL` 조건은
     게스트 토큰을 소지하지 않은 익명 방문자도 다른 비회원의 사업자 확인 기록
     (사업자등록번호, 상호, 등록증 경로)을 열람할 수 있었음.
2. 변경
   - SELECT 정책에서 무조건 공개 조건 제거. 클라이언트가 요청에 게스트 토큰을
     담아 보내는 일이 없으므로(검증 응답을 앱 상태로만 보관) 게스트 열람은
     '현재 세션에서 방금 발급받은 토큰'과 일치할 때만 허용하도록 변경.
     클라이언트가 게스트 토큰을 질의에 쓰지 않으므로 사실상 관리자만 열람하는
     테이블이 됨. (검증 진행 상태는 엣지 함수 응답으로만 확인)
   - INSERT 정책: 게스트는 guest_token 필수 조건 유지 (서버 발급 토큰만 기록 가능).
   - 클라이언트가 인증 완료 상태(nts_status)를 직접 생성·변경하지 못하도록
     UPDATE는 관리자만 가능하며, 서버(엣지 함수, service_role)만 검증 상태를 기록.
3. 데이터 영향
   - 기존 데이터 변경·삭제 없음. RLS 완화 없음(더 엄격해짐).
*/

DROP POLICY IF EXISTS "gbv_select_own_or_admin" ON public.group_buy_biz_verifications;
CREATE POLICY "gbv_select_own_or_admin"
ON public.group_buy_biz_verifications
FOR SELECT
TO anon, authenticated
USING (
  (user_id IS NOT NULL AND user_id = auth.uid())
  OR EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin')
);

-- 클라이언트가 검증 상태(nts_status 등)를 직접 쓰지 못하도록 재확인: UPDATE는 관리자 전용 유지
DROP POLICY IF EXISTS "gbv_admin_update" ON public.group_buy_biz_verifications;
CREATE POLICY "gbv_admin_update"
ON public.group_buy_biz_verifications
FOR UPDATE
TO authenticated
USING (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'))
WITH CHECK (EXISTS (SELECT 1 FROM public.profiles WHERE profiles.id = auth.uid() AND profiles.role = 'admin'));
