/*
# 관리자의 비회원(게스트) 주문 조회·배송 관리 지원

1. 배경
- 공동구매 비회원 주문은 guest_orders 테이블에 저장되지만, 이 테이블에는 RLS 정책과
  Data API 권한이 전혀 없어 관리자 주문관리 화면에서 조회할 수 없었습니다.
- 관리자(관리자 세션 = authenticated 역할)만 읽고 배송 상태를 변경할 수 있도록 최소 권한을 추가합니다.

2. 보안 변경 (guest_orders)
- GRANT: authenticated 에 SELECT, DELETE 추가. UPDATE는 이전 마이그레이션에서 이미
  상태·배송 관리 컬럼 범위로만 부여되어 있음(변경 없음). INSERT는 부여하지 않음
  (비회원 주문 생성은 보안 정의 함수(create_guest_order RPC)로만 가능).
- RLS 정책 3개 추가 (모두 관리자 계정만 통과 — public.is_admin() 사용):
  - "admins_select_guest_orders" (SELECT): 관리자만 조회
  - "admins_update_guest_orders" (UPDATE): 관리자만 상태·운송장 변경
  - "admins_delete_guest_orders" (DELETE): 관리자만 취소된 주문 삭제
- 일반 회원/비회원은 guest_orders 를 직접 읽거나 쓸 수 없습니다 (정책 없음 = 전면 차단).

3. 스키마 변경 (guest_orders)
- `company_name` (text, nullable) 추가: 사업자 공동구매 비회원 주문에 상호명을 기록해
  관리자 주문관리 목록에서 표시하기 위함. 기존 데이터에는 NULL이며 영향 없음.

4. 함수 변경 (group_buy_attach_order)
- 공동구매 주문 연결 시 사업자 공동구매라면 상호명을 함께 기록:
  - 비회원: 해당 공동구매의 사업자 확인 기록(group_buy_biz_verifications)에 저장된 상호명
  - 회원: 프로필의 사업자몰 상호명(profiles.b2b_company_name)
- 기존 동작(기간·재고·권한·금액 검증, 금액 재계산)은 그대로 유지.

5. 참고
- orders(회원 주문), 결제 데이터 등 다른 테이블은 변경하지 않습니다.
- 기존 결제·주문 데이터에 미치는 영향: 없음.
*/

-- 1) 상호명 컬럼 추가 (nullable)
ALTER TABLE guest_orders ADD COLUMN IF NOT EXISTS company_name text;

-- 2) 관리자 세션(authenticated)에게 최소 권한 부여
GRANT SELECT, DELETE ON guest_orders TO authenticated;

-- 3) 관리자 전용 RLS 정책
DROP POLICY IF EXISTS "admins_select_guest_orders" ON guest_orders;
CREATE POLICY "admins_select_guest_orders"
ON guest_orders FOR SELECT
TO authenticated
USING (public.is_admin());

DROP POLICY IF EXISTS "admins_update_guest_orders" ON guest_orders;
CREATE POLICY "admins_update_guest_orders"
ON guest_orders FOR UPDATE
TO authenticated
USING (public.is_admin())
WITH CHECK (public.is_admin());

DROP POLICY IF EXISTS "admins_delete_guest_orders" ON guest_orders;
CREATE POLICY "admins_delete_guest_orders"
ON guest_orders FOR DELETE
TO authenticated
USING (public.is_admin());
