/*
# 비회원 상품 열람 허용

1. 변경 사항
- products 테이블에 anon(비회원) SELECT 정책 추가: 홈 진입 시 로그인 없이 상품 리스트를
  보고 일반 판매가로 구매할 수 있도록 함. 쓰기 권한은 관리자 전용 정책으로 유지.
- products에 anon SELECT GRANT 추가.
2. 보안
- 상품 정보(이름/가격/이미지)는 공개 판매 정보이므로 비회원 열람을 허용.
- 주문/회원 정보는 여전히 인증 필요.
*/

DROP POLICY IF EXISTS "select_products_anon" ON products;
CREATE POLICY "select_products_anon" ON products FOR SELECT
  TO anon USING (true);

GRANT SELECT ON products TO anon;
