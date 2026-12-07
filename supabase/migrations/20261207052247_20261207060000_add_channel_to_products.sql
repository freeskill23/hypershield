/*
# Add mall channel to products (separate membership mall and B2B mall catalogs)

1. New Columns
- `products.channel` (text, NOT NULL, default 'both') — which mall the product belongs to.
  - 'member': 멤버쉽몰 전용 상품. 사업자몰에는 노출되지 않습니다.
  - 'b2b': 사업자몰 전용 상품. 멤버쉽몰에는 노출되지 않습니다.
  - 'both': 두 몰 모두에 속하는 상품 (기존 상품 호환용 기본값).

2. Existing Data
- All existing products are set to 'both', so nothing disappears from either mall after this change.

3. Behavior
- New products registered from the 일반 상품관리 screen get channel 'member' (멤버쉽몰 only).
- New products registered from the B2B 상품관리 screen get channel 'b2b' (사업자몰 only).

4. Security
- No new table or policy is introduced.
- Existing administrator-only product write policies continue to protect this new field.
- Existing product read and write grants remain unchanged.

5. Important Notes
- This migration does not remove or rename any existing column and does not delete product data.
*/

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS channel text NOT NULL DEFAULT 'both';
