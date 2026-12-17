import { useEffect, useMemo, useState } from 'react';
import {
  Upload, Plus, Search, Copy, Check, ExternalLink, Pencil, Trash2,
  Loader2, Instagram, FileText, X, Users,
} from 'lucide-react';
import { computeGroupBuyStatus, groupBuyStatusLabel, useGroupBuys } from '../lib/groupBuy';
import { formatKRW } from '../lib/format';
import {
  OutreachCompany, OutreachStatus, OUTREACH_STATUSES,
  parseOutreachCsv, uploadOutreachCompanies, createOutreachCompany,
  updateOutreachCompany, deleteOutreachCompany, normalizeInstagramUsername,
  DEFAULT_OUTREACH_TEMPLATE,
} from '../lib/adminOutreach';

const statusBadgeCls: Record<OutreachStatus, string> = {
  '미연락': 'border-slate-600 text-slate-400 bg-slate-700/20',
  '연락 완료': 'border-cyan/40 text-cyan bg-cyan/5',
  '답변 수신': 'border-gold/40 text-gold-light bg-gold/5',
  '구매 완료': 'border-green-500/40 text-green-400 bg-green-500/5',
  '연락 제외': 'border-red-500/40 text-red-400 bg-red-500/5',
};

type EditForm = {
  company_name: string; region: string; industry: string;
  instagram_username: string; instagram_url: string; memo: string;
};

const emptyEdit: EditForm = { company_name: '', region: '', industry: '', instagram_username: '', instagram_url: '', memo: '' };

