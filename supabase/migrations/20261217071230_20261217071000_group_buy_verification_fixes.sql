/*
# 공동구매 서버 검증 정비 (결함 수정 + 주문 연결 RPC)

1. 목적
- `group_buy_quote`의 비회원 사업자 분기에 있던 무의미한 SQL(LIMIT 0 서브쿼리, 최근 검증 1건 재사용)을 제거하고,
  비회원 자격을 "사업자 확인 시 발급된 게스트 검증 토큰"으로 명확히 확인하도록 재작성.
- 관리자 수동 확인(nts_status='manual')은 reviewed_by가 있을 때만 자격으로 인정 (미검증 자동 승인 금지).
- 주문(회원/비회원)에 공동구매를 연결하고 결제 금액을 서버 확정 금액으로 강제하는
  신규 RPC `group_buy_attach_order` 추가 — 클라이언트가 금액을 조작할 수 없음.
- `group_buy_mark_paid`가 구매자 식별(전화/이름)을 주문에서 직접 읽도록 보완.
2. 변경 함수
- `group_buy_quote(p_group_buy_id, p_quantity, p_buyer_phone, p_guest_token)`: 4번째 파라미터 추가, 재작성.
- `group_buy_attach_order(p_order_id, p_payment_id, p_group_buy_id, p_guest_token)`: 신규.
  - 기간/공개/품절/종료 재검증, 주문 소유 확인(회원: auth.uid() 일치 / 비회원: 결제ID 일치),
  - 사업자 공동구매 자격 재검증(회원: 승인 또는 검증 기록 / 비회원: 게스트 검증 토큰),
  - 총액 = 공동구매가 × 수량 + 배송비 를 DB 기준으로 재계산해 orders/guest_orders에 기록 후 반환.
- `group_buy_mark_paid`: p_buyer_phone/p_buyer_name 미지정 시 주문의 수취인 정보로 채움.
3. 보안
- group_buy_attach_order는 anon+authenticated EXECUTE 허용 (비회원 공동구매 필요), 내부에서 모든 검증 수행.
- 기존 3-파라미터 group_buy_quote는 DROP하여 결함 있는 구버전 호출 차단.
*/

-- 1. 결함 있는 구버전 quote 제거
DROP FUNCTION IF EXISTS public.group_buy_quote(uuid, integer, text);

