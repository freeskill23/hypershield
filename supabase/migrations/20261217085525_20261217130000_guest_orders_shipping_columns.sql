/*
# guest_orders 배송 관리 컬럼 추가 (관리자 배송 처리용)

1. 개요
- 관리자 주문관리에서 비회원(게스트) 주문도 회원 주문과 동일하게 배송 상태 변경
  및 운송장 관리를 할 수 있도록 guest_orders 테이블에 배송 관련 컬럼 4개를 추가합니다.
- 기존 guest_orders 행과 데이터는 전혀 변경·삭제되지 않으며, 새 컬럼은 모두 NULL 허용이라
  기존 주문에 영향이 없습니다.

2. 변경 테이블
- `guest_orders` — 다음 nullable 컬럼 추가:
  - `carrier` (text): 택배사명 (예: CJ대한통운)
  - `tracking_number` (text): 운송장 번호
  - `shipped_at` (timestamptz): 배송 시작 시각
  - `delivered_at` (timestamptz): 배송 완료 시각

3. 보안(권한) 변경
- guest_orders는 RLS가 이미 활성화되어 있고 기존 정책이 유지됩니다.
- 관리자 화면(관리자 인증 세션, authenticated 역할)에서 배송 상태·운송장 변경이 필요하므로
  authenticated에 UPDATE 권한을 부여합니다. anon은 어떤 권한도 부여하지 않습니다.
- 컬럼 범위 UPDATE grant(배송 관리 필드 + 상태 필드만)를 적용해 클라이언트가
  금액·상품정보 등 다른 컬럼을 수정하지 못하도록 제한합니다.

4. 참고
- 일반 orders, subscription_payments 등 다른 테이블은 전혀 변경하지 않습니다.
- 기존 결제·주문 데이터에 미치는 영향: 없음 (추가 전부 nullable 컬럼).
*/
-- 1) 배송 관리 컬럼 추가 (모두 nullable, 기존 데이터 영향 없음)
ALTER TABLE guest_orders
  ADD COLUMN IF NOT EXISTS carrier text,
  ADD COLUMN IF NOT EXISTS tracking_number text,
  ADD COLUMN IF NOT EXISTS shipped_at timestamptz,
  ADD COLUMN IF NOT EXISTS delivered_at timestamptz;

-- 2) 관리자(관리자 세션 = authenticated)가 배송 상태·운송장을 변경할 수 있도록 컬럼 범위 UPDATE 허용
REVOKE UPDATE ON guest_orders FROM authenticated;
GRANT UPDATE (
  status, carrier, tracking_number, shipped_at, delivered_at, cancelled_at
) ON guest_orders TO authenticated;
