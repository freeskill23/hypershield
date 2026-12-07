/*
# Add independent B2B product image

1. New Columns
- `products.b2b_image_url` (text, nullable) — B2B 사업자몰에서 사용할 대표 이미지 URL. 멤버쉽몰의 `image_url`과 별도로 관리합니다.

2. Existing Data
- Existing products copy their current membership image into `b2b_image_url` once, so the B2B mall keeps displaying the same image immediately after this change.
- Future changes to either image field do not overwrite the other field.

3. Security
- No new table or policy is introduced.
- The existing administrator-only product write policies continue to protect this new field.
- Existing product read and write grants remain unchanged.

4. Important Notes
- A null B2B image can still fall back to the membership image in the application for newly created or incomplete records.
- This migration does not remove or rename any existing column and does not delete product data.
*/

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS b2b_image_url text;

UPDATE public.products
SET b2b_image_url = image_url
WHERE b2b_image_url IS NULL
  AND image_url IS NOT NULL;
