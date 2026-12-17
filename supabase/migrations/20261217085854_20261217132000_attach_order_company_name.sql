/*
# group_buy_attach_order: 사업자 상호명 기록 추가

1. 개요
- 공동구매 주문 연결 시 사업자 공동구매(buy_type='b2b')라면 구매자 상호명을 주문에 기록합니다.
- 이전 마이그레이션에서 추가한 guest_orders.company_name 컬럼에 저장하며,
  회원 사업자 주문은 orders에 상호명 컬럼이 없어 profiles.b2b_company_name 을
  관리자 화면에서 조인해 표시하므로 여기서는 비회원 주문만 기록합니다.

2. 변경 내용
- group_buy_attach_order 함수의 비회원 guest_orders UPDATE 절에 company_name 설정 추가:
  해당 공동구매 + 게스트 토큰(또는 회원 user_id)에 일치하는
  group_buy_biz_verifications 의 company_name (가장 최근 기록).
- 그 외 검증 로직(기간·재고·권한·금액 재계산)은 기존과 동일하게 유지.

3. 참고
- 기존 데이터 변경 없음. 새 주문부터 상호명이 기록됩니다.
*/

CREATE OR REPLACE FUNCTION public.group_buy_attach_order(p_order_id uuid, p_payment_id text, p_group_buy_id uuid, p_guest_token text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
v_gb record;
v_user_id uuid := auth.uid();
v_order record;
v_is_guest boolean;
v_qty integer := 0;
v_total integer;
v_is_b2b_ok boolean := false;
v_company_name text := null;
BEGIN
SELECT * INTO v_gb FROM group_buys WHERE id = p_group_buy_id;
IF NOT FOUND THEN
RAISE EXCEPTION '공동구매를 찾을 수 없습니다.';
END IF;
IF v_gb.is_ended OR NOT v_gb.is_visible THEN
RAISE EXCEPTION '종료되었거나 공개되지 않은 공동구매입니다.';
END IF;
IF v_gb.starts_at IS NOT NULL AND now() < v_gb.starts_at THEN
RAISE EXCEPTION '공동구매 시작 전입니다.';
END IF;
IF v_gb.ends_at IS NOT NULL AND now() >= v_gb.ends_at THEN
RAISE EXCEPTION '공동구매가 종료되었습니다.';
END IF;

-- 회원 주문: 본인 주문 + 결제ID 일치
SELECT * INTO v_order FROM orders
WHERE id = p_order_id AND user_id = v_user_id AND portone_payment_id = p_payment_id;
IF FOUND THEN
v_is_guest := false;
ELSE
-- 비회원 주문: 게스트 주문 + 결제ID 일치
SELECT * INTO v_order FROM guest_orders
WHERE id = p_order_id AND user_id IS NULL AND portone_payment_id = p_payment_id;
IF NOT FOUND THEN
RAISE EXCEPTION '주문 정보를 확인하지 못했습니다.';
END IF;
v_is_guest := true;
END IF;

-- 주문 상품이 공동구매의 연결 상품과 일치하는지 서버 검증
IF v_gb.product_id IS NOT NULL THEN
IF v_is_guest THEN
IF NOT EXISTS (
SELECT 1 FROM guest_orders o, jsonb_array_elements(o.items) item
WHERE o.id = v_order.id
AND (item->>'product_id')::uuid = v_gb.product_id
) THEN
RAISE EXCEPTION '이 공동구매의 대상 상품 주문이 아닙니다.';
END IF;
ELSE
IF NOT EXISTS (
SELECT 1 FROM order_items oi
WHERE oi.order_id = v_order.id AND oi.product_id = v_gb.product_id
) THEN
RAISE EXCEPTION '이 공동구매의 대상 상품 주문이 아닙니다.';
END IF;
END IF;
END IF;

IF v_is_guest THEN
SELECT COALESCE(SUM((item->>'quantity')::int), 0) INTO v_qty
FROM guest_orders o, jsonb_array_elements(o.items) item
WHERE o.id = v_order.id;
ELSE
SELECT COALESCE(SUM(oi.quantity), 0) INTO v_qty FROM order_items oi WHERE oi.order_id = v_order.id;
END IF;
IF v_qty < 1 OR v_qty > 20 THEN
RAISE EXCEPTION '구매 수량이 올바르지 않습니다.';
END IF;
IF v_gb.total_quantity > 0 AND v_gb.sold_count + v_qty > v_gb.total_quantity THEN
RAISE EXCEPTION '판매 수량이 모두 소진되었습니다.';
END IF;

-- 사업자 공동구매 자격 재검증 (승인된 사업자회원 또는 해당 공동구매 검증 기록 보유)
IF v_gb.buy_type = 'b2b' THEN
IF NOT v_is_guest THEN
SELECT EXISTS (
SELECT 1 FROM profiles WHERE profiles.id = v_user_id AND profiles.b2b_status = 'approved'
) OR EXISTS (
SELECT 1 FROM group_buy_biz_verifications v
WHERE v.user_id = v_user_id
AND v.group_buy_id = p_group_buy_id
AND v.nts_status IN ('verified', 'manual')
) INTO v_is_b2b_ok;
ELSE
SELECT EXISTS (
SELECT 1 FROM group_buy_biz_verifications v
WHERE p_guest_token IS NOT NULL
AND v.guest_token = trim(p_guest_token)
AND v.group_buy_id = p_group_buy_id
AND v.nts_status IN ('verified', 'manual')
) INTO v_is_b2b_ok;
END IF;
IF NOT v_is_b2b_ok THEN
RAISE EXCEPTION '사업자 확인이 완료되지 않아 구매할 수 없습니다.';
END IF;

-- 상호명 기록 (비회원: 검증 기록의 상호명, 회원: 프로필의 사업자몰 상호명)
IF v_is_guest THEN
SELECT v.company_name INTO v_company_name
FROM group_buy_biz_verifications v
WHERE p_guest_token IS NOT NULL
AND v.guest_token = trim(p_guest_token)
AND v.group_buy_id = p_group_buy_id
AND v.nts_status IN ('verified', 'manual')
ORDER BY v.created_at DESC
LIMIT 1;
ELSE
SELECT p.b2b_company_name INTO v_company_name
FROM profiles p
WHERE p.id = v_user_id;
END IF;
END IF;

v_total := v_gb.group_price * v_qty + COALESCE(v_gb.shipping_fee, 0);

IF v_is_guest THEN
UPDATE guest_orders SET group_buy_id = p_group_buy_id, total_amount = v_total, company_name = v_company_name
WHERE id = v_order.id;
ELSE
UPDATE orders SET group_buy_id = p_group_buy_id, total_amount = v_total
WHERE id = v_order.id;
END IF;

RETURN v_total;
END;
$function$;
