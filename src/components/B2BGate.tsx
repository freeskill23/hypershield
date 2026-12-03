import { useEffect, useRef, useState } from 'react';
import {
  Building2, FileText, Upload, Loader2, CheckCircle2, Clock, XCircle, ArrowRight, ArrowLeft, AlertCircle,
} from 'lucide-react';
import { Profile, B2BApplication, B2BApplicationStatus } from '../lib/types';
import { submitB2BApplication } from '../lib/data';
import { supabase, isSupabaseConfigured } from '../lib/supabase';

interface Props {
  profile: Profile;
  application: B2BApplication | null;
  onRefresh: () => void;
  onBack: () => void;
}

const statusLabels: Record<B2BApplicationStatus, { label: string; cls: string }> = {
  pending: { label: '승인 대기', cls: 'border-gold/40 text-gold-light bg-gold/5' },
  approved: { label: '승인 완료', cls: 'border-green-500/40 text-green-400 bg-green-500/5' },
  rejected: { label: '반려', cls: 'border-red-500/40 text-red-400 bg-red-500/5' },
};

export default function B2BGate({ profile, application, onRefresh, onBack }: Props) {
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    onRefresh();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [profile.id]);

  const [companyName, setCompanyName] = useState(profile.b2b_company_name ?? '');
  const [businessNumber, setBusinessNumber] = useState('');
  const [representativeName, setRepresentativeName] = useState('');
  const [licenseFile, setLicenseFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const currentStatus: B2BApplicationStatus | null =
    application?.status ??
    (profile.b2b_status === 'requested'
      ? 'pending'
      : profile.b2b_status === 'approved'
        ? 'approved'
        : profile.b2b_status === 'rejected'
          ? 'rejected'
          : null);
  const canReapply = currentStatus === null || (currentStatus === 'rejected' && application !== null);

  async function uploadLicense(): Promise<string | null> {
    if (!licenseFile || !supabase || !isSupabaseConfigured) return null;
    const ext = licenseFile.name.split('.').pop()?.toLowerCase() || 'jpg';
    const path = `${profile.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error: uploadError } = await supabase.storage
      .from('b2b-documents')
      .upload(path, licenseFile, { contentType: licenseFile.type, upsert: false });
    if (uploadError) throw uploadError;
    return path;
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!companyName.trim()) { setError('상호명을 입력해 주세요.'); return; }
    if (!licenseFile) { setError('사업자등록증 파일을 첨부해 주세요.'); return; }
    setBusy(true);
    setError(null);
    try {
      setUploading(true);
      const path = await uploadLicense();
      setUploading(false);
      if (!path) { setError('파일 업로드에 실패했습니다. 다시 시도해 주세요.'); return; }
      const result = await submitB2BApplication({
        companyName: companyName.trim(),
        businessNumber: businessNumber.trim(),
        representativeName: representativeName.trim(),
        licensePath: path,
      });
      if (!result.ok) { setError(result.error ?? '신청에 실패했습니다.'); return; }
      setDone(true);
      onRefresh();
    } catch (e: any) {
      setUploading(false);
      setError(e.message || '신청 중 오류가 발생했습니다.');
    } finally {
      setBusy(false);
    }
  }

  if (done || (currentStatus === 'pending' && !canReapply)) {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">
          <ArrowLeft className="h-4 w-4" /> 멤버쉽몰로 돌아가기
        </button>
        <div className="card-surface p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-xl bg-gold/10">
            <Clock className="h-7 w-7 text-gold" />
          </div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">B2B 사업자몰 입점 신청 접수</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            사업자등록증 확인 후 관리자 승인을 진행합니다.
            <br />
            승인이 완료되면 사업자몰에 입장할 수 있습니다.
          </p>
          {application ? (
            <div className="mt-5 rounded-lg border border-navy-700 bg-navy-900/50 p-4 text-left text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">상호명</span>
                <span className="font-medium text-slate-800">{application.company_name}</span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-slate-500">신청일</span>
                <span className="text-slate-800">
                  {new Date(application.created_at).toLocaleDateString('ko-KR')}
                </span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-slate-500">상태</span>
                <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${statusLabels[application.status].cls}`}>
                  {statusLabels[application.status].label}
                </span>
              </div>
            </div>
          ) : (
            <div className="mt-5 rounded-lg border border-navy-700 bg-navy-900/50 p-4 text-left text-sm">
              <div className="flex items-center justify-between">
                <span className="text-slate-500">상호명</span>
                <span className="font-medium text-slate-800">{profile.b2b_company_name ?? '—'}</span>
              </div>
              <div className="mt-2 flex items-center justify-between">
                <span className="text-slate-500">상태</span>
                <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${statusLabels.pending.cls}`}>
                  승인 대기
                </span>
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (currentStatus === 'approved') {
    return (
      <div className="mx-auto max-w-lg space-y-4">
        <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">
          <ArrowLeft className="h-4 w-4" /> 돌아가기
        </button>
        <div className="card-surface p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-xl bg-green-500/10">
            <CheckCircle2 className="h-7 w-7 text-green-500" />
          </div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">B2B 사업자몰 승인 완료</h1>
          <p className="mt-3 text-sm text-slate-400">
            {profile.b2b_company_name ? `${profile.b2b_company_name} · ` : ''}
            사업자몰 이용이 승인되었습니다.
          </p>
          <button onClick={onBack} className="btn-primary mt-6 px-6 py-3 text-sm">
            사업자몰 입장하기 <ArrowRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-lg space-y-4">
      <button onClick={onBack} className="btn-ghost px-3 py-2 text-sm">
        <ArrowLeft className="h-4 w-4" /> 멤버쉽몰로 돌아가기
      </button>

      <div className="card-surface relative overflow-hidden p-6 text-center">
        <div className="pointer-events-none absolute -right-12 -top-12 h-40 w-40 rounded-full bg-cyan/10 blur-3xl" />
        <div className="relative">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-xl bg-cyan/10">
            <Building2 className="h-7 w-7 text-cyan" />
          </div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">B2B 사업자몰 입점 신청</h1>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            사업자등록증을 첨부해 신청해 주세요.
            <br />
            관리자 승인 후 사업자몰을 이용할 수 있습니다.
          </p>
        </div>
      </div>

      {currentStatus === 'rejected' && application && (
        <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-400">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>
            이전 신청이 반려되었습니다{application?.reject_reason ? ` (사유: ${application.reject_reason})` : ''}. 다시 신청해 주세요.
          </span>
        </div>
      )}

      <form onSubmit={handleSubmit} className="card-surface space-y-4 p-6">
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">상호명 *</label>
          <input
            required
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            placeholder="상호명을 입력해 주세요"
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">사업자등록번호 (선택)</label>
          <input
            value={businessNumber}
            onChange={(e) => setBusinessNumber(e.target.value)}
            placeholder="000-00-00000"
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">대표자명 (선택)</label>
          <input
            value={representativeName}
            onChange={(e) => setRepresentativeName(e.target.value)}
            placeholder="대표자 성함"
            className="input-field"
          />
        </div>
        <div>
          <label className="mb-1.5 block text-xs font-medium text-slate-500">사업자등록증 첨부 *</label>
          <input
            ref={inputRef}
            type="file"
            accept="image/*,application/pdf"
            onChange={(e) => setLicenseFile(e.target.files?.[0] ?? null)}
            className="hidden"
          />
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            className="flex w-full items-center gap-3 rounded-lg border-2 border-dashed border-navy-700 px-4 py-4 text-left transition hover:border-cyan"
          >
            <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy-800">
              {uploading ? (
                <Loader2 className="h-5 w-5 animate-spin text-cyan" />
              ) : (
                <FileText className="h-5 w-5 text-slate-500" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-sm font-medium text-slate-800">
                {licenseFile ? licenseFile.name : '파일 선택 (이미지 또는 PDF, 5MB 이하)'}
              </div>
              <div className="text-xs text-slate-500">
                {licenseFile ? '첨부 완료 — 클릭하여 다시 선택' : '사업자등록증 사진 또는 PDF를 첨부해 주세요'}
              </div>
            </div>
            <Upload className="h-4 w-4 shrink-0 text-slate-500" />
          </button>
        </div>

        <div className="flex items-start gap-2 rounded-lg bg-navy-900/50 px-3 py-2.5 text-xs text-slate-500">
          <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
          <span>
            첨부된 사업자등록증은 승인 심사 목적으로만 사용되며, 관리자만 열람할 수 있습니다.
          </span>
        </div>

        {error && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs text-red-400">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <button type="submit" disabled={busy} className="btn-primary w-full">
          {busy ? (
            <><Loader2 className="h-4 w-4 animate-spin" /> {uploading ? '업로드 중...' : '접수 중...'}</>
          ) : (
            <><Upload className="h-4 w-4" /> 입점 신청하기</>
          )}
        </button>
      </form>
    </div>
  );
}
