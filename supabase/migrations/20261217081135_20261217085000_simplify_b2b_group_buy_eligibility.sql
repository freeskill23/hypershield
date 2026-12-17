/*
# 사업자 공동구매 참여 절차 간소화 (서버 자격 판정 변경)

1. 요구사항
   - 등록증 첨부 + 사업자등록번호 10자리 형식 확인만으로 해당 공동구매에 한해 즉시 구매 허용.
   - 국세청 API 확인(verified)과 관리자 사전 승인(reviewed_by)을 필수 조건에서 제외.
   - 국세청 검증 완료(nts_status='verified')와 단순 서류 제출(nts_status='manual')은
     기록에 그대로 구분되어 남음 (조회·통계용).
   - 국세청이 명시적으로 실패(nts_status='failed', 휴폐업/미등록)한 기록은 제외.
2. 변경 함수
   - group_buy_quote, group_buy_attach_order: 사업자 자격 판정을
     "해당 공동구매에 대한 검증 기록 존재(등록증 첨부 + 형식 확인은 엣지 함수가
     서버에서 검증한 후 기록)"로 변경. 프로필 b2b_status='approved' 경로는 유지
     (정식 사업자몰 승인 정책 불변).
   - 검증 기록은 group_buy_id로 스코핑되어 다른 공동구매에 재사용되지 않음.
3. 데이터 영향
   - 데이터 변경·삭제 없음. 기존 security 정책(REVOKE INSERT 등) 불변 —
     검증 기록 생성은 여전히 엣지 함수(service_role)만 가능.
*/

-- 1. group_buy_quote 재작성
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

  -- 사업자 공동구매 권한 확인 (승인된 사업자회원 또는 해당 공동구매 검증 기록 보유)
  IF v_gb.buy_type = 'b2b' THEN
    IF v_user_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1 FROM profiles WHERE profiles.id = v_user_id AND profiles.b2b_status = 'approved'
      ) OR EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.user_id = v_user_id
          AND v.group_buy_id = p_group_buy_id
          AND v.nts_status IN ('verified', 'manual')
      ) INTO v_is_b2b_ok;
    ELSE
      IF p_guest_token IS NULL OR COALESCE(trim(p_guest_token), '') = '' THEN
        RAISE EXCEPTION '사업자 확인 후 구매할 수 있습니다.';
      END IF;
      SELECT EXISTS (
        SELECT 1 FROM group_buy_biz_verifications v
        WHERE v.guest_token = trim(p_guest_token)
          AND v.group_buy_id = p_group_buy_id
          AND v.nts_status IN ('verified', 'manual')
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

-- 2. group_buy_attach_order 재작성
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

-- 3. 권한 유지
REVOKE EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_quote(uuid, integer, text, text) TO anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.group_buy_attach_order(uuid, text, uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.group_buy_attach_order(uuid, text, uuid, text) TO anon, authenticated;
