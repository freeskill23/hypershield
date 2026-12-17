import { useState } from 'react';
import { Camera, Loader2, Check, ShieldCheck, ArrowRight, Upload, X, Building2 } from 'lucide-react';
import { Profile } from '../lib/types';
import { verifyGroupBuyBusiness, applyB2BFromGroupBuy } from '../lib/groupBuy';
import { supabase } from '../lib/supabase';

export interface BizVerifyResult {
  guestToken?: string | null;
  ntsStatus?: 'verified' | 'failed' | 'manual';
  alreadyApproved?: boolean;
}

interface Props {
  groupBuyId: string;
  profile: Profile | null;
  onVerified: (result: BizVerifyResult, message?: string) => void;
  onCancel: () => void;
}

interface ExtractedInfo {
  businessNumber: string;
  companyName: string;
  representativeName: string;
  openedAt: string;
}

// 사업자등록번호 10자리 체크섬
function isValidBusinessNumber(no: string): boolean {
  const digits = no.replace(/\D/g, '');
  if (digits.length !== 10) return false;
  const w = [1, 3, 7, 1, 1, 7, 1, 3, 5];
  let sum = 0;
  for (let i = 0; i < 9; i++) sum += Number(digits[i]) * w[i];
  const check = (10 - ((sum + Math.floor((Number(digits[8]) * 5) / 10)) % 10)) % 10;
  return check === Number(digits[9]);
}

