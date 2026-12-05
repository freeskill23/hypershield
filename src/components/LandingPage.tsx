import { ArrowRight, Building2, ShoppingBag } from 'lucide-react';
import { useState } from 'react';
import ShippingPolicy from './ShippingPolicy';

interface Props {
  onEnter: () => void;
  onEnterB2B: () => void;
}

export default function LandingPage({ onEnter, onEnterB2B }: Props) {
  const [showPolicy, setShowPolicy] = useState(false);

  if (showPolicy) {
    return <ShippingPolicy onBack={() => setShowPolicy(false)} />;
  }

  return (
    <div className="flex min-h-screen flex-col overflow-hidden bg-navy-950">
      <div className="relative flex flex-1 flex-col items-center justify-center overflow-hidden px-6 py-20">
        <div className="pointer-events-none absolute inset-0">
          <div className="absolute -top-32 -left-24 h-96 w-96 rounded-full bg-cyan/10 blur-3xl" />
          <div className="absolute top-1/3 -right-24 h-96 w-96 rounded-full bg-gold/10 blur-3xl" />
        </div>

        <div className="relative text-center">
          <div className="mb-2 text-sm font-medium uppercase tracking-[0.3em] text-slate-500">
            HYPERSHIELD
          </div>
          <h1 className="font-gothic text-3xl font-bold text-slate-800 md:text-4xl">
            하이퍼쉴드
          </h1>
          <p className="mt-3 text-sm text-slate-500">하이퍼쉴드 멤버쉽몰 또는 하이퍼쉴드 B2B 사업자몰을 선택해 주세요</p>

          <div className="mt-10 flex flex-col items-center justify-center gap-4 sm:flex-row">
            <button onClick={onEnter} className="btn-primary flex w-full items-center justify-center gap-2 px-8 py-4 text-base sm:w-auto">
              <ShoppingBag className="h-5 w-5" /> 멤버쉽몰 입장 <ArrowRight className="h-5 w-5" />
            </button>
            <button onClick={onEnterB2B} className="btn-ghost flex w-full items-center justify-center gap-2 px-8 py-4 text-base sm:w-auto">
              <Building2 className="h-5 w-5" /> 사업자몰 입장 <ArrowRight className="h-5 w-5" />
            </button>
          </div>
          <p className="mx-auto mt-8 max-w-xl text-xs leading-relaxed text-slate-500">
            하이퍼쉴드 멤버쉽은 회원을 위한 쇼핑몰이며, 하이퍼쉴드 사업자몰은 승인된 사업자를 위한 B2B 전용 쇼핑몰입니다.
          </p>
        </div>
      </div>

      <footer className="border-t border-navy-700 px-6 py-6 text-center text-xs text-slate-600 md:px-8">
        <div className="mx-auto max-w-3xl space-y-2 leading-relaxed">
          <p>제이피지 대표자 : 김진수</p>
          <p>사업자등록번호 : 132-18-80228</p>
          <p>주소 : 경기도 포천시 내촌면 금강로 2480-47</p>
          <p>연락처 : 031-535-1799</p>
        </div>
        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2">
          <button
            onClick={() => setShowPolicy(true)}
            className="underline decoration-slate-400 underline-offset-2 transition hover:text-cyan"
          >
            배송 및 교환/환불 안내
          </button>
          <span>© {new Date().getFullYear()} Hypershield · 하이퍼쉴드</span>
        </div>
      </footer>
    </div>
  );
}