-- 2. quote 재작성 (게스트 검증 토큰 기반)
CREATE OR REPLACE FUNCTION public.group_buy_quote(
  p_group_buy_id uuid,
  p_quantity integer,
  p_buyer_phone text DEFAULT NULL,
  p_guest_token text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_gb record;
  v_now timestamptz := now();
  v_user_id uuid := auth.uid();
  v_is_b2b_ok boolean := false;
  v_purchased integer := 0;
  v_limit integer;
  v_unit_price integer;
  v_total integer;
BEGIN
  IF p_quantity IS NULL OR p_quantity < 1 OR p_quantity > 20 THEN
    RAISE EXCEPTION '구매 수량이 올바르지 않습니다.';
  END IF;

  SELECT * INTO v_gb FROM group_buys WHERE id = p_group_buy_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION '공동구매를 찾을 수 없습니다.';
  END IF;
  IF v_gb.is_ended OR NOT v_gb.is_visible THEN
    RAISE EXCEPTION '종료되었거나 공개되지 않은 공동구매입니다.';
  END IF;
  IF v_gb.starts_at IS NOT NULL AND v_now < v_gb.starts_at THEN
    RAISE EXCEPTION '공동구매 시작 전입니다.';
  END IF;
  IF v_gb.ends_at IS NOT NULL AND v_now >= v_gb.ends_at THEN
    RAISE EXCEPTION '공동구매가 종료되었습니다.';
  END IF;
  IF v_gb.total_quantity > 0 AND v_gb.sold_count + p_quantity > v_gb.total_quantity THEN
    RAISE EXCEPTION '판매 수량이 모두 소진되었습니다.';
  END IF;

  -- 사업자 공동구매 권한 확인
  IF v_gb.buy_type = 'b2b' THEN
    IF v_user_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM profiles WHERE profiles.id = v_user_id AND profiles.b2b_status = 'approved'
      ) OR EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.user_id = v_user_id
          AND (v.nts_status = 'verified' OR (v.nts_status = 'manual' AND v.reviewed_by IS NOT NULL))
      ) INTO v_is_b2b_ok;
    ELSE
      IF p_guest_token IS NULL OR COALESCE(trim(p_guest_token), '') = '' THEN
        RAISE EXCEPTION '사업자 확인 후 구매할 수 있습니다.';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.guest_token = trim(p_guest_token)
          AND (v.nts_status = 'verified' OR (v.nts_status = 'manual' AND v.reviewed_by IS NOT NULL))
      ) INTO v_is_b2b_ok;
    END IF;
    IF NOT v_is_b2b_ok THEN
      RAISE EXCEPTION '사업자 확인이 완료되지 않아 구매할 수 없습니다.';
    END IF;
  END IF;

  -- 1인당 구매 제한
  v_limit := v_gb.per_person_limit;
  IF v_limit IS NOT NULL THEN
    IF v_user_id IS NOT NULL THEN
      SELECT COALESCE(SUM(gbo.quantity), 0) INTO v_purchased
      FROM group_buy_orders gbo
      JOIN orders o ON o.id = gbo.order_id
      WHERE gbo.group_buy_id = p_group_buy_id
        AND gbo.status = 'paid'
        AND o.user_id = v_user_id;
    ELSIF p_buyer_phone IS NOT NULL AND COALESCE(trim(p_buyer_phone), '') <> '' THEN
      SELECT COALESCE(SUM(gbo.quantity), 0) INTO v_purchased
      FROM group_buy_orders gbo
      WHERE gbo.group_buy_id = p_group_buy_id
        AND gbo.status = 'paid'
        AND gbo.buyer_phone = trim(p_buyer_phone);
    END IF;
    IF v_purchased + p_quantity > v_limit THEN
      RAISE EXCEPTION '1인당 구매 가능 수량(%s개)을 초과했습니다.', v_limit;
    END IF;
  END IF;

  v_unit_price := v_gb.group_price;
  v_total := v_unit_price * p_quantity + COALESCE(v_gb.shipping_fee, 0);

  RETURN jsonb_build_object(
    'group_buy_id', v_gb.id,
    'unit_price', v_unit_price,
    'shipping_fee', COALESCE(v_gb.shipping_fee, 0),
    'total_amount', v_total,
    'quantity', p_quantity,
    'remaining', CASE WHEN v_gb.total_quantity > 0 THEN v_gb.total_quantity - v_gb.sold_count ELSE NULL END
  );
END;
$$;

-- 3. 주문 연결 + 서버 확정 금액 기록 (신규)
CREATE OR REPLACE FUNCTION public.group_buy_attach_order(
  p_order_id uuid,
  p_payment_id text,
  p_group_buy_id uuid,
  p_guest_token text DEFAULT NULL
) RETURNS integer
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_gb record;
  v_user_id uuid := auth.uid();
  v_order record;
  v_is_guest boolean;
  v_qty integer := 0;
  v_total integer;
  v_is_b2b_ok boolean := false;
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

  -- 사업자 공동구매 자격 재검증 (서버 기준)
  IF v_gb.buy_type = 'b2b' THEN
    IF NOT v_is_guest THEN
      SELECT EXISTS (
        SELECT 1 FROM profiles WHERE profiles.id = v_user_id AND profiles.b2b_status = 'approved'
      ) OR EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.user_id = v_user_id
          AND (v.nts_status = 'verified' OR (v.nts_status = 'manual' AND v.reviewed_by IS NOT NULL))
      ) INTO v_is_b2b_ok;
    ELSE
      SELECT EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE p_guest_token IS NOT NULL
          AND v.guest_token = trim(p_guest_token)
          AND (v.nts_status = 'verified' OR (v.nts_status = 'manual' AND v.reviewed_by IS NOT NULL))
      ) INTO v_is_b2b_ok;
    END IF;
    IF NOT v_is_b2b_ok THEN
      RAISE EXCEPTION '사업자 확인이 완료되지 않아 구매할 수 없습니다.';
    END IF;
  END IF;

  v_total := v_gb.group_price * v_qty + COALESCE(v_gb.shipping_fee, 0);

  IF v_is_guest THEN
    UPDATE guest_orders SET group_buy_id = p_group_buy_id, total_amount = v_total
    WHERE id = v_order.id;
  ELSE
    UPDATE orders SET group_buy_id = p_group_buy_id, total_amount = v_total
    WHERE id = v_order.id;
  END IF;

  RETURN v_total;