export default function GroupBuyBizVerify({ groupBuyId, profile, onVerified, onCancel }: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<ExtractedInfo | null>(null);
  const [verified, setVerified] = useState<'pending' | 'verified' | 'manual' | 'failed'>('pending');
  const [ntsMessage, setNtsMessage] = useState<string | null>(null);
  const [guestToken, setGuestToken] = useState<string | null>(null);
  const [licensePath, setLicensePath] = useState<string | null>(null);
  const [showUpgradePopup, setShowUpgradePopup] = useState(false);
  const [upgradeBusy, setUpgradeBusy] = useState(false);

  const isMember = !!profile;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0] ?? null;
    if (!f) return;
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(f.type)) {
      setError('JPG, PNG, WebP 이미지만 첨부할 수 있습니다.');
      return;
    }
    if (f.size > 5 * 1024 * 1024) {
      setError('파일 크기는 5MB 이하로 첨부해 주세요.');
      return;
    }
    setError(null);
    setFile(f);
    setPreview(URL.createObjectURL(f));
    setInfo(null);
  };

  const handleVerify = async () => {
    if (!file) { setError('사업자등록증 사진을 첨부해 주세요.'); return; }
    setVerifying(true);
    setError(null);
    try {
      // 1. 등록증 업로드 (비공개 버킷, 게스트/회원 폴더 구분)
      setUploading(true);
      const ext = file.name.split('.').pop()?.toLowerCase() || 'jpg';
      const folder = isMember ? profile!.id : `guest-${groupBuyId.slice(0, 8)}-${Date.now()}`;
      const path = `${folder}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: uploadError } = await supabase!.storage.from('b2b-documents').upload(path, file, {
        contentType: file.type, upsert: false,
      });
      setUploading(false);
      if (uploadError) throw new Error('사업자등록증 업로드에 실패했습니다. 다시 시도해 주세요.');
      setLicensePath(path);

      // 2. 사업자 확인 요청 (엣지 함수: 형식검증 + 국세청 상태조회)
      //    OCR은 무료 공공 API가 없어 등록증 사진 저장 + 사용자 직접 입력/확인 방식.
      const result = await verifyGroupBuyBusiness({
        groupBuyId,
        businessNumber: info?.businessNumber ?? '',
        companyName: info?.companyName ?? '',
        representativeName: info?.representativeName ?? '',
        openedAt: info?.openedAt ?? '',
        licensePath: path,
        ocrStatus: 'manual_input',
      });
      if (!result.ok) throw new Error(result.error ?? '사업자 확인에 실패했습니다.');

      setGuestToken(result.guestToken ?? null);
      setNtsMessage(result.message ?? null);
      if (result.alreadyApproved || result.ntsStatus === 'verified') {
        setVerified('verified');
        setShowUpgradePopup(isMember && profile?.b2b_status !== 'approved');
        if (!isMember || profile?.b2b_status === 'approved') {
          onVerified({ guestToken: result.guestToken, ntsStatus: 'verified', alreadyApproved: result.alreadyApproved },
            '사업자 확인이 완료되었습니다. 아래에서 결제를 진행해 주세요.');
        }
      } else if (result.ntsStatus === 'failed') {
        setVerified('failed');
      } else {
        // manual — 서류 제출 완료 (국세청 자동 확인 미완료, 구매는 즉시 가능)
        setVerified('manual');
      }
    } catch (e: any) {
      setError(e.message ?? '사업자 확인 중 문제가 발생했습니다.');
    } finally {
      setVerifying(false);
      setUploading(false);
    }
  };

  const handleUpgradeYes = async () => {
    if (!info || !profile) return;
    setUpgradeBusy(true);
    try {
      const result = await applyB2BFromGroupBuy({
        companyName: info.companyName,
        businessNumber: info.businessNumber,
        representativeName: info.representativeName,
        licensePath,
        marketingAgreed: true,
      });
      if (!result.ok) throw new Error(result.error ?? '사업자회원 등록 신청에 실패했습니다.');
      setShowUpgradePopup(false);
      onVerified({ guestToken, ntsStatus: 'verified' },
        '사업자회원 등록 신청이 접수되었습니다. 이번 공동구매는 지금 바로 구매하실 수 있습니다.');
    } catch (e: any) {
      setError(e.message ?? '사업자회원 등록 신청 중 문제가 발생했습니다.');
      setShowUpgradePopup(false);
    } finally {
      setUpgradeBusy(false);
    }
  };

  const handleUpgradeNo = () => {
    setShowUpgradePopup(false);
    onVerified({ guestToken, ntsStatus: 'verified' }, '사업자 확인이 완료되었습니다. 이번 공동구매만 이용하실 수 있습니다.');
  };

  if (verified === 'verified' || verified === 'manual') {
    return (
      <div className="card-surface space-y-4 p-5">
        <div className="flex items-center gap-2 font-bold text-slate-800">
          <ShieldCheck className={`h-5 w-5 ${verified === 'verified' ? 'text-green-500' : 'text-cyan'}`} />
          {verified === 'verified' ? '사업자 확인 완료' : '서류 제출 완료'}
        </div>
        {ntsMessage && <p className="text-sm text-slate-600">{ntsMessage}</p>}
        <button
          onClick={() => onVerified({ guestToken, ntsStatus: verified },
            verified === 'verified'
              ? '사업자 확인이 완료되었습니다. 아래에서 결제를 진행해 주세요.'
              : '서류 제출이 완료되어 이 공동구매에 참여하실 수 있습니다. 아래에서 결제를 진행해 주세요.')}
          className="btn-gold flex w-full items-center justify-center gap-2 py-3"
        >
          <Check className="h-4 w-4" /> 공동구매 결제로 이동
        </button>
      </div>
    );
  }

  return (
    <div className="card-surface space-y-4 p-5">
      <div className="flex items-center justify-between">
        <h2 className="flex items-center gap-2 font-bold text-slate-800">
          <Building2 className="h-5 w-5 text-cyan" /> 사업자 확인
        </h2>
        <button onClick={onCancel} className="btn-ghost px-2 py-1.5 text-xs">취소</button>
      </div>
      <p className="text-sm text-slate-500">
        사업자 공동구매는 사업자 확인 후 구매할 수 있습니다. 등록증 사진을 첨부하고 사업자 정보를 확인·수정해 주세요.
        원본은 공개되지 않는 안전한 저장소에 보관되며 본인과 관리자만 접근할 수 있습니다.
      </p>

      <input
        type="file"
        accept="image/jpeg,image/png,image/webp"
        capture="environment"
        onChange={handleFileChange}
        className="hidden"
        id="gb-license-input"
      />
      <button
        type="button"
        onClick={() => document.getElementById('gb-license-input')?.click()}
        className="flex w-full items-center gap-3 rounded-lg border-2 border-dashed border-navy-700 px-4 py-4 text-left transition hover:border-cyan"
      >
        {preview ? (
          <img src={preview} alt="등록증 미리보기" className="h-14 w-20 rounded object-cover" />
        ) : (
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy-800">
            <Camera className="h-5 w-5 text-slate-500" />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <div className="text-sm font-medium text-slate-800">
            {file ? file.name : '사진 촬영 또는 파일 선택'}
          </div>
          <div className="text-xs text-slate-500">
            {file ? '첨부 완료 — 클릭하여 다시 선택' : '휴대폰 사진 촬영 또는 JPG·PNG·WebP 첨부 (5MB 이하)'}
          </div>
        </div>
        <Upload className="h-4 w-4 shrink-0 text-slate-500" />
      </button>

      {error && <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-500">{error}</div>}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-500">사업자등록번호 (10자리)</label>
          <input
            value={info?.businessNumber ?? ''}
            onChange={(e) => setInfo({ ...(info ?? { businessNumber: '', companyName: '', representativeName: '', openedAt: '' }), businessNumber: e.target.value })}
            placeholder="예: 1321880228"
            className="input-field"
            inputMode="numeric"
          />
          {info?.businessNumber && !isValidBusinessNumber(info.businessNumber) && (
            <p className="mt-1 text-xs text-red-500">10자리 사업자등록번호 형식이 올바르지 않습니다.</p>
          )}
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">상호명</label>
          <input
            value={info?.companyName ?? ''}
            onChange={(e) => setInfo({ ...(info ?? { businessNumber: '', companyName: '', representativeName: '', openedAt: '' }), companyName: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">대표자명</label>
          <input
            value={info?.representativeName ?? ''}
            onChange={(e) => setInfo({ ...(info ?? { businessNumber: '', companyName: '', representativeName: '', openedAt: '' }), representativeName: e.target.value })}
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">개업일자 (선택)</label>
          <input
            type="date"
            value={info?.openedAt ?? ''}
            onChange={(e) => setInfo({ ...(info ?? { businessNumber: '', companyName: '', representativeName: '', openedAt: '' }), openedAt: e.target.value })}
            className="input-field"
          />
        </div>
      </div>

      <p className="text-xs text-slate-400">
        사진에서 인식이 어려운 경우 위 칸에 직접 입력해 주세요. 입력한 정보로 국세청 영업 상태를 확인합니다.
      </p>

      <button
        onClick={handleVerify}
        disabled={verifying || uploading || !file || !info?.businessNumber || !info?.companyName}
        className="btn-gold flex w-full items-center justify-center gap-2 py-3"
      >
        {verifying || uploading
          ? <><Loader2 className="h-4 w-4 animate-spin" /> {uploading ? '등록증 업로드 중...' : '국세청 확인 중...'}</>
          : <><ShieldCheck className="h-4 w-4" /> 확인하고 구매 권한 받기</>}
      </button>
      {verified === 'failed' && (
        <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-500">
          {ntsMessage ?? '국세청에서 확인되지 않는 사업자입니다.'}
          <button onClick={() => { setVerified('pending'); setInfo(null); setFile(null); setPreview(null); }} className="ml-2 underline">
            재촬영/재입력
          </button>
        </div>
      )}

      {/* 사업자회원 전환 유도 팝업 */}
      {showUpgradePopup && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4" onClick={() => {}}>
          <div className="card-surface w-full max-w-md space-y-4 p-6" onClick={(e) => e.stopPropagation()}>
            <button onClick={handleUpgradeNo} className="absolute right-3 top-3 text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
            <h3 className="font-gothic text-lg font-bold text-slate-800">사업자회원으로 가입하시겠습니까?</h3>
            <p className="text-sm leading-relaxed text-slate-600">
              향후 하이퍼쉴드의 사업자 전용 이벤트와 공동구매 소식을 받아보시려면 사업자회원으로 가입해 주세요.
              입력하신 사업자 정보로 등록 신청이 자동 작성됩니다.
            </p>
            {error && <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-3 text-sm text-red-500">{error}</div>}
            <div className="flex flex-col gap-2">
              <button onClick={handleUpgradeYes} disabled={upgradeBusy} className="btn-gold flex items-center justify-center gap-2 py-3">
                {upgradeBusy ? <><Loader2 className="h-4 w-4 animate-spin" /> 신청 중...</> : <><ArrowRight className="h-4 w-4" /> 네, 가입하겠습니다</>}
              </button>
              <button onClick={handleUpgradeNo} className="btn-ghost py-3 text-sm">
                아니오, 이번 공동구매만 이용하겠습니다
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
