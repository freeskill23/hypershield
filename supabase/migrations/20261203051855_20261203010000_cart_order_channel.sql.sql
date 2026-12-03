/*
# 장바구니/주문에 몰(채널) 구분 추가

1. Modified Tables
- `cart_items`
  - `channel` text NOT NULL DEFAULT 'member' (member = 멤버쉽몰, b2b = B2B 사업자몰).
    멤버쉽몰 장바구니와 B2B몰 장바구니를 분리해 가격이 섞이지 않게 한다.
- `orders`
  - `channel` text NOT NULL DEFAULT 'member': 주문이 어느 몰에서 발생했는지 기록 (관리자 주문 관리 표시용).

2. Data
- 기존 장바구니/주문은 모두 멤버쉽몰('member')로 표기.
*/

ALTER TABLE public.cart_items ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'member'
  CHECK (channel IN ('member','b2b'));
ALTER TABLE public.orders ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'member'
  CHECK (channel IN ('member','b2b'));
