/*
# 게스트 주문 함수 보완

1. 변경 사함
- create_guest_order 재작성: 존재하지 않는 임시 테이블 참조를 제거하고 품목 스냅샷을
  jsonb 배열 변수로 누적해 한 번의 INSERT로 저장하도록 수정.
2. 새 함수
- get_guest_order(p_order_id, p_guest_phone): 주문번호+입금자 전화번호가 모두 일치할 때만
  주문 상세 반환 (비회원 주문 조회 화면용).
- get_guest_order_status(p_order_id, p_payment_id): 결제 완료 여부 폴링용 상태 반환.
- cancel_guest_order(p_order_id, p_payment_id): 결제 실패/중단 시 pending 주문 취소.
3. 권한
- guest_orders에 service_role SELECT/UPDATE 권한 추가 (결제검증 함수·관리자 조회용).
- 모든 함수는 anon/authenticated에 EXECUTE 허용(비회원 구매에 필요), 함수 내부에서 검증 수행.
*/

CREATE OR REPLACE FUNCTION public.create_guest_order(
  p_items jsonb,
  p_recipient_name text,
  p_recipient_phone text,
  p_guest_name text,
  p_guest_phone text,
  p_guest_email text,
  p_address text,
  p_address_detail text,
  p_shipping_message text,
  p_shipping_fee integer,
  p_payment_method text,
  p_payment_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_order_id uuid;
  v_items_total bigint := 0;
  v_item jsonb;
  v_product record;
  v_unit_price integer;
  v_qty integer;
  v_option_add integer;
  v_option_label text;
  v_snapshots jsonb := '[]'::jsonb;
  v_count integer := 0;
  v_total integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 20 THEN
    RAISE EXCEPTION '유효하지 않은 주문 품목입니다.';
  END IF;
  IF COALESCE(trim(p_recipient_name), '') = '' OR COALESCE(trim(p_recipient_phone), '') = ''
     OR COALESCE(trim(p_address), '') = '' OR COALESCE(trim(p_guest_name), '') = '' OR COALESCE(trim(p_guest_phone), '') = '' THEN
    RAISE EXCEPTION '주문자/배송지 정보를 입력해 주세요.';
  END IF;

  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_count := v_count + 1;
    IF v_count > 20 THEN
      RAISE EXCEPTION '주문 품목이 너무 많습니다.';
    END IF;

    v_qty := COALESCE(NULLIF(v_item->>'quantity', '')::int, 0);
    IF v_qty < 1 OR v_qty > 100 THEN
      RAISE EXCEPTION '유효하지 않은 수량입니다.';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id')::uuid AND is_active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION '판매 중이 아니거나 찾을 수 없는 상품이 포함되어 있습니다.';
    END IF;

    -- 옵션 추가금은 상품 데이터의 옵션 정의에서만 취득 (클라이언트 값 무시)
    v_option_add := 0;
    v_option_label := NULL;
    IF v_product.options IS NOT NULL AND jsonb_typeof(COALESCE(v_item->'selected_options', 'null'::jsonb)) = 'array' THEN
      DECLARE
        v_opts jsonb := v_item->'selected_options';
        v_opt jsonb;
        v_def jsonb;
        v_val jsonb;
      BEGIN
        FOR v_opt IN SELECT * FROM jsonb_array_elements(v_opts) LOOP
          IF (v_opt->>'name') IS NULL OR (v_opt->>'value') IS NULL THEN
            RAISE EXCEPTION '유효하지 않은 옵션입니다.';
          END IF;
          SELECT o INTO v_def FROM (
            SELECT jsonb_array_elements(v_product.options) AS o
          ) t WHERE o->>'name' = v_opt->>'name' LIMIT 1;
          IF v_def IS NULL THEN
            RAISE EXCEPTION '유효하지 않은 옵션입니다.';
          END IF;
          SELECT v INTO v_val FROM (
            SELECT jsonb_array_elements(v_def->'values') AS v
          ) t WHERE v->>'label' = v_opt->>'value' LIMIT 1;
          IF v_val IS NULL THEN
            RAISE EXCEPTION '유효하지 않은 옵션입니다.';
          END IF;
          v_option_add := v_option_add + COALESCE((v_val->>'price_addition')::int, 0);
          v_option_label := COALESCE(v_option_label, '') ||
            CASE WHEN v_option_label IS NULL THEN '' ELSE ', ' END ||
            (v_opt->>'name') || ': ' || (v_opt->>'value');
        END LOOP;
      END;
    END IF;

    -- 일반 판매가: club_price (비회원/미구독 모두 동일가). 없으면 original_price.
    v_unit_price := COALESCE(v_product.club_price, v_product.original_price, 0);
    v_items_total := v_items_total + (v_unit_price + v_option_add) * v_qty;

    v_snapshots := v_snapshots || jsonb_build_object(
      'product_id', v_product.id,
      'product_name', v_product.name,
      'product_image', v_product.image_url,
      'quantity', v_qty,
      'unit_price', v_unit_price + v_option_add,
      'option_label', v_option_label
    );
  END LOOP;

  v_total := v_items_total::int + COALESCE(p_shipping_fee, 0)::int;
  IF v_total < 0 THEN
    RAISE EXCEPTION '유효하지 않은 금액입니다.';
  END IF;

  INSERT INTO public.guest_orders (
    user_id, total_amount, status, guest_name, guest_phone, guest_email,
    recipient_name, recipient_phone, address, address_detail, shipping_message,
    shipping_fee, payment_method, portone_payment_id, items
  ) VALUES (
    NULL, v_total, 'pending', trim(p_guest_name), trim(p_guest_phone), NULLIF(trim(p_guest_email), ''),
    trim(p_recipient_name), trim(p_recipient_phone), trim(p_address), NULLIF(trim(COALESCE(p_address_detail, '')), ''),
    NULLIF(trim(COALESCE(p_shipping_message, '')), ''),
    COALESCE(p_shipping_fee, 0), COALESCE(p_payment_method, 'card'), p_payment_id, v_snapshots
  ) RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('order_id', v_order_id, 'total_amount', v_total);
END;
$$;

-- 주문 조회: 주문번호 + 주문자 전화번호 일치 시에만
CREATE OR REPLACE FUNCTION public.get_guest_order(
  p_order_id uuid,
  p_guest_phone text
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT to_jsonb(g)
  FROM public.guest_orders g
  WHERE g.id = p_order_id AND g.guest_phone = trim(p_guest_phone);
$$;

-- 결제 완료 여부 폴링용 상태 확인
CREATE OR REPLACE FUNCTION public.get_guest_order_status(
  p_order_id uuid,
  p_payment_id text
) RETURNS jsonb
LANGUAGE sql SECURITY DEFINER SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'status', g.status,
    'total_amount', g.total_amount,
    'portone_payment_id', g.portone_payment_id
  )
  FROM public.guest_orders g
  WHERE g.id = p_order_id AND g.portone_payment_id = p_payment_id;
$$;

-- 결제 실패/중단 시 pending 주문 취소
CREATE OR REPLACE FUNCTION public.cancel_guest_order(
  p_order_id uuid,
  p_payment_id text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public
AS $$
DECLARE
  v_updated boolean;
BEGIN
  UPDATE public.guest_orders
  SET status = 'cancelled', cancelled_at = now()
  WHERE id = p_order_id AND portone_payment_id = p_payment_id AND status = 'pending'
  RETURNING true INTO v_updated;
  RETURN jsonb_build_object('ok', COALESCE(v_updated, false));
END;
$$;

REVOKE ALL ON FUNCTION public.create_guest_order(jsonb, text, text, text, text, text, text, text, text, integer, text, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.create_guest_order(jsonb, text, text, text, text, text, text, text, text, integer, text, text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_guest_order(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_order(uuid, text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.get_guest_order_status(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.get_guest_order_status(uuid, text) TO anon, authenticated;
REVOKE ALL ON FUNCTION public.cancel_guest_order(uuid, text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_guest_order(uuid, text) TO anon, authenticated;

-- 서버(결제검증 함수)와 관리자 클라이언트가 게스트 주문을 읽고 상태를 갱신할 수 있도록 허용
GRANT SELECT, UPDATE ON public.guest_orders TO service_role;
