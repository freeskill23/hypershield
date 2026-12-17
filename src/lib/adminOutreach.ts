import { adminSupabase, isAdminSupabaseConfigured } from './adminSupabase';

export type OutreachStatus = '미연락' | '연락 완료' | '답변 수신' | '구매 완료' | '연락 제외';

export const OUTREACH_STATUSES: OutreachStatus[] = ['미연락', '연락 완료', '답변 수신', '구매 완료', '연락 제외'];

export interface OutreachCompany {
  id: string;
  company_name: string;
  region: string;
  industry: string;
  instagram_username: string;
  instagram_url: string | null;
  contact_status: OutreachStatus;
  memo: string | null;
  created_at: string;
  updated_at: string;
}

// 인스타그램 아이디 정규화 (@제거, 소문자화) — 중복 판정 기준
export function normalizeInstagramUsername(raw: string): string {
  let s = raw.trim().replace(/^@+/, '');
  if (s.includes('instagram.com')) {
    const parts = s.split('instagram.com/').pop() ?? '';
    s = parts.split(/[?#]/)[0].replace(/\/+$/, '');
  }
  return s.toLowerCase();
}

// CSV 한 줄 파싱 (따옴표 처리 포함)
export function parseCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inQuotes) {
      if (ch === '"') {
        if (line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = false;
      } else cur += ch;
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      out.push(cur); cur = '';
    } else cur += ch;
  }
  out.push(cur);
  return out.map((v) => v.trim());
}

export function parseOutreachCsv(text: string): { company_name: string; region: string; industry: string; instagram_username: string; instagram_url: string; contact_status: string; memo: string }[] {
  const lines = text.replace(/^\uFEFF/, '').split(/\r?\n/).filter((l) => l.trim().length > 0);
  if (lines.length < 2) return [];
  const header = parseCsvLine(lines[0]).map((h) => h.replace(/\s/g, ''));
  const idx = (...names: string[]) => header.findIndex((h) => names.some((n) => h.includes(n)));
  const iName = idx('업체명', '상호');
  const iRegion = idx('지역');
  const iIndustry = idx('업종');
  const iUsername = idx('인스타그램아이디', '아이디', '인스타아이디');
  const iUrl = idx('URL', '주소');
  const iStatus = idx('연락상태', '상태');
  const iMemo = idx('메모', '비고');
  const rows: { company_name: string; region: string; industry: string; instagram_username: string; instagram_url: string; contact_status: string; memo: string }[] = [];
  for (let i = 1; i < lines.length; i++) {
    const cells = parseCsvLine(lines[i]);
    const username = normalizeInstagramUsername(iUsername >= 0 ? cells[iUsername] ?? '' : '');
    if (!username) continue;
    rows.push({
      company_name: (iName >= 0 ? cells[iName] : '') || username,
      region: (iRegion >= 0 ? cells[iRegion] : '') || '',
      industry: (iIndustry >= 0 ? cells[iIndustry] : '') || '',
      instagram_username: username,
      instagram_url: (iUrl >= 0 ? cells[iUrl] : '') || '',
      contact_status: (iStatus >= 0 ? cells[iStatus] : '') || '미연락',
      memo: (iMemo >= 0 ? cells[iMemo] : '') || '',
    });
  }
  return rows;
}

export async function uploadOutreachCompanies(
  rows: { company_name: string; region: string; industry: string; instagram_username: string; instagram_url: string; contact_status: string; memo: string }[],
): Promise<{ added: number; skipped: number; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { added: 0, skipped: 0, error: '서비스를 사용할 수 없습니다.' };
  if (rows.length === 0) return { added: 0, skipped: 0 };

  // 기존 아이디 조회 — 중복(재업로드) 건은 무시하고 기존 연락 상태·메모 유지
  const { data: existing, error: selError } = await adminSupabase
    .from('outreach_companies')
    .select('instagram_username');
  if (selError) return { added: 0, skipped: 0, error: `기존 업체 조회 실패: ${selError.message}` };
  const existingSet = new Set((existing ?? []).map((r: any) => r.instagram_username as string));

  const seen = new Set<string>();
  const fresh = rows.filter((r) => {
    if (existingSet.has(r.instagram_username) || seen.has(r.instagram_username)) return false;
    seen.add(r.instagram_username);
    return true;
  });

  if (fresh.length > 0) {
    const payload = fresh.map((r) => ({
      company_name: r.company_name,
      region: r.region,
      industry: r.industry,
      instagram_username: r.instagram_username,
      instagram_url: r.instagram_url || null,
      contact_status: OUTREACH_STATUSES.includes(r.contact_status as OutreachStatus) ? r.contact_status : '미연락',
      memo: r.memo || null,
    }));
    const { error: insError } = await adminSupabase.from('outreach_companies').insert(payload);
    if (insError) return { added: 0, skipped: rows.length - fresh.length, error: `업로드 실패: ${insError.message}` };
  }
  return { added: fresh.length, skipped: rows.length - fresh.length };
}

export async function createOutreachCompany(input: {
  company_name: string; region: string; industry: string; instagram_username: string; instagram_url: string | null; contact_status: OutreachStatus; memo: string | null;
}): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { error } = await adminSupabase.from('outreach_companies').insert(input);
  if (error) {
    if (error.code === '23505') return { ok: false, error: '이미 등록된 인스타그램 아이디입니다.' };
    return { ok: false, error: `등록 실패: ${error.message}` };
  }
  return { ok: true };
}

export async function updateOutreachCompany(id: string, patch: Partial<OutreachCompany>): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { error } = await adminSupabase.from('outreach_companies')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) return { ok: false, error: `수정 실패: ${error.message}` };
  return { ok: true };
}

export async function deleteOutreachCompany(id: string): Promise<{ ok: boolean; error?: string }> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return { ok: false, error: '서비스를 사용할 수 없습니다.' };
  const { error } = await adminSupabase.from('outreach_companies').delete().eq('id', id);
  if (error) return { ok: false, error: `삭제 실패: ${error.message}` };
  return { ok: true };
}

export const DEFAULT_OUTREACH_TEMPLATE = `{업체명} 님, 안녕하세요. 하이퍼쉴드입니다.
현재 사업자 대상 [{공동구매명}] 공동구매를 진행 중입니다.
아래 링크에서 자세한 내용을 확인하실 수 있습니다.
{URL}`;
