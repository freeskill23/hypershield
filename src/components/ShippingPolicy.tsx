import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { fetchPublicSettings } from '../lib/data';

type Props = {
  onBack: () => void;
};

export const DEFAULT_SHIPPING_POLICY_HTML = `
<h2>배송 안내</h2>
<ul>
  <li>배송 방법: 택배 ( CJ대한통운 / 우체국 택배 중 선택 발송 )</li>
  <li>지역에 따라 택배사 지정이 변경될 수 있습니다.</li>
  <li>배송 비용: 기본 3,000원 ( 50,000원 이상 구매 시 무료 )</li>
  <li>제주 및 도서산간 지역은 추가 배송비가 부과될 수 있습니다.</li>
  <li>평일 오후 2시 이전 주문 시 당일 출고, 이후 주문은 다음날 출고됩니다. ( 주말 및 공휴일 제외 )</li>
  <li>출고 준비는 결제 및 상품 재고 확인 후 영업일 기준 1~3일이 소요됩니다.</li>
  <li>현물 상품의 경우 배송 상황에 따라 지연이 발생할 수 있으며, 지연 시 쇼핑몰 게시판 및 주문자에게 개별 안내드립니다.</li>
</ul>
<h3>주문 취소 / 배송 전 변경</h3>
<ul>
  <li>상품이 출고되기 전까지는 주문 취소 및 배송지 변경이 가능합니다.</li>
  <li>마이페이지 &gt; 주문내역에서 취소 신청이 가능하며, 관리자 확인 후 처리됩니다.</li>
  <li>출고 이후에는 배송 완료 후 반품 신청으로 처리됩니다.</li>
</ul>
<h2>반품 / 교환 신청 기간</h2>
<ul>
  <li>상품 수령일로부터 7일 이내에 신청 가능합니다. ( 변심 반품 포함 )</li>
  <li>상품 수령일로부터 3개월 이내, 또는 변질·파손 등의 사실을 안 날로부터 30일 이내의 경우 제품 결함으로 인한 반품/교환이 가능합니다.</li>
</ul>
<h2>반품 / 교환이 가능한 경우</h2>
<ul>
  <li>제품 수령 후 7일 이내의 변심 반품 ( 재판매 가능 상태, 택 제거 등 개봉 및 사용 흔적이 없는 경우 )</li>
  <li>파손 / 누유 / 부족 등 명백한 제품 불량이 있는 경우</li>
  <li>표시 광고와 다르거나 계약 내용과 다르게 이행된 경우</li>
  <li>오배송 된 경우</li>
</ul>
<h2>반품 / 교환이 불가한 경우</h2>
<ul>
  <li>고객의 부주의로 인한 상품 훼손 ( 파손, 스크래치, 사용 및 개봉 흔적 등 )</li>
  <li>택 제거 또는 상품 라벨 및 씰 훼손으로 재판매가 불가능한 상태인 경우</li>
  <li>사용 후 상품 가치가 현저히 감소한 경우</li>
  <li>구성품 누락 / 이너박스 분실 / 동봉된 증정품 누락 상태의 반품</li>
  <li>신속히 출고 되는 주문 건 ( 주문 제작 상품 등 )</li>
  <li>고객 주문 정보가 잘못 입력되어 배송이 지연되거나 반송 된 경우</li>
  <li>시간 경과로 재판매가 곤란할 정도로 상품 가치가 현저히 감소한 경우</li>
</ul>
<h2>환불 안내</h2>
<ul>
  <li>반품 상품 입고 및 검수 완료 후 결제 수단으로 환불 처리됩니다.</li>
  <li>카드 결제 : 카드사 승인 취소 처리 ( 카드사별 영업일 기준 3~7일 내 반영 )</li>
  <li>무통장 입금 : 고객이 등록한 환불 계좌로 입금 처리 ( 영업일 기준 3~5일 내 )</li>
  <li>배송비 부담 : 단순 변심 및 고객 사유의 경우 고객 부담 ( 왕복 배송비 ) / 제품 불량 및 오배송의 경우 쇼핑몰 부담</li>
  <li>무료배송 혜택 적용 주문의 반품 시, 왕복 배송비가 차감될 수 있습니다.</li>
</ul>
<h2>반품 / 교환 신청 방법</h2>
<ul>
  <li>마이페이지 &gt; 주문내역에서 해당 주문의 취소/교환 신청을 통해 접수해주세요.</li>
  <li>신청 접수 후 관리자 확인 순으로 처리되며, 처리 현황은 마이페이지에서 확인 가능합니다.</li>
  <li>기타 문의는 하단의 사업자 정보에 기재된 연락처로 연락 바랍니다.</li>
</ul>
`;

export default function ShippingPolicy({ onBack }: Props) {
  const [html, setHtml] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetchPublicSettings(['shipping_policy_html']).then((m) => {
      if (!cancelled) setHtml(m.get('shipping_policy_html') ?? null);
    });
    return () => { cancelled = true; };
  }, []);

  const policyHtml = html && html.trim() !== '' ? html : DEFAULT_SHIPPING_POLICY_HTML;

  return (
    <div className="min-h-screen bg-navy-950">
      <header className="sticky top-0 z-40 border-b border-navy-700 bg-white/80 backdrop-blur-md">
        <div className="mx-auto flex max-w-3xl items-center gap-3 px-5 py-3 md:px-8">
          <button onClick={onBack} className="flex items-center gap-1.5 text-sm font-medium text-slate-500 transition hover:text-cyan">
            <ArrowLeft className="h-4 w-4" /> 돌아가기
          </button>
          <div className="font-gothic text-base font-bold tracking-tight text-slate-800">하이퍼쉴드</div>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-5 py-8 md:px-8 md:py-12">
        <h1 className="mb-2 font-gothic text-2xl font-bold tracking-tight text-slate-900 md:text-3xl">
          배송 및 교환/환불 안내
        </h1>
        <p className="mb-8 text-sm leading-relaxed text-slate-500">
          하이퍼쉴드 쇼핑몰의 배송, 교환 및 환불 처리에 대한 안내입니다.
        </p>

        <div
          className="post-content card-surface p-6 text-sm leading-relaxed text-slate-700 md:p-8"
          dangerouslySetInnerHTML={{ __html: policyHtml }}
        />

        <div className="mt-10 rounded-2xl border border-navy-700 bg-navy-900 p-6 text-sm leading-relaxed text-slate-400 md:p-8">
          <p className="font-bold text-slate-200">제이피지</p>
          <p>대표자 : 김진수 · 사업자등록번호 : 132-18-80228</p>
          <p>주소 : 경기도 포천시 내촌면 금강로 2480-47 · 연락처 : 031-535-1799</p>
        </div>
      </main>
    </div>
  );
}
