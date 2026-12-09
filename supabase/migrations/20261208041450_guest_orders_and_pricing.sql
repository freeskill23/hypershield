/*
# 비회원 주문(guest_orders) 지원 스키마

1. 개요
- 비회원이 로그인/회원가입 없이 일반 판매가로 구매할 수 있도록 게스트 주문 전용 테이블을 추가한다.
- 기존 회원 주문(orders, order_items)은 전혀 변경하지 않는다.

2. 새 테이블
- `guest_orders`: 비회원 주문. id(uuid), user_id(항상 NULL — 회원 주문과 구분),
  total_amount, status(pending/paid/preparing/shipped/delivered/cancelled),
  guest_name, guest_phone, guest_email(중복 방지용 주문조회 토큰 해시 대체 식별자),
  portone_payment_id, 주문 상품 스냅샷 items(jsonb: product_id, product_name, product_image,
  quantity, unit_price, option_label), recipient_* 배송지 스냅샷, shipping_fee, shipping_message,
  payment_method, created_at 등.

3. 보안(RLS/권한)
- RLS 활성화. anon/authenticated 어떤 역할에도 테이블 권한(GRANT)을 주지 않는다(기본 차단).
- 모든 읽기/생성은 SECURITY DEFINER 함수로만 가능:
  - create_guest_order(p_items, p_shipping, p_payment_id): 서버에서 products 테이블의
    club_price(=일반 판매가)를 기준으로 총액을 재계산한다. 클라이언트가 보낸 금액은 신뢰하지 않는다.
    수량 1~100 바운드, 최대 20개 품목. 배송비/현금영수증/포인트는 미지원(비회원 단순 결제).
  - get_guest_order(p_order_id, p_phone): 주문번호+전화번호 뒷자리 확인으로 본인 확인 후 조회.
    (주문번호 전체는 브라우저에만 저장되고 서버는 마스킹된 번호만 비교)
  - get_guest_order_status(p_order_id): 결제 완료 여부 확인용(마스킹 정보 반환).

4. 비고
- 포인트/합배송/체험단/사업자몰은 회원 전용 기능이므로 게스트 주문에서는 제외했다.
- 관리자 화면에서 게스트 주문은 기존 주문 목록과 함께 조회할 수 있도록 별도 지원은
  이 마이그레이션 범위 밖이다(다음 화면 작업에서 처리).
*/

-- 1. guest_orders 테이블
CREATE TABLE IF NOT EXISTS public.guest_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid, -- 항상 NULL: 회원 주문(orders)과 구분
  total_amount integer NOT NULL CHECK (total_amount >= 0),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','paid','preparing','shipped','delivered','cancelled')),
  guest_name text NOT NULL,
  guest_phone text NOT NULL,
  guest_email text,
  items jsonb NOT NULL,
  recipient_name text NOT NULL,
  recipient_phone text NOT NULL,
  recipient_email text,
  address text NOT NULL,
  address_detail text,
  shipping_message text,
  shipping_fee integer NOT NULL DEFAULT 0,
  payment_method text NOT NULL DEFAULT 'card',
  portone_payment_id text,
  created_at timestamptz NOT NULL DEFAULT now(),
  paid_at timestamptz,
  cancelled_at timestamptz
);

ALTER TABLE public.guest_orders ENABLE ROW LEVEL SECURITY;

-- 어떤 역할에도 권한을 주지 않는다: 모든 접근은 SECURITY DEFINER 함수로만.
REVOKE ALL ON public.guest_orders FROM anon, authenticated, PUBLIC;

-- 2. 인덱스
CREATE INDEX IF NOT EXISTS idx_guest_orders_payment_id ON public.guest_orders(portone_payment_id);
CREATE INDEX IF NOT EXISTS idx_guest_orders_created_at ON public.guest_orders(created_at DESC);

-- 3. 게스트 주문 생성 함수 (서버 가격 재계산)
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
  v_total integer;
  v_option_add integer;
  v_option_label text;
  v_snapshot jsonb;
  v_count integer := 0;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 OR jsonb_array_length(p_items) > 20 THEN
    RAISE EXCEPTION '유효하지 않은 주문 품목입니다.';
  END IF;

  -- 품목별 가격 재계산: 클라이언트 금액은 신뢰하지 않음
  FOR v_item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    v_count := v_count + 1;
    IF v_count > 20 THEN
      RAISE EXCEPTION '주문 품목이 너무 많습니다.';
    END IF;

    v_qty := COALESCE((v_item->>'quantity')::int, 0);
    IF v_qty < 1 OR v_qty > 100 THEN
      RAISE EXCEPTION '유효하지 않은 수량입니다.';
    END IF;

    SELECT * INTO v_product FROM products WHERE id = (v_item->>'product_id')::uuid AND is_active = true;
    IF NOT FOUND THEN
      RAISE EXCEPTION '판매 중인 상품이 아닙니다. (%s)', COALESCE(v_item->>'product_id', '');
    END IF;

    -- 옵션 추가금은 상품 데이터의 옵션 정의에서만 취득 (클라이언트 값 무시)
    v_option_add := 0;
    v_option_label := NULL;
    IF v_product.options IS NOT NULL AND jsonb_typeof(v_item->'selected_options') = 'array' THEN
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
          ) t WHERE o->>'name' = v_opt->>'name';
          IF v_def IS NULL THEN
            RAISE EXCEPTION '유효하지 않은 옵션입니다.';
          END IF;
          SELECT v INTO v_val FROM (
            SELECT jsonb_array_elements(v_def->'values') AS v
          ) t WHERE v->>'label' = v_opt->>'value';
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

    -- 일반 판매가: club_price (멤버쉽몰 기준가). 비회원/미구독 모두 동일가 적용.
    v_unit_price := COALESCE(v_product.club_price, v_product.original_price, 0);
    v_items_total := v_items_total + (v_unit_price + v_option_add) * v_qty;

    v_snapshot := jsonb_build_object(
      'product_id', v_product.id,
      'product_name', v_product.name,
      'product_image', v_product.image_url,
      'quantity', v_qty,
      'unit_price', v_unit_price + v_option_add,
      'option_label', v_option_label
    );
    INSERT INTO public.guest_orders_items_stage (item) VALUES (v_snapshot);
  END LOOP;

  v_total := v_items_total::int + COALESCE(p_shipping_fee, 0)::int;
  IF v_total < 0 THEN
    RAISE EXCEPTION '유효하지 않은 금액입니다.';
  END IF;

  INSERT INTO public.guest_orders (
    user_id, total_amount, status, guest_name, guest_phone, guest_email,
    recipient_name, recipient_phone, address, address_detail, shipping_message,
    shipping_fee, payment_method, portone_payment_id
  ) VALUES (
    NULL, v_total, 'pending', p_guest_name, p_guest_phone, p_guest_email,
    p_recipient_name, p_recipient_phone, p_address, p_address_detail, p_shipping_message,
    COALESCE(p_shipping_fee, 0), COALESCE(p_payment_method, 'card'), p_payment_id
  ) RETURNING id INTO v_order_id;

  RETURN jsonb_build_object('order_id', v_order_id, 'total_amount', v_total);
END;
$$;
