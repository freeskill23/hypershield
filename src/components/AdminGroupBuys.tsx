import { useEffect, useState } from 'react';
import { Plus, Copy, Check, ExternalLink, Power, Loader2 } from 'lucide-react';
import { Product, GroupBuy, GroupBuyType } from '../lib/types';
import { formatKRW, formatDateTime } from '../lib/format';
import { createGroupBuy, updateGroupBuy, endGroupBuy, computeGroupBuyStatus, groupBuyStatusLabel, useGroupBuys, getLastGroupBuyError } from '../lib/groupBuy';
import ImageUpload from './ImageUpload';

interface Props {
  products: Product[];
  refresh: () => void;
}

interface GBForm {
  title: string;
  buy_type: GroupBuyType;
  detail_html: string;
  product_id: string;
  group_price: string;
  original_price: string;
  total_quantity: string;
  per_person_limit: string;
  starts_at: string;
  ends_at: string;
  shipping_fee: string;
  is_visible: boolean;
}

const emptyForm: GBForm = {
  title: '', buy_type: 'member', detail_html: '', product_id: '', group_price: '',
  original_price: '', total_quantity: '', per_person_limit: '', starts_at: '', ends_at: '',
  shipping_fee: '0', is_visible: true,
};

function toLocalInputValue(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function AdminGroupBuys({ products, refresh }: Props) {
  const { items: groupBuys, refresh: refreshBuys } = useGroupBuys(true);
  const [showForm, setShowForm] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<GBForm>(emptyForm);
  const [busy, setBusy] = useState(false);
  const [copiedSlug, setCopiedSlug] = useState<string | null>(null);

  useEffect(() => { refreshBuys(); }, []);

  const openCreate = () => { setEditId(null); setForm(emptyForm); setShowForm(true); };
  const openEdit = (gb: GroupBuy) => {
    setEditId(gb.id);
    setForm({
      title: gb.title,
      buy_type: gb.buy_type,
      detail_html: gb.detail_html ?? '',
      product_id: gb.product_id ?? '',
      group_price: String(gb.group_price),
      original_price: String(gb.original_price),
      total_quantity: String(gb.total_quantity),
      per_person_limit: gb.per_person_limit ? String(gb.per_person_limit) : '',
      starts_at: toLocalInputValue(gb.starts_at),
      ends_at: toLocalInputValue(gb.ends_at),
      shipping_fee: String(gb.shipping_fee),
      is_visible: gb.is_visible,
    });
    setShowForm(true);
  };

  const handleSubmit = async () => {
    if (busy) return;
    if (!form.title.trim() || !form.group_price || !form.starts_at || !form.ends_at || !form.product_id) {
      alert('제목, 상품, 공동구매 가격, 시작/종료일시는 필수입니다.');
      return;
    }
    setBusy(true);
    const product = products.find((p) => p.id === form.product_id);
    const payload: Partial<GroupBuy> = {
      title: form.title.trim(),
      buy_type: form.buy_type,
      detail_html: form.detail_html || null,
      product_id: form.product_id,
      product_name: product?.name ?? null,
      image_url: product?.image_url ?? null,
      original_price: parseInt(form.original_price || '0', 10) || product?.original_price || 0,
      group_price: parseInt(form.group_price, 10),
      total_quantity: parseInt(form.total_quantity || '0', 10) || 0,
      per_person_limit: form.per_person_limit ? parseInt(form.per_person_limit, 10) : null,
      starts_at: new Date(form.starts_at).toISOString(),
      ends_at: new Date(form.ends_at).toISOString(),
      shipping_fee: parseInt(form.shipping_fee || '0', 10) || 0,
      is_visible: form.is_visible,
    };
    let result: GroupBuy | null = null;
    let submitError: string | null = null;
    if (editId) {
      await updateGroupBuy(editId, payload);
    } else {
      result = await createGroupBuy(payload);
      if (!result) submitError = getLastGroupBuyError();
    }
    if (!editId && !result) { alert(`공동구매 등록에 실패했습니다.${submitError ? `\n(${submitError})` : ''}`); setBusy(false); return; }
    setBusy(false);
    setShowForm(false);
    refreshBuys();
    refresh();
  };

  const handleEnd = async (gb: GroupBuy) => {
    if (!confirm(`"${gb.title}" 공동구매를 조기 종료하시겠습니까? 종료 후 추가 구매가 차단됩니다.`)) return;
    await endGroupBuy(gb.id);
    refreshBuys();
  };

  const copyShareUrl = async (slug: string) => {
    const url = `${window.location.origin}${window.location.pathname}#group-buy/${slug}`;
    try { await navigator.clipboard.writeText(url); setCopiedSlug(slug); setTimeout(() => setCopiedSlug(null), 2000); } catch {}
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-bold text-slate-800">공동구매 관리</h2>
        <button onClick={openCreate} className="btn-gold inline-flex items-center gap-1.5 px-3 py-2 text-sm">
          <Plus className="h-4 w-4" /> 공동구매 등록
        </button>
      </div>

      {showForm && (
        <div className="card-surface space-y-3 p-4">
          <h3 className="font-bold text-slate-800">{editId ? '공동구매 수정' : '공동구매 등록'}</h3>
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">유형</label>
              <select value={form.buy_type} onChange={(e) => setForm({ ...form, buy_type: e.target.value as GroupBuyType })} className="input-field">
                <option value="member">일반회원 공동구매 (비회원 포함)</option>
                <option value="b2b">사업자 공동구매</option>
              </select>
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">연결 상품 *</label>
              <select value={form.product_id} onChange={(e) => setForm({ ...form, product_id: e.target.value })} className="input-field">
                <option value="">상품 선택</option>
                {products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-500">제목 *</label>
              <input value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} className="input-field" placeholder="공동구매 제목" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">공동구매 가격 *</label>
              <input type="number" value={form.group_price} onChange={(e) => setForm({ ...form, group_price: e.target.value })} className="input-field" placeholder="예: 18000" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">원가 (할인율 표시용)</label>
              <input type="number" value={form.original_price} onChange={(e) => setForm({ ...form, original_price: e.target.value })} className="input-field" placeholder="비우면 상품 원가 사용" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">판매 수량 (0 = 무제한)</label>
              <input type="number" value={form.total_quantity} onChange={(e) => setForm({ ...form, total_quantity: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">1인당 구매 제한 (선택)</label>
              <input type="number" value={form.per_person_limit} onChange={(e) => setForm({ ...form, per_person_limit: e.target.value })} className="input-field" placeholder="예: 2" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">시작일시 *</label>
              <input type="datetime-local" value={form.starts_at} onChange={(e) => setForm({ ...form, starts_at: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">종료일시 *</label>
              <input type="datetime-local" value={form.ends_at} onChange={(e) => setForm({ ...form, ends_at: e.target.value })} className="input-field" />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-500">배송비</label>
              <input type="number" value={form.shipping_fee} onChange={(e) => setForm({ ...form, shipping_fee: e.target.value })} className="input-field" />
            </div>
            <div className="flex items-end">
              <label className="flex cursor-pointer items-center gap-2 text-sm text-slate-700">
                <input type="checkbox" checked={form.is_visible} onChange={(e) => setForm({ ...form, is_visible: e.target.checked })} className="h-4 w-4" />
                공개
              </label>
            </div>
            <div className="md:col-span-2">
              <label className="mb-1 block text-xs font-medium text-slate-500">상세 설명</label>
              <textarea value={form.detail_html} onChange={(e) => setForm({ ...form, detail_html: e.target.value })} className="input-field min-h-24" placeholder="공동구매 상세 설명 (HTML 가능)" />
            </div>
          </div>
          <div className="flex gap-2">
            <button onClick={handleSubmit} disabled={busy} className="btn-gold inline-flex items-center gap-1.5 px-4 py-2 text-sm">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
              {editId ? '수정' : '등록'}
            </button>
            <button onClick={() => setShowForm(false)} className="btn-ghost px-4 py-2 text-sm">취소</button>
          </div>
        </div>
      )}

      <div className="space-y-3">
        {groupBuys.length === 0 && (
          <div className="card-surface grid place-items-center py-12 text-sm text-slate-500">
            등록된 공동구매가 없습니다.
          </div>
        )}
        {groupBuys.map((gb: GroupBuy) => {
          const st = computeGroupBuyStatus(gb);
          return (
            <div key={gb.id} className="card-surface flex flex-col gap-3 p-4 md:flex-row md:items-center">
              {gb.image_url && <img src={gb.image_url} alt="" className="h-16 w-16 rounded-lg object-cover" />}
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-full border px-2 py-0.5 text-xs font-medium ${
                    st === 'active' ? 'border-cyan/40 text-cyan bg-cyan/5'
                    : st === 'upcoming' ? 'border-gold/40 text-gold-light bg-gold/5'
                    : st === 'soldout' ? 'border-red-500/40 text-red-400 bg-red-500/5'
                    : 'border-slate-600 text-slate-500 bg-slate-700/20'
                  }`}>
                    {groupBuyStatusLabel[st]}
                  </span>
                  <span className="rounded-full border border-navy-700 px-2 py-0.5 text-xs text-slate-400">
                    {gb.buy_type === 'b2b' ? '사업자' : '일반회원'}
                  </span>
                  {!gb.is_visible && <span className="rounded-full border border-slate-600 px-2 py-0.5 text-xs text-slate-500">비공개</span>}
                </div>
                <h3 className="mt-1 font-bold text-slate-800">{gb.title}</h3>
                <p className="text-sm text-slate-500">
                  {gb.product_name} · {formatKRW(gb.group_price)}
                  {gb.total_quantity > 0 && ` · ${gb.sold_count}/${gb.total_quantity} 판매`}
                  {gb.per_person_limit && ` · 1인 ${gb.per_person_limit}개 제한`}
                </p>
                <p className="text-xs text-slate-400">{formatDateTime(gb.starts_at)} ~ {gb.ends_at ? formatDateTime(gb.ends_at) : '종료 시까지'}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <button onClick={() => copyShareUrl(gb.share_slug)} className="btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs" title="공유 URL 복사">
                  {copiedSlug === gb.share_slug ? <Check className="h-3.5 w-3.5 text-cyan" /> : <Copy className="h-3.5 w-3.5" />}
                  {copiedSlug === gb.share_slug ? '복사됨' : '공유 URL'}
                </button>
                <a href={`#group-buy/${gb.share_slug}`} target="_blank" rel="noreferrer" className="btn-ghost inline-flex items-center gap-1 px-2 py-1.5 text-xs">
                  <ExternalLink className="h-3.5 w-3.5" /> 열기
                </a>
                <button onClick={() => openEdit(gb)} className="btn-ghost px-2 py-1.5 text-xs">수정</button>
                {!gb.is_ended && (
                  <button onClick={() => handleEnd(gb)} className="inline-flex items-center gap-1 rounded-md border border-red-500/40 px-2 py-1.5 text-xs text-red-400 transition hover:bg-red-500/10">
                    <Power className="h-3.5 w-3.5" /> 종료
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
