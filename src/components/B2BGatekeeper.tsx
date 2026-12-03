import { useState } from 'react';
import {
  Building2, Mail, KeyRound, ArrowRight, Loader2, FileText, Upload, AlertCircle, CheckCircle2, Clock,
} from 'lucide-react';
import { useAuth } from '../lib/auth';
import { submitB2BApplication } from '../lib/data';
import { supabase, isSupabaseConfigured } from '../lib/supabase';
import { translateAuthError } from '../lib/format';

const SAVED_B2B_EMAIL_KEY = 'hypershield_b2b_saved_email';

export default function B2BGatekeeper() {
  const { signIn, signUp, error } = useAuth();
  const [mode, setMode] = useState<'login' | 'signup'>('login');
  const [busy, setBusy] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [email, setEmail] = useState(() => localStorage.getItem(SAVED_B2B_EMAIL_KEY) ?? '');
  const [rememberEmail, setRememberEmail] = useState(() => Boolean(localStorage.getItem(SAVED_B2B_EMAIL_KEY)));
  const [password, setPassword] = useState('');
  const [passwordConfirm, setPasswordConfirm] = useState('');
  const [fullName, setFullName] = useState('');
  const [companyName, setCompanyName] = useState('');
  const [businessNumber, setBusinessNumber] = useState('');
  const [representativeName, setRepresentativeName] = useState('');
  const [licenseFile, setLicenseFile] = useState<File | null>(null);
  const [licenseUploading, setLicenseUploading] = useState(false);
  const [submitted, setSubmitted] = useState(false);

  const shownError = localError || error;

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setLocalError(null);
    try {
      if (rememberEmail) localStorage.setItem(SAVED_B2B_EMAIL_KEY, email.trim());
      else localStorage.removeItem(SAVED_B2B_EMAIL_KEY);
      await signIn({ email: email.trim(), password });
    } catch (err: any) {
      setLocalError(translateAuthError(err.message) || '로그인 실패');
    } finally {
      setBusy(false);
    }
  }

  async function handleSignup(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true);
    setLocalError(null);
    if (!fullName.trim()) { setLocalError('이름을 입력해 주세요.'); setBusy(false); return; }
    if (!companyName.trim()) { setLocalError('상호명을 입력해 주세요.'); setBusy(false); return; }
    if (!licenseFile) { setLocalError('사업자등록증 파일을 첨부해 주세요.'); setBusy(false); return; }
    if (password !== passwordConfirm) { setLocalError('비밀번호가 일치하지 않습니다.'); setBusy(false); return; }
    try {
      await signUp({
        email: email.trim(),
        password,
        full_name: fullName.trim(),
        cafe_nickname: '',
        cafe_membership: 'none',
        b2b_company_name: companyName.trim(),
      });

      if (!supabase || !isSupabaseConfigured) throw new Error('서비스를 사용할 수 없습니다.');
      const { data: userData, error: userError } = await supabase.auth.getUser();
      if (userError || !userData.user) throw new Error('로그인 정보를 확인할 수 없습니다.');

      setLicenseUploading(true);
      const ext = licenseFile.name.split('.').pop()?.toLowerCase() || 'jpg';
      const path = `${userData.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
      const { error: uploadError } = await supabase.storage
        .from('b2b-documents')
        .upload(path, licenseFile, { contentType: licenseFile.type, upsert: false });
      setLicenseUploading(false);
      if (uploadError) throw new Error('사업자등록증 업로드에 실패했습니다. 다시 시도해 주세요.');

      const result = await submitB2BApplication({
        companyName: companyName.trim(),
        businessNumber: businessNumber.trim(),
        representativeName: representativeName.trim(),
        licensePath: path,
      });
      if (!result.ok) throw new Error(result.error ?? '신청 접수에 실패했습니다.');
      setSubmitted(true);
    } catch (err: any) {
      setLocalError(err?.message || '가입 실패');
    } finally {
      setBusy(false);
      setLicenseUploading(false);
    }
  }

  if (submitted) {
    return (
      <div className="grid min-h-screen place-items-center bg-navy-950 px-6">
        <div className="card-surface w-full max-w-md p-8 text-center">
          <div className="mx-auto mb-4 grid h-14 w-14 place-items-center rounded-xl bg-green-500/10">
            <CheckCircle2 className="h-7 w-7 text-green-500" />
          </div>
          <h1 className="font-gothic text-xl font-bold text-slate-800">사업자몰 신청 접수 완료</h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-400">
            사업자등록증 확인 후 관리자 승인을 진행합니다.
            <br />
            승인이 완료되면 사업자몰에 입장할 수 있습니다.
          </p>
          <div className="mt-5 rounded-lg border border-navy-700 bg-navy-900/50 p-4 text-left text-sm">
            <div className="flex items-center justify-between">
              <span className="text-slate-500">상호명</span>
              <span className="font-medium text-slate-800">{companyName.trim()}</span>
            </div>
            <div className="mt-2 flex items-center justify-between">
              <span className="text-slate-500">상태</span>
              <span className="rounded-full border border-gold/40 bg-gold/5 px-2 py-0.5 text-xs font-medium text-gold-light">
                승인 대기
              </span>
            </div>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="relative min-h-screen overflow-hidden bg-navy-950">
      <div className="pointer-events-none absolute inset-0">
        <div className="absolute -top-32 -left-24 h-96 w-96 rounded-full bg-cyan/10 blur-3xl" />
        <div className="absolute bottom-0 right-0 h-72 w-72 rounded-full bg-gold/10 blur-3xl" />
      </div>

      <div className="relative z-10 flex min-h-screen flex-col">
        <header className="relative flex items-center justify-center px-6 py-6 md:px-12">
          <div className="text-center">
            <div className="font-gothic text-xs font-medium uppercase tracking-[0.3em] text-slate-500">HYPERSHIELD</div>
            <div className="font-gothic text-lg font-bold tracking-tight text-slate-800">하이퍼쉴드 사업자몰</div>
          </div>
          <div className="absolute right-6 hidden items-center gap-2 text-xs text-slate-500 md:flex md:right-12">
            <Building2 className="h-3.5 w-3.5 text-cyan" />
            <span>B2B 전용몰</span>
          </div>
        </header>

        <main className="flex flex-1 flex-col items-center justify-center px-6 pb-16 md:px-12">
          <div className="w-full max-w-md animate-fadeIn">
            <div className="mb-8 text-center">
              <div className="mx-auto mb-5 inline-flex items-center gap-2 rounded-full border border-cyan/30 bg-cyan/5 px-4 py-1.5 text-xs font-medium text-cyan">
                <Building2 className="h-3.5 w-3.5" />
                사업자등록증 승인 후 이용
              </div>
              <h1 className="font-gothic text-2xl font-bold leading-snug text-slate-800">
                사업자 전용 B2B 쇼핑몰
              </h1>
              <p className="mt-3 text-sm leading-relaxed text-slate-500">
                사업자등록증 인증 후 별도 구독 없이 바로 구매할 수 있습니다.
              </p>
            </div>

            <div className="card-surface p-6">
              <div className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => { setMode('login'); setLocalError(null); }}
                  className={`rounded-md py-2 text-sm font-medium transition ${
                    mode === 'login' ? 'bg-cyan text-white shadow-glow' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  로그인
                </button>
                <button
                  type="button"
                  onClick={() => { setMode('signup'); setLocalError(null); }}
                  className={`rounded-md py-2 text-sm font-medium transition ${
                    mode === 'signup' ? 'bg-gold text-white shadow-gold' : 'text-slate-500 hover:text-slate-700'
                  }`}
                >
                  사업자 등록
                </button>
              </div>

              {shownError && (
                <div className="mb-4 flex items-start gap-2 rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2.5 text-xs text-red-400">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{shownError}</span>
                </div>
              )}

              {mode === 'login' ? (
                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">이메일</label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com" autoComplete="username" className="input-field pl-10" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">비밀번호</label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input type="password" required value={password} onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••" autoComplete="current-password" className="input-field pl-10" />
                    </div>
                  </div>
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <label className="flex cursor-pointer items-center gap-2 text-slate-500">
                      <input
                        type="checkbox"
                        checked={rememberEmail}
                        onChange={(e) => setRememberEmail(e.target.checked)}
                        className="h-4 w-4 rounded border-slate-300 accent-cyan"
                      />
                      아이디 저장
                    </label>
                    <span className="text-slate-400">비밀번호는 브라우저에 안전하게 저장할 수 있습니다.</span>
                  </div>
                  <button type="submit" disabled={busy} className="btn-primary w-full">
                    {busy ? '로그인 중...' : <>입장하기 <ArrowRight className="h-4 w-4" /></>}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleSignup} className="space-y-4">
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">이름</label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input required value={fullName} onChange={(e) => setFullName(e.target.value)}
                        placeholder="홍길동" className="input-field pl-10" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">상호명 *</label>
                    <div className="relative">
                      <Building2 className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input required value={companyName} onChange={(e) => setCompanyName(e.target.value)}
                        placeholder="상호명을 입력해 주세요" className="input-field pl-10" />
                    </div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-500">사업자등록번호 (선택)</label>
                      <input value={businessNumber} onChange={(e) => setBusinessNumber(e.target.value)}
                        placeholder="000-00-00000" className="input-field" />
                    </div>
                    <div>
                      <label className="mb-1.5 block text-xs font-medium text-slate-500">대표자명 (선택)</label>
                      <input value={representativeName} onChange={(e) => setRepresentativeName(e.target.value)}
                        placeholder="대표자 성함" className="input-field" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">사업자등록증 첨부 *</label>
                    <input
                      type="file"
                      accept="image/*,application/pdf"
                      onChange={(e) => setLicenseFile(e.target.files?.[0] ?? null)}
                      className="hidden"
                      id="b2b-license-input"
                    />
                    <button
                      type="button"
                      onClick={() => document.getElementById('b2b-license-input')?.click()}
                      className="flex w-full items-center gap-3 rounded-lg border-2 border-dashed border-navy-700 px-4 py-4 text-left transition hover:border-cyan"
                    >
                      <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-navy-800">
                        {licenseUploading ? (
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
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">이메일</label>
                    <div className="relative">
                      <Mail className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input type="email" required value={email} onChange={(e) => setEmail(e.target.value)}
                        placeholder="you@example.com" className="input-field pl-10" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">비밀번호</label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input type="password" required minLength={6} value={password} onChange={(e) => setPassword(e.target.value)}
                        placeholder="6자 이상" autoComplete="new-password" className="input-field pl-10" />
                    </div>
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-medium text-slate-500">비밀번호 확인</label>
                    <div className="relative">
                      <KeyRound className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                      <input type="password" required minLength={6} value={passwordConfirm} onChange={(e) => setPasswordConfirm(e.target.value)}
                        placeholder="비밀번호 재입력" autoComplete="new-password" className="input-field pl-10" />
                    </div>
                    {passwordConfirm.length > 0 && password !== passwordConfirm && (
                      <p className="mt-1 text-xs text-red-500">비밀번호가 일치하지 않습니다.</p>
                    )}
                    {passwordConfirm.length > 0 && password === passwordConfirm && (
                      <p className="mt-1 text-xs text-green-500">비밀번호가 일치합니다.</p>
                    )}
                  </div>

                  <div className="flex items-start gap-2 rounded-lg bg-navy-900/50 px-3 py-2.5 text-xs text-slate-500">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
                    <span>
                      첨부된 사업자등록증은 승인 심사 목적으로만 사용되며, 관리자만 열람할 수 있습니다.
                    </span>
                  </div>

                  <button type="submit" disabled={busy} className="btn-gold w-full">
                    {busy ? (
                      <><Loader2 className="h-4 w-4 animate-spin" /> {licenseUploading ? '사업자등록증 업로드 중...' : '접수 중...'}</>
                    ) : (
                      <><Upload className="h-4 w-4" /> 가입하고 신청하기 <ArrowRight className="h-4 w-4" /></>
                    )}
                  </button>
                </form>
              )}
            </div>

            <div className="mt-4 flex items-start justify-center gap-2 text-center text-xs text-slate-500">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-gold" />
              <p>승인 완료 후 이용할 수 있습니다.</p>
            </div>
          </div>
        </main>

        <footer className="px-6 pb-6 text-center text-xs text-slate-600 md:px-12">
          © {new Date().getFullYear()} Hypershield · 하이퍼쉴드 사업자몰
        </footer>
      </div>
    </div>
  );
}
