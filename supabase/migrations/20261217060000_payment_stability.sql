-- Additive migration. Apply in staging first; no existing transactions are deleted.
BEGIN;
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS payment_prepared_secure boolean NOT NULL DEFAULT false;
ALTER TABLE public.guest_orders ADD COLUMN IF NOT EXISTS payment_prepared_secure boolean NOT NULL DEFAULT false;
ALTER TABLE public.subscription_payments ADD COLUMN IF NOT EXISTS payment_prepared_secure boolean NOT NULL DEFAULT false;

CREATE OR REPLACE FUNCTION public.payment_is_admin()
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT EXISTS (SELECT 1 FROM profiles WHERE id = auth.uid() AND role = 'admin');
$$;
REVOKE ALL ON FUNCTION public.payment_is_admin() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.payment_is_admin() TO authenticated;

-- Rows may be visible to their owner, but payment/authorization fields are not editable.
CREATE OR REPLACE FUNCTION public.guard_payment_profile()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated','anon') OR public.payment_is_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN RAISE EXCEPTION '서버에서만 회원 프로필을 생성할 수 있습니다.'; END IF;
  IF (to_jsonb(NEW) - ARRAY['full_name','cafe_nickname','b2b_company_name','b2b_status'])
       IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['full_name','cafe_nickname','b2b_company_name','b2b_status'])
     OR (NEW.b2b_status IS DISTINCT FROM OLD.b2b_status AND
         NOT (NEW.b2b_status = 'requested' AND OLD.b2b_status IN ('none','rejected','requested'))) THEN
    RAISE EXCEPTION '회원 권한 및 결제 정보는 직접 수정할 수 없습니다.';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS payment_profile_guard ON public.profiles;
CREATE TRIGGER payment_profile_guard BEFORE INSERT OR UPDATE ON public.profiles
FOR EACH ROW EXECUTE FUNCTION public.guard_payment_profile();

CREATE OR REPLACE FUNCTION public.guard_payment_order()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
BEGIN
  IF current_user NOT IN ('authenticated','anon') OR public.payment_is_admin() THEN RETURN NEW; END IF;
  IF TG_OP = 'INSERT' THEN RAISE EXCEPTION '주문은 서버에서 생성해야 합니다.'; END IF;
  IF (to_jsonb(NEW) - ARRAY['cancel_requested_at','cancel_type','cancel_reason','refund_bank','refund_account','refund_holder'])
    IS DISTINCT FROM (to_jsonb(OLD) - ARRAY['cancel_requested_at','cancel_type','cancel_reason','refund_bank','refund_account','refund_holder'])
    OR OLD.status NOT IN ('pending','paid','preparing') THEN
    RAISE EXCEPTION '주문 상태 및 금액은 직접 수정할 수 없습니다.';
  END IF;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS payment_order_guard ON public.orders;
CREATE TRIGGER payment_order_guard BEFORE INSERT OR UPDATE ON public.orders
FOR EACH ROW EXECUTE FUNCTION public.guard_payment_order();
DROP POLICY IF EXISTS "order_items_insert_own" ON public.order_items;
DROP POLICY IF EXISTS "b2b_applications_insert_own" ON public.b2b_applications;
CREATE POLICY "b2b_applications_insert_own" ON public.b2b_applications FOR INSERT TO authenticated
WITH CHECK (auth.uid() = user_id AND status='pending' AND reviewed_at IS NULL);