export default function AdminOutreach() {  const { items: groupBuys } = useGroupBuys(true);
  const [companies, setCompanies] = useState<OutreachCompany[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  // filters
  const [fRegion, setFRegion] = useState('');
  const [fIndustry, setFIndustry] = useState('');
  const [fSearch, setSearch] = useState('');
  const [fStatus, setFStatus] = useState<'' | OutreachStatus>('');

  // csv upload
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvResult, setCsvResult] = useState<string | null>(null);

  // inline edit
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editForm, setEditForm] = useState<EditForm>(emptyEdit);
  const [rowBusy, setRowBusy] = useState(false);

  // create form
  const [showCreate, setShowCreate] = useState(false);
  const [createForm, setCreateForm] = useState<EditForm>(emptyEdit);
  const [createStatus, setCreateStatus] = useState<OutreachStatus>('미연락');
  const [createBusy, setCreateBusy] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // promo
  const [selectedGbId, setSelectedGbId] = useState<string>('');
  const [promoText, setPromoText] = useState('');
  const [promoSaved, setPromoSaved] = useState<string | null>(null);
  const [copiedAll, setCopiedAll] = useState(false);

  const load = async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const mod = await import('../lib/adminSupabase');
      if (!mod.isAdminSupabaseConfigured || !mod.adminSupabase) { setCompanies([]); return; }
      const { data, error } = await mod.adminSupabase
        .from('outreach_companies')
        .select('*')
        .order('created_at', { ascending: false });
      if (error) throw error;
      setCompanies((data as OutreachCompany[]) ?? []);
    } catch (e: any) {
      console.error('outreach load error', e);
      setLoadError('업체 목록을 불러오지 못했습니다.');
      setCompanies([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const regions = useMemo(() => Array.from(new Set(companies.map((c) => c.region).filter(Boolean))).sort(), [companies]);
  const industries = useMemo(() => Array.from(new Set(companies.map((c) => c.industry).filter(Boolean))).sort(), [companies]);

  const filtered = useMemo(() => {
    const q = fSearch.trim().toLowerCase();
    return companies.filter((c) => {
      if (fRegion && c.region !== fRegion) return false;
      if (fIndustry && c.industry !== fIndustry) return false;
      if (fStatus && c.contact_status !== fStatus) return false;
      if (q && !(
        c.company_name.toLowerCase().includes(q) ||
        c.instagram_username.toLowerCase().includes(q)
      )) return false;
      return true;
    });
  }, [companies, fRegion, fIndustry, fStatus, fSearch]);

  const selectedGb = groupBuys.find((g) => g.id === selectedGbId) ?? null;
  const activeGroupBuys = useMemo(
    () => groupBuys.filter((g) => g.buy_type === 'b2b' && !g.is_ended && computeGroupBuyStatus(g) === 'active'),
    [groupBuys],
  );

  const handleCsvFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setCsvBusy(true);
    setCsvResult(null);
    try {
      const text = await file.text();
      const rows = parseOutreachCsv(text);
      if (rows.length === 0) {
        setCsvResult('CSV에서 등록 가능한 행을 찾지 못했습니다. 헤더에 업체명, 지역, 업종, 인스타그램 아이디 열이 필요합니다.');
        return;
      }
      const res = await uploadOutreachCompanies(rows);
      if (res.error) { setCsvResult(res.error); return; }
      setCsvResult(`업로드 완료: 신규 ${res.added}건 등록, 중복 ${res.skipped}건 유지(상태·메모 보존)`);
      await load();
    } catch (err: any) {
      setCsvResult(`CSV 읽기 실패: ${err?.message ?? '알 수 없는 오류'}`);
    } finally {
      setCsvBusy(false);
      e.target.value = '';
    }
  };

  const openEdit = (c: OutreachCompany) => {
    setEditingId(c.id);
    setEditForm({
      company_name: c.company_name, region: c.region, industry: c.industry,
      instagram_username: c.instagram_username, instagram_url: c.instagram_url ?? '', memo: c.memo ?? '',
    });
  };

  const saveEdit = async () => {
    if (!editingId || rowBusy) return;
    setRowBusy(true);
    const res = await updateOutreachCompany(editingId, {
      company_name: editForm.company_name.trim(),
      region: editForm.region.trim(),
      industry: editForm.industry.trim(),
      instagram_username: normalizeInstagramUsername(editForm.instagram_username),
      instagram_url: editForm.instagram_url.trim() || null,
      memo: editForm.memo.trim() || null,
    });
    setRowBusy(false);
    if (!res.ok) { alert(res.error); return; }
    setEditingId(null);
    await load();
  };

  const handleDelete = async (c: OutreachCompany) => {
    if (!confirm(`"${c.company_name}" 업체를 삭제하시겠습니까?`)) return;
    const res = await deleteOutreachCompany(c.id);
    if (!res.ok) { alert(res.error); return; }
    await load();
  };

  const changeStatus = async (c: OutreachCompany, status: OutreachStatus) => {
    if (c.contact_status === status) return;
    const res = await updateOutreachCompany(c.id, { contact_status: status });
    if (!res.ok) { alert(res.error); return; }
    await load();
  };

  const handleCreate = async () => {
    if (createBusy) return;
    if (!createForm.company_name.trim() || !createForm.instagram_username.trim()) {
      setCreateError('업체명과 인스타그램 아이디는 필수입니다.');
      return;
    }
    setCreateBusy(true);
    setCreateError(null);
    const res = await createOutreachCompany({
      company_name: createForm.company_name.trim(),
      region: createForm.region.trim(),
      industry: createForm.industry.trim(),
      instagram_username: normalizeInstagramUsername(createForm.instagram_username),
      instagram_url: createForm.instagram_url.trim() || null,
      contact_status: createStatus,
      memo: createForm.memo.trim() || null,
    });
    setCreateBusy(false);
    if (!res.ok) { setCreateError(res.error ?? '등록에 실패했습니다.'); return; }
    setShowCreate(false);
    setCreateForm(emptyEdit);
    setCreateStatus('미연락');
    await load();
  };

  const handleSavePromo = () => {
    if (!promoText.trim()) return;
    setPromoSaved(promoText);
  };

  const buildPromo = (companyName: string) => {
    if (!selectedGb || !promoSaved) return '';
    const url = `${window.location.origin}${window.location.pathname}#group-buy/${selectedGb.share_slug}`;
    return promoSaved
      .split('{업체명}').join(companyName)
      .split('{공동구매명}').join(selectedGb.title)
      .split('{URL}').join(url)
      .split('{가격}').join(formatKRW(selectedGb.group_price));
  };

  const copyFullPromo = async () => {
    if (!selectedGb || !promoSaved || filtered.length === 0) return;
    const text = filtered
      .filter((c) => c.contact_status !== '연락 제외')
      .map((c) => buildPromo(c.company_name))
      .join('\n\n———\n\n');
    try {
      await navigator.clipboard.writeText(text);
      setCopiedAll(true);
      setTimeout(() => setCopiedAll(false), 2000);
    } catch {}
  };

  const copyRowPromo = async (c: OutreachCompany) => {
    const text = promoSaved ? buildPromo(c.company_name) : DEFAULT_OUTREACH_TEMPLATE.split('{업체명}').join(c.company_name);
    try { await navigator.clipboard.writeText(text); } catch {}
  };

  const shareUrl = selectedGb ? `${window.location.origin}${window.location.pathname}#group-buy/${selectedGb.share_slug}` : '';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-gothic text-lg font-semibold text-slate-800">업체 영업관리</h2>
        <div className="flex items-center gap-2">
          <label className="btn-gold inline-flex cursor-pointer items-center gap-1.5 px-3 py-2 text-sm">
            {csvBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
            CSV 업로드
            <input type="file" accept=".csv,text/csv" className="hidden" onChange={handleCsvFile} disabled={csvBusy} />
          </label>
          <button onClick={() => setShowCreate(true)} className="btn-ghost inline-flex items-center gap-1.5 px-3 py-2 text-sm">
            <Plus className="h-4 w-4" /> 개별 등록
          </button>
        </div>
      </div>

      {csvResult && (
        <div className="card-surface flex items-start justify-between gap-3 p-3 text-sm text-slate-600">
          <span>{csvResult}</span>
          <button onClick={() => setCsvResult(null)} className="text-slate-400 hover:text-slate-600"><X className="h-4 w-4" /></button>
        </div>
      )}

      {/* 공동구매 홍보 관리 */}
      <div className="card-surface space-y-3 p-4">
        <h3 className="flex items-center gap-2 font-bold text-slate-800">
          <Users className="h-4 w-4 text-gold-light" /> 공동구매 홍보 관리
        </h3>
        <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">진행 중인 사업자 공동구매</label>
            <select
              value={selectedGbId}
              onChange={(e) => { setSelectedGbId(e.target.value); setPromoSaved(null); setPromoText(''); }}
              className="input-field"
            >
              <option value="">공동구매 선택</option>
              {activeGroupBuys.map((g) => (
                <option key={g.id} value={g.id}>
                  {groupBuyStatusLabel[computeGroupBuyStatus(g)]} · {g.title} · {formatKRW(g.group_price)}
                </option>
              ))}
            </select>
            {selectedGb && (
              <p className="mt-1 break-all text-xs text-slate-400">공유 URL: {shareUrl}</p>
            )}
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-500">
              홍보 문구 (변수: {'{업체명}'} {'{공동구매명}'} {'{URL}'} {'{가격}'})
            </label>
            <textarea
              value={promoText}
              onChange={(e) => setPromoText(e.target.value)}
              className="input-field min-h-20"
              placeholder={DEFAULT_OUTREACH_TEMPLATE}
              disabled={!selectedGb}
            />
          </div>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={handleSavePromo} disabled={!selectedGb || !promoText.trim()} className="btn-gold inline-flex items-center gap-1.5 px-3 py-2 text-sm">
            <Check className="h-4 w-4" /> 문구 저장
          </button>
          <button onClick={copyFullPromo} disabled={!selectedGb || !promoSaved || filtered.length === 0} className="btn-ghost inline-flex items-center gap-1.5 px-3 py-2 text-sm">
            {copiedAll ? <Check className="h-4 w-4 text-cyan" /> : <Copy className="h-4 w-4" />}
            {copiedAll ? '복사됨' : `업체별 문구 일괄 복사 (${filtered.filter((c) => c.contact_status !== '연락 제외').length}건)`}
          </button>
        </div>
        {!promoSaved && selectedGb && (
          <p className="text-xs text-slate-400">문구 저장 후 목록의 &quot;안내 문구 복사&quot; 버튼으로 업체명·URL이 채워진 문구를 복사할 수 있습니다.</p>
        )}
      </div>

      {/* 필터 */}
      <div className="card-surface grid grid-cols-1 gap-3 p-4 md:grid-cols-4">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">지역</label>
          <select value={fRegion} onChange={(e) => setFRegion(e.target.value)} className="input-field">
            <option value="">전체</option>
            {regions.map((r) => <option key={r} value={r}>{r}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">업종</label>
          <select value={fIndustry} onChange={(e) => setFIndustry(e.target.value)} className="input-field">
            <option value="">전체</option>
            {industries.map((i) => <option key={i} value={i}>{i}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">연락 상태</label>
          <select value={fStatus} onChange={(e) => setFStatus(e.target.value as any)} className="input-field">
            <option value="">전체</option>
            {OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-500">업체명 / 인스타 아이디</label>
          <div className="relative">
            <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
            <input value={fSearch} onChange={(e) => setSearch(e.target.value)} className="input-field pl-8" placeholder="검색" />
          </div>
        </div>
      </div>

      {loading ? (
        <div className="card-surface grid place-items-center py-12">
          <Loader2 className="h-6 w-6 animate-spin text-slate-500" />
        </div>
      ) : loadError ? (
        <div className="card-surface grid place-items-center py-12 text-sm text-red-400">{loadError}</div>
      ) : filtered.length === 0 ? (
        <div className="card-surface grid place-items-center py-12 text-sm text-slate-500">
          {companies.length === 0 ? 'CSV 업로드 또는 개별 등록으로 업체를 추가해 주세요.' : '필터 조건에 맞는 업체가 없습니다.'}
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((c) => (
            <div key={c.id} className="card-surface p-3">
              {editingId === c.id ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                    <input value={editForm.company_name} onChange={(e) => setEditForm({ ...editForm, company_name: e.target.value })} className="input-field" placeholder="업체명" />
                    <input value={editForm.region} onChange={(e) => setEditForm({ ...editForm, region: e.target.value })} className="input-field" placeholder="지역" />
                    <input value={editForm.industry} onChange={(e) => setEditForm({ ...editForm, industry: e.target.value })} className="input-field" placeholder="업종" />
                    <input value={editForm.instagram_username} onChange={(e) => setEditForm({ ...editForm, instagram_username: e.target.value })} className="input-field" placeholder="인스타그램 아이디" />
                    <input value={editForm.instagram_url} onChange={(e) => setEditForm({ ...editForm, instagram_url: e.target.value })} className="input-field md:col-span-2" placeholder="인스타그램 URL" />
                  </div>
                  <textarea value={editForm.memo} onChange={(e) => setEditForm({ ...editForm, memo: e.target.value })} className="input-field min-h-16" placeholder="메모" />
                  <div className="flex gap-2">
                    <button onClick={saveEdit} disabled={rowBusy} className="btn-gold inline-flex items-center gap-1 px-3 py-1.5 text-xs">
                      {rowBusy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} 저장
                    </button>
                    <button onClick={() => setEditingId(null)} className="btn-ghost px-3 py-1.5 text-xs">취소</button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col gap-2 md:flex-row md:items-center">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-bold text-slate-800">{c.company_name}</span>
                      <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${statusBadgeCls[c.contact_status] ?? statusBadgeCls['미연락']}`}>
                        {c.contact_status}
                      </span>
                    </div>
                    <p className="mt-0.5 text-xs text-slate-500">
                      {[c.region, c.industry].filter(Boolean).join(' · ')}
                      {c.memo ? ` · ${c.memo}` : ''}
                    </p>
                    <p className="flex items-center gap-1 text-xs text-slate-400">
                      <Instagram className="h-3 w-3" /> @{c.instagram_username}
                    </p>
                  </div>
                  <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                    <select
                      value={c.contact_status}
                      onChange={(e) => changeStatus(c, e.target.value as OutreachStatus)}
                      className="input-field h-8 w-28 text-xs"
                      title="연락 상태 변경"
                    >
                      {OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                    </select>
                    <a
                      href={c.instagram_url?.trim() ? c.instagram_url : `https://instagram.com/${c.instagram_username}`}
                      target="_blank" rel="noreferrer"
                      className="btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs"
                    >
                      <ExternalLink className="h-3.5 w-3.5" /> 인스타그램 열기
                    </a>
                    <button onClick={() => copyRowPromo(c)} className="btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs" title="안내 문구 복사">
                      <FileText className="h-3.5 w-3.5" /> 안내 문구 복사
                    </button>
                    <button onClick={() => openEdit(c)} className="btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs">
                      <Pencil className="h-3.5 w-3.5" /> 메모/수정
                    </button>
                    <button onClick={() => handleDelete(c)} className="inline-flex items-center gap-1 rounded-md border border-red-500/40 px-2 py-1.5 text-xs text-red-400 transition hover:bg-red-500/10">
                      <Trash2 className="h-3.5 w-3.5" /> 삭제
                    </button>
                  </div>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {/* 개별 등록 모달 */}
      {showCreate && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/50 p-4">
          <div className="card-surface w-full max-w-lg space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h3 className="font-bold text-slate-800">업체 개별 등록</h3>
              <button onClick={() => setShowCreate(false)} className="text-slate-400 hover:text-slate-600"><X className="h-5 w-5" /></button>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">업체명 *</label>
                <input value={createForm.company_name} onChange={(e) => setCreateForm({ ...createForm, company_name: e.target.value })} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">인스타그램 아이디 *</label>
                <input value={createForm.instagram_username} onChange={(e) => setCreateForm({ ...createForm, instagram_username: e.target.value })} className="input-field" placeholder="@제외" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">지역</label>
                <input value={createForm.region} onChange={(e) => setCreateForm({ ...createForm, region: e.target.value })} className="input-field" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">업종</label>
                <input value={createForm.industry} onChange={(e) => setCreateForm({ ...createForm, industry: e.target.value })} className="input-field" />
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">인스타그램 URL</label>
                <input value={createForm.instagram_url} onChange={(e) => setCreateForm({ ...createForm, instagram_url: e.target.value })} className="input-field" placeholder="비우면 아이디로 자동 생성" />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-500">연락 상태</label>
                <select value={createStatus} onChange={(e) => setCreateStatus(e.target.value as OutreachStatus)} className="input-field">
                  {OUTREACH_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
              <div className="md:col-span-2">
                <label className="mb-1 block text-xs font-medium text-slate-500">메모</label>
                <textarea value={createForm.memo} onChange={(e) => setCreateForm({ ...createForm, memo: e.target.value })} className="input-field min-h-16" />
              </div>
            </div>
            {createError && <div className="rounded-lg border border-red-500/40 bg-red-500/5 p-2 text-sm text-red-500">{createError}</div>}
            <div className="flex gap-2">
              <button onClick={handleCreate} disabled={createBusy} className="btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-sm">
                {createBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />} 등록
              </button>
              <button onClick={() => setShowCreate(false)} className="btn-ghost px-4 py-2 text-sm">취소</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
