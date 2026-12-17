/*
# b2b-documents 버킷 게스트 공개 열람 정책 제거

1. 원인
   - storage의 b2b_docs_guest_select 정책이 guest-% 폴더의 모든 파일을
     익명(anon) 방문자에게 공개하고 있어, 다른 비회원이 첨부한
     사업자등록증 이미지를 경로만 알면 열람할 수 있었음.
   - 게스트 등록증 미리보기는 브라우저 로컬 URL로 표시되므로 이 정책은
     기능상 불필요. 관리자/본인 열람은 b2b_docs_select_own_or_admin 정책으로 유지.
2. 변경
   - b2b_docs_guest_select 정책만 삭제. 업로드(b2b_docs_guest_insert),
     회원 업로드/열람, 관리자 열람 정책은 그대로 유지.
3. 데이터 영향
   - 저장된 파일 변경·삭제 없음. 열람 권한만 축소.
*/

DROP POLICY IF EXISTS "b2b_docs_guest_select" ON storage.objects;