-- Only reports whether an opaque payment ID is already bound to a different order.
CREATE OR REPLACE FUNCTION public.payment_id_in_product_order(p_payment_id text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path=public AS $$
  SELECT EXISTS(SELECT 1 FROM orders WHERE portone_payment_id=p_payment_id)
      OR EXISTS(SELECT 1 FROM guest_orders WHERE portone_payment_id=p_payment_id);
$$;
REVOKE ALL ON FUNCTION public.payment_id_in_product_order(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.payment_id_in_product_order(text) TO authenticated;
CREATE OR REPLACE FUNCTION public.guard_subscription_payment()
RETURNS trigger LANGUAGE plpgsql SET search_path = public AS $$
DECLARE plan record; prof record;
BEGIN
  IF current_user NOT IN ('authenticated','anon') OR public.payment_is_admin() THEN RETURN NEW; END IF;
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION '구독 결제 내역은 직접 수정할 수 없습니다.'; END IF;
  IF NEW.user_id <> auth.uid() OR NEW.status <> 'pending' OR NEW.billing_period IS DISTINCT FROM 'monthly'
     OR NEW.confirmed_at IS NOT NULL OR NEW.confirmed_by IS NOT NULL
     OR NEW.payment_method NOT IN ('card','bank_transfer')
     OR (NEW.payment_method='card' AND (NEW.portone_payment_id IS NULL OR NEW.portone_payment_id !~ '^[A-Za-z0-9_-]{1,40}$'))
     OR (NEW.payment_method='bank_transfer' AND NEW.portone_payment_id IS NOT NULL)
  THEN RAISE EXCEPTION '유효하지 않은 구독 결제 요청입니다.'; END IF;
  SELECT * INTO plan FROM subscription_plans WHERE id=NEW.plan_id AND is_active;
  SELECT * INTO prof FROM profiles WHERE id=auth.uid();
  IF plan.id IS NULL OR prof.id IS NULL OR plan.monthly_price <= 0 OR NEW.amount <> plan.monthly_price
     OR (plan.tier='premium' AND prof.special_member_status IS DISTINCT FROM 'approved')
     OR (plan.tier<>'premium' AND prof.special_member_status='approved') THEN
    RAISE EXCEPTION '구독 상품 또는 회원 자격을 확인해 주세요.';
  END IF;
  IF NEW.portone_payment_id IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtextextended(NEW.portone_payment_id,0));
    IF public.payment_id_in_product_order(NEW.portone_payment_id) THEN
      RAISE EXCEPTION '이미 사용된 결제번호입니다.';
    END IF;
  END IF;
  NEW.payment_prepared_secure:=true;
  RETURN NEW;
END; $$;
DROP TRIGGER IF EXISTS subscription_payment_guard ON public.subscription_payments;
CREATE TRIGGER subscription_payment_guard BEFORE INSERT OR UPDATE ON public.subscription_payments
FOR EACH ROW EXECUTE FUNCTION public.guard_subscription_payment();
DROP POLICY IF EXISTS "update_own_sub_payments" ON public.subscription_payments;
DROP POLICY IF EXISTS "payment_admin_select" ON public.subscription_payments;
CREATE POLICY "payment_admin_select" ON public.subscription_payments FOR SELECT TO authenticated USING (public.payment_is_admin());
DROP POLICY IF EXISTS "payment_admin_update" ON public.subscription_payments;
CREATE POLICY "payment_admin_update" ON public.subscription_payments FOR UPDATE TO authenticated USING (public.payment_is_admin()) WITH CHECK (public.payment_is_admin());

-- Server-side order pricing. Validate requested product options against current catalog.
CREATE OR REPLACE FUNCTION public.payment_order_quote(p_items jsonb, p_channel text, p_address text, p_combined boolean)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE item jsonb; opt jsonb; prod record; def jsonb; val jsonb; qty int; base int; add_price int;
  item_total bigint:=0; shipping int; default_fee int; free_threshold int; jeju_fee int; island_fee int;
  default_type text; ship_type text; custom_fee int:=0; has_custom boolean:=false;
  snapshots jsonb:='[]'::jsonb; opt_label text; seen text[]; selected jsonb;
BEGIN
  IF p_channel NOT IN ('member','b2b','guest') OR p_items IS NULL OR jsonb_typeof(p_items)<>'array'
    OR jsonb_array_length(p_items) NOT BETWEEN 1 AND 100 THEN RAISE EXCEPTION '주문 품목이 올바르지 않습니다.'; END IF;
  SELECT coalesce((SELECT value::int FROM settings WHERE key='shipping_default_fee'),3000),
         coalesce((SELECT value::int FROM settings WHERE key='shipping_free_threshold'),50000),
         coalesce((SELECT value::int FROM settings WHERE key='shipping_jeju_fee'),3000),
         coalesce((SELECT value::int FROM settings WHERE key='shipping_island_fee'),5000),
         coalesce((SELECT value FROM settings WHERE key='shipping_default_type'),'prepaid')
    INTO default_fee,free_threshold,jeju_fee,island_fee,default_type;
  FOR item IN SELECT * FROM jsonb_array_elements(p_items) LOOP
    qty := (item->>'quantity')::int;
    IF qty IS NULL OR qty NOT BETWEEN 1 AND 1000 THEN RAISE EXCEPTION '수량을 확인해 주세요.'; END IF;
    SELECT * INTO prod FROM products WHERE id=(item->>'product_id')::uuid AND is_active;
    IF NOT FOUND OR (p_channel='b2b' AND (prod.channel='member' OR NOT prod.is_b2b_active))
      OR (p_channel<>'b2b' AND prod.channel='b2b') THEN RAISE EXCEPTION '판매 중인 상품을 확인해 주세요.'; END IF;
    base:= CASE p_channel WHEN 'b2b' THEN coalesce(prod.b2b_price,prod.club_price)
              WHEN 'guest' THEN prod.original_price ELSE prod.club_price END;
    add_price:=0; opt_label:=NULL; seen:=ARRAY[]::text[];
    selected:=item->'selected_options';
    IF jsonb_typeof(selected)='array' THEN
      FOR opt IN SELECT * FROM jsonb_array_elements(selected) LOOP
        IF opt->>'name' IS NULL OR opt->>'value' IS NULL OR (opt->>'name')=ANY(seen) THEN RAISE EXCEPTION '옵션 오류'; END IF;
        seen:=array_append(seen,opt->>'name');
        SELECT x INTO def FROM jsonb_array_elements(coalesce(prod.options,'[]'::jsonb)) x WHERE x->>'name'=opt->>'name' LIMIT 1;
        IF def IS NULL THEN RAISE EXCEPTION '옵션 오류'; END IF;
        SELECT x INTO val FROM jsonb_array_elements(def->'values') x WHERE x->>'label'=opt->>'value' LIMIT 1;
        IF val IS NULL THEN RAISE EXCEPTION '옵션 오류'; END IF;
        add_price:=add_price+coalesce((val->>'price_addition')::int,0);
        opt_label:=concat_ws(', ',opt_label,(opt->>'name')||': '||(opt->>'value'));
      END LOOP;
    END IF;
    IF base IS NULL OR base+add_price<0 THEN RAISE EXCEPTION '상품 가격 오류'; END IF;
    item_total:=item_total+(base+add_price)::bigint*qty;
    IF p_channel<>'guest' AND NOT coalesce(prod.use_default_shipping,false) THEN
      has_custom:=true;
      custom_fee:=greatest(custom_fee,coalesce(prod.shipping_fee,0));
      IF ship_type IS NULL AND prod.shipping_type IS NOT NULL AND prod.shipping_type<>'default' THEN ship_type:=prod.shipping_type; END IF;
    END IF;
    snapshots:=snapshots||jsonb_build_object('product_id',prod.id,
       'product_name',prod.name||CASE WHEN opt_label IS NULL THEN '' ELSE ' ('||opt_label||')' END,
       'product_image',CASE WHEN p_channel='b2b' THEN coalesce(prod.b2b_image_url,prod.image_url) ELSE prod.image_url END,
       'quantity',qty,'unit_price',base+add_price,'original_price',prod.original_price,'option_label',opt_label);
  END LOOP;
  IF item_total>=free_threshold OR (p_channel<>'guest' AND (coalesce(ship_type,default_type)='collect' OR p_combined)) THEN
    shipping:=0;
  ELSE
    shipping:= CASE WHEN has_custom AND custom_fee>0 THEN custom_fee ELSE default_fee END;
    IF p_address ~* '제주|서귀포|제주시' THEN shipping:=shipping+jeju_fee;
    ELSIF p_channel<>'guest' AND p_address ~* '울릉|독도|백령도|추자도|거문도|연평도|홍도|대마도|가거도|어청도|외도|초도|신도|모도|구곡도|가사도|나로도|안도|보라색도|장도|고사리도|소매물도|대매물도|하추자도|상추자도|비양도|우도|마라도|가파도|비양도|당사도|죽도|사승봉도|호도|국도|대도|소도|횡간도|단도|봉도|무월도|도담도|사선도|매화도|이월도|말도|원도|악어도|호암도|대장도|소장도|오리도|죽항도|당도|송도|화도|이도|구률도|갑선도|외양도|대야도|소야도|생연도|지도|무늬도|가덕도|거제도|진도|고군도|완도|노화도|보길도|청산도|소안도|영광|신지도|조도|완도|진도|고흥|여수|무안|신안|장흥|보성|해남|진도|완도|고군도|비금도|도화도|압해도|매화도|가사도|나로도|안도|보라색도' THEN shipping:=shipping+island_fee; END IF;
  END IF;
  IF shipping<0 OR item_total+shipping NOT BETWEEN 0 AND 2147483647 THEN RAISE EXCEPTION '주문 금액 오류'; END IF;
  RETURN jsonb_build_object('items',snapshots,'items_total',item_total,'shipping_fee',shipping,'total_amount',item_total+shipping);
END; $$;
REVOKE ALL ON FUNCTION public.payment_order_quote(jsonb,text,text,boolean) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.create_member_order_secure(p_items jsonb,p_shipping jsonb)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE profile_row record; q jsonb; o orders%ROWTYPE; item jsonb; ch text; method text; payid text; combined boolean; trial uuid;
BEGIN
  SELECT * INTO profile_row FROM profiles WHERE id=auth.uid();
  IF NOT FOUND THEN RAISE EXCEPTION '로그인이 필요합니다.'; END IF;
  ch:=coalesce(p_shipping->>'channel','member'); method:=coalesce(p_shipping->>'payment_method','manual');
  payid:=p_shipping->>'portone_payment_id';
  IF ch NOT IN ('member','b2b') OR method NOT IN ('card','manual') THEN RAISE EXCEPTION '주문 방식 오류'; END IF;
  IF ch='b2b' AND profile_row.b2b_status<>'approved' THEN RAISE EXCEPTION '사업자 승인이 필요합니다.'; END IF;
  IF ch='member' AND (profile_row.subscription_status<>'active' OR (profile_row.subscription_expires_at IS NOT NULL AND profile_row.subscription_expires_at<=now())) THEN RAISE EXCEPTION '멤버십 이용권이 필요합니다.'; END IF;
  IF coalesce(trim(p_shipping->>'recipient_name'),'')='' OR coalesce(trim(p_shipping->>'recipient_phone'),'')='' OR coalesce(trim(p_shipping->>'address'),'')='' THEN RAISE EXCEPTION '배송 정보 오류'; END IF;
  combined:=coalesce((p_shipping->>'combined_shipping')::boolean,false);
  IF combined THEN
    trial:=(p_shipping->>'trial_application_id')::uuid;
    IF NOT EXISTS(SELECT 1 FROM trial_applications WHERE id=trial AND user_id=auth.uid() AND status IN ('approved','shipped')) THEN RAISE EXCEPTION '합배송 신청을 확인해 주세요.'; END IF;
  END IF;
  IF method='card' THEN
    IF payid IS NULL OR payid !~ '^[A-Za-z0-9_-]{1,40}$' THEN RAISE EXCEPTION '결제번호 오류'; END IF;
    PERFORM pg_advisory_xact_lock(hashtextextended(payid,0));
    IF EXISTS(SELECT 1 FROM orders WHERE portone_payment_id=payid) OR EXISTS(SELECT 1 FROM guest_orders WHERE portone_payment_id=payid)
      OR EXISTS(SELECT 1 FROM subscription_payments WHERE portone_payment_id=payid) THEN RAISE EXCEPTION '이미 사용된 결제번호입니다.'; END IF;
  ELSE payid:=NULL; END IF;
  q:=payment_order_quote(p_items,ch,p_shipping->>'address',combined);
  IF method='card' AND (q->>'total_amount')::int<=0 THEN RAISE EXCEPTION '카드 결제 금액 오류'; END IF;
  INSERT INTO orders(user_id,total_amount,status,recipient_name,recipient_phone,address,address_detail,shipping_message,
    payment_method,portone_payment_id,shipping_fee,points_used,points_earned,combined_shipping,trial_application_id,channel,
    cash_receipt_requested,cash_receipt_type,cash_receipt_number,payment_prepared_secure)
  VALUES(auth.uid(),(q->>'total_amount')::int,'pending',p_shipping->>'recipient_name',p_shipping->>'recipient_phone',
    p_shipping->>'address',coalesce(p_shipping->>'address_detail',''),p_shipping->>'shipping_message',method,payid,
    (q->>'shipping_fee')::int,0,(q->>'items_total')::int/100,combined,trial,ch,
    method='manual' AND coalesce((p_shipping->>'cash_receipt_requested')::boolean,false),
    CASE WHEN method='manual' THEN p_shipping->>'cash_receipt_type' END,CASE WHEN method='manual' THEN p_shipping->>'cash_receipt_number' END,true)
  RETURNING * INTO o;
  FOR item IN SELECT * FROM jsonb_array_elements(q->'items') LOOP
    INSERT INTO order_items(order_id,product_id,product_name,product_image,quantity,unit_price,original_price)
    VALUES(o.id,(item->>'product_id')::uuid,item->>'product_name',item->>'product_image',(item->>'quantity')::int,(item->>'unit_price')::int,(item->>'original_price')::int);
  END LOOP;
  RETURN to_jsonb(o);
END; $$;
REVOKE ALL ON FUNCTION public.create_member_order_secure(jsonb,jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_member_order_secure(jsonb,jsonb) TO authenticated;

-- Preserve guest RPC signature. Server quote replaces browser-submitted price/shipping.
CREATE OR REPLACE FUNCTION public.create_guest_order(p_items jsonb,p_recipient_name text,p_recipient_phone text,p_guest_name text,p_guest_phone text,p_guest_email text,p_address text,p_address_detail text,p_shipping_message text,p_shipping_fee integer,p_payment_method text,p_payment_id text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE q jsonb; oid uuid;
BEGIN
  IF p_payment_method IS DISTINCT FROM 'card' OR p_payment_id IS NULL OR p_payment_id !~ '^[A-Za-z0-9_-]{1,40}$'
    OR coalesce(trim(p_recipient_name),'')='' OR coalesce(trim(p_recipient_phone),'')='' OR coalesce(trim(p_guest_name),'')=''
    OR coalesce(trim(p_guest_phone),'')='' OR coalesce(trim(p_address),'')='' THEN RAISE EXCEPTION '주문 정보 오류'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_payment_id,0));
  IF EXISTS(SELECT 1 FROM orders WHERE portone_payment_id=p_payment_id) OR EXISTS(SELECT 1 FROM guest_orders WHERE portone_payment_id=p_payment_id)
    OR EXISTS(SELECT 1 FROM subscription_payments WHERE portone_payment_id=p_payment_id) THEN RAISE EXCEPTION '이미 사용된 결제번호입니다.'; END IF;
  q:=payment_order_quote(p_items,'guest',p_address,false);
  IF (q->>'total_amount')::int<=0 THEN RAISE EXCEPTION '결제 금액 오류'; END IF;
  INSERT INTO guest_orders(user_id,total_amount,status,guest_name,guest_phone,guest_email,recipient_name,recipient_phone,address,address_detail,shipping_message,shipping_fee,payment_method,portone_payment_id,items,payment_prepared_secure)
  VALUES(NULL,(q->>'total_amount')::int,'pending',trim(p_guest_name),trim(p_guest_phone),nullif(trim(p_guest_email),''),trim(p_recipient_name),trim(p_recipient_phone),trim(p_address),p_address_detail,p_shipping_message,(q->>'shipping_fee')::int,'card',p_payment_id,q->'items',true) RETURNING id INTO oid;
  RETURN jsonb_build_object('order_id',oid,'total_amount',(q->>'total_amount')::int);
END; $$;
REVOKE ALL ON FUNCTION public.cancel_guest_order(uuid,text) FROM PUBLIC, anon, authenticated;

-- Finalize payment and membership together in one DB transaction, serialized by row locks.
CREATE OR REPLACE FUNCTION public.finalize_verified_card_payment(p_kind text,p_id uuid,p_payment_id text,p_amount integer)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=public AS $$
DECLARE r record; prof profiles%ROWTYPE; plan record; expires timestamptz;
BEGIN
  IF p_amount IS NULL OR p_amount<=0 THEN RAISE EXCEPTION 'Invalid amount'; END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended(p_payment_id,0));
  IF p_kind='subscription' THEN
    SELECT * INTO r FROM subscription_payments WHERE id=p_id AND portone_payment_id=p_payment_id AND payment_method='card' FOR UPDATE;
    IF NOT FOUND OR r.amount<>p_amount THEN RAISE EXCEPTION 'Payment mismatch'; END IF;
    SELECT * INTO prof FROM profiles WHERE id=r.user_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing profile'; END IF;
    IF r.status='paid' THEN RETURN jsonb_build_object('ok',true,'alreadyConfirmed',true,'expiresAt',prof.subscription_expires_at); END IF;
    IF r.status<>'pending' OR NOT r.payment_prepared_secure OR r.billing_period IS NULL OR r.billing_period NOT IN ('monthly','annual') THEN RAISE EXCEPTION 'Payment requires manual review'; END IF;
    SELECT * INTO plan FROM subscription_plans WHERE id=r.plan_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'Missing plan'; END IF;
    expires:=greatest(now(),coalesce(prof.subscription_expires_at,now())) + CASE WHEN r.billing_period='annual' THEN interval '1 year' ELSE interval '1 month' END;
    UPDATE profiles SET subscription_plan_id=plan.id,subscription_tier=plan.tier,subscription_status='active',
      subscription_started_at=now(),subscription_expires_at=expires,subscription_billing_period=r.billing_period WHERE id=r.user_id;
    UPDATE subscription_payments SET status='paid',confirmed_at=now(),error_message=NULL WHERE id=r.id;
    RETURN jsonb_build_object('ok',true,'expiresAt',expires);
  ELSIF p_kind='order' THEN
    SELECT * INTO r FROM orders WHERE id=p_id AND portone_payment_id=p_payment_id AND payment_method='card' FOR UPDATE;
    IF NOT FOUND OR r.total_amount<>p_amount THEN RAISE EXCEPTION 'Payment mismatch'; END IF;
    IF r.status IN ('paid','preparing','shipping_ready','shipping','shipped','delivered') THEN RETURN jsonb_build_object('ok',true,'alreadyConfirmed',true); END IF;
    IF r.status<>'pending' OR NOT r.payment_prepared_secure OR NOT EXISTS(SELECT 1 FROM order_items WHERE order_id=p_id) THEN RAISE EXCEPTION 'Order requires manual review'; END IF;
    UPDATE orders SET status='paid' WHERE id=p_id;
  ELSIF p_kind='guest' THEN
    SELECT * INTO r FROM guest_orders WHERE id=p_id AND portone_payment_id=p_payment_id AND payment_method='card' FOR UPDATE;
    IF NOT FOUND OR r.total_amount<>p_amount THEN RAISE EXCEPTION 'Payment mismatch'; END IF;
    IF r.status IN ('paid','preparing','shipped','delivered') THEN RETURN jsonb_build_object('ok',true,'alreadyConfirmed',true); END IF;
    IF r.status<>'pending' OR NOT r.payment_prepared_secure THEN RAISE EXCEPTION 'Order requires manual review'; END IF;
    UPDATE guest_orders SET status='paid',paid_at=now() WHERE id=p_id;
  ELSE RAISE EXCEPTION 'Unknown payment kind'; END IF;
  RETURN jsonb_build_object('ok',true);
END; $$;
REVOKE ALL ON FUNCTION public.finalize_verified_card_payment(text,uuid,text,integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.finalize_verified_card_payment(text,uuid,text,integer) TO service_role;
COMMIT;
