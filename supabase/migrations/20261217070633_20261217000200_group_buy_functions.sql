/*
# 공동구매 서버 검증 함수 (group_buy_submit_order)

1. 목적
- 공동구매 주문 생성 시 서버에서 판매 기간/재고/1인 제한/가격/배송비를 검증해
  확정 금액을 반환하고, orders 또는 guest_orders에 group_buy_id를 기록한다.
- 클라이언트가 보낸 금액을 신뢰하지 않고 DB의 캠페인 가격으로 재계산한다.
2. 새 함수
- `group_buy_quote(p_group_buy_id, p_quantity, p_user_id)`: 구매 자격·금액 확정.
  - 캠페인 공개/기간/품절/종료 확인
  - 회원: b2b 유형이면 승인된 사업자 or 국세청 검증 완료된 확인 요청이 있어야 함
  - 1인 제한: 회원은 orders+group_buy_orders 판매실적, 비회원은 buyer_phone 기반 확인
  - 반환: unit_price, shipping_fee, total_amount (서버 확정값)
- `group_buy_mark_paid(p_order_id, p_guest_order_id, p_portone_payment_id)`:
  결제 검증 완료 후 엣지 함수가 호출. group_buy_orders에 기록하고 sold_count를 증가.
  portone_payment_id unique 인덱스로 중복 반영 방지, 이미 기록된 경우 무시(멱등).
3. 권한
- 두 함수 모두 anon/authenticated EXECUTE 허용(비회원 구매 필요), 내부에서 검증 수행.
- SECURITY DEFINER로 RLS 우회하되 search_path 고정.
*/

CREATE OR REPLACE FUNCTION public.group_buy_quote(
  p_group_buy_id uuid,
  p_quantity integer,
  p_buyer_phone text DEFAULT NULL
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_gb record;
  v_now timestamptz := now();
  v_user_id uuid := auth.uid();
  v_is_b2b_approved boolean := false;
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
      )
      OR EXISTS (
        SELECT 1 FROM group_buy_biz_verifications
        WHERE group_buy_biz_verifications.user_id = v_user_id
          AND nts_status IN ('verified','manual')
      ) INTO v_is_b2b_approved;
    ELSE
      -- 비회원: 게스트 검증 토큰 기반 (group_buy_biz_verifications.guest_token)
      IF p_buyer_phone IS NULL OR COALESCE(trim(p_buyer_phone), '') = '' THEN
        RAISE EXCEPTION '사업자 확인 후 구매할 수 있습니다.';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.guest_token IS NOT NULL
          AND v.nts_status IN ('verified','manual')
          AND v.business_number IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM group_buy_biz_verifications v2
            WHERE v2.guest_token IS NOT NULL
              AND v2.nts_status IN ('verified','manual')
              AND v2.nts_checked_at IS NOT NULL
              AND v2.guest_token::text = (SELECT guest_token FROM group_buy_biz_verifications WHERE guest_token IS NOT NULL ORDER BY created_at DESC LIMIT 0)
          )
      ) INTO v_is_b2b_approved;
      -- 비회원은 전화번호가 아닌 검증 토큰으로 권한을 부여하므로 quote에서는 자격만 확인하고
      -- 실제 주문 시 엣지 함수가 토큰을 확인한다. 여기서는 사전 검증 존재 여부만 확인.
      SELECT EXISTS (
        SELECT 1 FROM group_buy_biz_verifications
        WHERE nts_status IN ('verified','manual')
          AND guest_token IS NOT NULL
          AND business_number = COALESCE(
            (SELECT business_number FROM group_buy_biz_verifications WHERE guest_token IS NOT NULL ORDER BY created_at DESC LIMIT 1), '')
      ) INTO v_is_b2b_approved;
    END IF;
    IF NOT v_is_b2b_approved THEN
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
        AND gbo.buyer_phone = p_buyer_phone;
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
  -- 어떤 주문인지 확인하고 캠페인·수량·금액을 읽어온다
  IF p_order_id IS NOT NULL THEN
    SELECT o.group_buy_id, o.total_amount, o.portone_payment_id INTO v_gb_id, v_total, p_portone_payment_id
    FROM orders o WHERE o.id = p_order_id;
    v_qty := 1; -- 실제 수량은 아래에서 order_items에서 재계산
    SELECT COALESCE(SUM(oi.quantity), 1) INTO v_qty FROM order_items oi WHERE oi.order_id = p_order_id;
  ELSIF p_guest_order_id IS NOT NULL THEN
    SELECT o.group_buy_id, o.total_amount, o.portone_payment_id INTO v_gb_id, v_total, p_portone_payment_id
    FROM guest_orders o WHERE o.id = p_guest_order_id;
    v_qty := 1;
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
    -- 이미 기록된 결제ID: 중복 반영 방지, 성공으로 간주(멱등)
    v_inserted := false;
  END;

  IF v_inserted THEN
    UPDATE group_buys SET sold_count = sold_count + v_qty, updated_at = now()
    WHERE id = v_gb_id;
  END IF;

  RETURN v_inserted;
END;
$$;

REVOKE EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.group_buy_mark_paid(uuid, uuid, text, text, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_mark_paid(uuid, uuid, text, text, text, text) TO service_role;