END;
$$;

-- 4. mark_paid: 구매자 식별을 주문에서 직접 읽도록 보완
CREATE OR REPLACE FUNCTION public.group_buy_mark_paid(
  p_order_id uuid DEFAULT NULL,
  p_guest_order_id uuid DEFAULT NULL,
  p_portone_payment_id text DEFAULT NULL,
  p_buyer_type text DEFAULT 'member',
  p_buyer_phone text DEFAULT NULL,
  p_buyer_name text DEFAULT NULL
) RETURNS boolean
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_gb_id uuid;
  v_qty integer;
  v_unit integer;
  v_total integer;
  v_inserted boolean := false;
BEGIN
  IF p_order_id IS NOT NULL THEN
    SELECT o.group_buy_id, o.total_amount, o.portone_payment_id INTO v_gb_id, v_total, p_portone_payment_id
    FROM orders o WHERE o.id = p_order_id;
    IF p_buyer_phone IS NULL OR p_buyer_name IS NULL THEN
      SELECT o.recipient_phone, o.recipient_name INTO p_buyer_phone, p_buyer_name
      FROM orders o WHERE o.id = p_order_id;
    END IF;
    SELECT COALESCE(SUM(oi.quantity), 1) INTO v_qty FROM order_items oi WHERE oi.order_id = p_order_id;
  ELSIF p_guest_order_id IS NOT NULL THEN
    SELECT o.group_buy_id, o.total_amount, o.portone_payment_id INTO v_gb_id, v_total, p_portone_payment_id
    FROM guest_orders o WHERE o.id = p_guest_order_id;
    IF p_buyer_phone IS NULL OR p_buyer_name IS NULL THEN
      SELECT o.recipient_phone, o.recipient_name INTO p_buyer_phone, p_buyer_name
      FROM guest_orders o WHERE o.id = p_guest_order_id;
    END IF;
    SELECT COALESCE(SUM((item->>'quantity')::int), 1) INTO v_qty
    FROM guest_orders o, jsonb_array_elements(o.items) item
    WHERE o.id = p_guest_order_id;
  END IF;

  IF v_gb_id IS NULL THEN
    RAISE EXCEPTION '공동구매 주문이 아닙니다.';
  END IF;

  SELECT gb.group_price INTO v_unit FROM group_buys gb WHERE gb.id = v_gb_id;

  BEGIN
    INSERT INTO group_buy_orders (group_buy_id, order_id, guest_order_id, buyer_type, buyer_phone, buyer_name, quantity, unit_price, total_amount, portone_payment_id, status, paid_at)
    VALUES (v_gb_id, p_order_id, p_guest_order_id, p_buyer_type, p_buyer_phone, p_buyer_name, v_qty, v_unit, v_total, p_portone_payment_id, 'paid', now());
    v_inserted := true;
  EXCEPTION WHEN unique_violation THEN
    v_inserted := false;
  END;

  IF v_inserted THEN
    UPDATE group_buys SET sold_count = sold_count + v_qty, updated_at = now()
    WHERE id = v_gb_id;
  END IF;

  RETURN v_inserted;
END;
$$;

-- 5. 권한
REVOKE EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text, text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.group_buy_attach_order(uuid, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_attach_order(uuid, text, uuid, text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.group_buy_mark_paid(uuid, uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_mark_paid(uuid, uuid, text, text, text, text) TO service_role;
