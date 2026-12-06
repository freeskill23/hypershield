import { useEffect, useRef, useState } from 'react';
import { Calendar, Download, FileText, GripVertical, Loader2, Lock, Pencil, Plus, Trash2, X } from 'lucide-react';
import {
  AdminPost, AdminPostAttachment,
  useAdminPosts, createAdminPost, updateAdminPost, deleteAdminPost, reorderAdminPosts,
  uploadAdminAttachment, deleteAdminAttachment, getAdminAttachmentUrl,
} from '../lib/adminBoard';
import { formatDateTime } from '../lib/format';
import RichTextEditor from './RichTextEditor';

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

interface Props {
  adminId: string;
  adminName: string;
}

export default function AdminBoard({ adminId, adminName }: Props) {
  const { items, attachments, loading, refresh } = useAdminPosts();
  const [showForm, setShowForm] = useState(false);
  const [editPost, setEditPost] = useState<AdminPost | null>(null);
  const [viewPost, setViewPost] = useState<AdminPost | null>(null);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [busy, setBusy] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const fileInput = useRef<HTMLInputElement>(null);

  // 드래그 순서 변경
  const dragIndex = useRef<number | null>(null);
  const [dragOverIndex, setDragOverIndex] = useState<number | null>(null);
  const [order, setOrder] = useState<AdminPost[] | null>(null);

  useEffect(() => { setOrder(null); }, [items]);

  const ordered = order ?? items;

  const handleDragStart = (i: number) => { dragIndex.current = i; };

  const handleDragEnter = (i: number) => {
    if (dragIndex.current === null || dragIndex.current === i) return;
    const from = dragIndex.current;
    const next = [...ordered];
    const [moved] = next.splice(from, 1);
    next.splice(i, 0, moved);
    dragIndex.current = i;
    setOrder(next);
    setDragOverIndex(i);
  };

  const handleDragEnd = async () => {
    setDragOverIndex(null);
    const from = dragIndex.current;
    dragIndex.current = null;
    if (order === null || from === null) return;
    try {
      await reorderAdminPosts(order.map((p) => p.id));
      await refresh();
    } catch (err: any) {
      alert(err.message || '순서 저장에 실패했습니다.');
      setOrder(null);
    }
  };

  // 게시글 상세는 주소 기록에 남기므로 브라우저 뒤로가기 시 목록으로 돌아온다
  useEffect(() => {
    const onPop = () => setViewPost(null);
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const openView = (p: AdminPost) => {
    setViewPost(p);
    window.history.pushState({}, '', '#admin/admin_board/view');
  };

  const closeView = () => {
    if (window.location.hash.includes('view')) {
      window.history.back();
    } else {
      setViewPost(null);
    }
  };

  const openCreate = () => {
    setEditPost(null);
    setTitle('');
    setContent('');
    setSelectedFiles([]);
    setShowForm(true);
  };

  const openEdit = (p: AdminPost) => {
    setEditPost(p);
    setTitle(p.title);
    setContent(p.content);
    setSelectedFiles([]);
    setShowForm(true);
    setViewPost(null);
    window.history.pushState({}, '', '#admin/admin_board');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !content.trim()) {
      alert('제목과 내용을 입력해 주세요.');
      return;
    }
    setBusy(true);
    try {
      const savedPost = editPost
        ? editPost
        : await createAdminPost({ title: title.trim(), content: content.trim(), authorName: adminName || '관리자' });
      if (editPost) {
        await updateAdminPost(editPost.id, { title: title.trim(), content: content.trim() });
      }
      if (selectedFiles.length > 0) {
        setUploading(true);
        for (const file of selectedFiles) {
          await uploadAdminAttachment(savedPost.id, file);
        }
        setUploading(false);
      }
      setSelectedFiles([]);
      setShowForm(false);
      setEditPost(null);
      await refresh();
    } catch (err: any) {
      alert(err.message || '저장에 실패했습니다.');
    } finally {
      setUploading(false);
      setBusy(false);
    }
  };

  const handleDelete = async (p: AdminPost) => {
    if (!confirm(`'${p.title}' 게시글과 첨부파일을 모두 삭제하시겠습니까?`)) return;
    setBusy(true);
    try {
      await deleteAdminPost(p.id);
      if (viewPost?.id === p.id) setViewPost(null);
      await refresh();
    } catch (err: any) {
      alert(err.message || '삭제에 실패했습니다.');
    } finally {
      setBusy(false);
    }
  };

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !viewPost) return;
    if (file.size > 20 * 1024 * 1024) {
      alert('파일 크기는 20MB 이하로 업로드해 주세요.');
      return;
    }
    setUploading(true);
    try {
      await uploadAdminAttachment(viewPost.id, file);
      await refresh();
    } catch (err: any) {
      alert(err.message || '업로드에 실패했습니다.');
    } finally {
      setUploading(false);
    }
  };

  const handleSelectFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    e.target.value = '';
    const validFiles = files.filter((file) => {
      if (file.size > 20 * 1024 * 1024) {
        alert(`'${file.name}'은(는) 20MB 이하로 업로드해 주세요.`);
        return false;
      }
      return true;
    });
    setSelectedFiles((current) => [...current, ...validFiles]);
  };

  const handleDownload = async (att: AdminPostAttachment) => {
    const url = await getAdminAttachmentUrl(att.storage_path);
    if (!url) {
      alert('다운로드 링크 생성에 실패했습니다.');
      return;
    }
    const a = document.createElement('a');
    a.href = url;
    a.download = att.file_name;
    document.body.appendChild(a);
    a.click();
    a.remove();
  };

  const handleDeleteAttachment = async (att: AdminPostAttachment) => {
    if (!confirm(`'${att.file_name}' 파일을 삭제하시겠습니까?`)) return;
    try {
      await deleteAdminAttachment(att);
      await refresh();
    } catch (err: any) {
      alert(err.message || '삭제에 실패했습니다.');
    }
  };

  const viewAtts = viewPost ? attachments.filter((a) => a.post_id === viewPost.id) : [];

  if (viewPost) {
    return (
      <div className="space-y-4">
        <button onClick={closeView} className="text-sm font-medium text-slate-500 transition hover:text-cyan">
          ← 목록으로
        </button>

        <div className="card-surface p-6 md:p-8">
          <h2 className="font-gothic text-xl font-bold text-slate-900 md:text-2xl">{viewPost.title}</h2>
          <div className="mt-3 flex flex-wrap items-center gap-4 text-xs text-slate-500">
            <span className="flex items-center gap-1"><Lock className="h-3 w-3" /> 관리자 전용</span>
            <span>{viewPost.author_name}</span>
            <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> {formatDateTime(viewPost.created_at)}</span>
            {viewPost.updated_at !== viewPost.created_at && <span>(수정: {formatDateTime(viewPost.updated_at)})</span>}
          </div>
          <div
            className="post-content mt-6 max-w-full overflow-x-hidden break-words text-sm leading-relaxed text-slate-700"
            dangerouslySetInnerHTML={{ __html: viewPost.content }}
          />
        </div>

        <div className="card-surface p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <h3 className="text-sm font-semibold text-slate-700">첨부파일 ({viewAtts.length})</h3>
            <label className="btn-ghost w-full cursor-pointer px-3 py-2 text-xs sm:w-auto">
              {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />}
              {uploading ? '업로드 중...' : '파일 추가'}
              <input type="file" className="hidden" onChange={handleUpload} disabled={uploading} aria-label="첨부파일 추가" />
            </label>
          </div>
          {viewAtts.length > 0 && (
            <ul className="mt-3 space-y-2">
              {viewAtts.map((att) => (
                <li key={att.id} className="flex items-center gap-3 rounded-lg border border-navy-700 bg-navy-900/5 px-3 py-2">
                  <FileText className="h-4 w-4 shrink-0 text-cyan" />
                  <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{att.file_name}</span>
                  <span className="shrink-0 text-xs text-slate-400">{formatSize(att.file_size)}</span>
                  <button onClick={() => handleDownload(att)} className="flex shrink-0 items-center gap-1 text-xs font-medium text-cyan hover:underline">
                    <Download className="h-3.5 w-3.5" /> 다운로드
                  </button>
                  <button onClick={() => handleDeleteAttachment(att)} className="shrink-0 text-slate-400 transition hover:text-red-500" title="삭제">
                    <X className="h-4 w-4" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>

        <div className="flex justify-end gap-2">
          <button onClick={() => openEdit(viewPost)} className="btn-ghost px-4 py-2 text-sm"><Pencil className="h-3.5 w-3.5" /> 수정</button>
          <button onClick={() => handleDelete(viewPost)} disabled={busy} className="btn-ghost px-4 py-2 text-sm hover:text-red-400"><Trash2 className="h-3.5 w-3.5" /> 삭제</button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div>
          <h2 className="font-gothic text-lg font-semibold text-slate-800">관리자 게시판</h2>
          <p className="text-xs text-slate-500">관리자만 볼 수 있는 내부 게시판입니다.</p>
        </div>
        <button onClick={openCreate} className="btn-primary px-4 py-2 text-sm"><Plus className="h-4 w-4" /> 글쓰기</button>
      </div>

      {showForm && (
        <form onSubmit={handleSubmit} className="card-surface space-y-4 p-5">
          <div className="flex items-center justify-between">
            <h3 className="font-gothic text-base font-semibold text-slate-800">{editPost ? '게시글 수정' : '새 게시글 작성'}</h3>
            <button type="button" onClick={() => setShowForm(false)} className="text-slate-500 hover:text-slate-600"><X className="h-5 w-5" /></button>
          </div>
          <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder="제목" className="input-field" />
          <RichTextEditor value={content} onChange={setContent} placeholder="내용을 입력하세요..." />
          <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-3">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p className="text-sm font-medium text-slate-700">첨부파일</p>
                <p className="mt-0.5 text-xs text-slate-500">파일당 최대 20MB까지 추가할 수 있습니다.</p>
              </div>
              <label className="btn-ghost w-full cursor-pointer px-3 py-2 text-xs sm:w-auto">
                <Plus className="h-3.5 w-3.5" /> 파일 추가
                <input ref={fileInput} type="file" multiple className="hidden" onChange={handleSelectFiles} disabled={busy} aria-label="첨부파일 추가" />
              </label>
            </div>
            {selectedFiles.length > 0 && (
              <ul className="mt-3 space-y-2">
                {selectedFiles.map((file, index) => (
                  <li key={`${file.name}-${file.size}-${file.lastModified}-${index}`} className="flex items-center gap-2 rounded-md bg-white px-3 py-2 text-xs text-slate-600">
                    <FileText className="h-3.5 w-3.5 shrink-0 text-cyan" />
                    <span className="min-w-0 flex-1 truncate">{file.name}</span>
                    <span className="shrink-0 text-slate-400">{formatSize(file.size)}</span>
                    <button type="button" onClick={() => setSelectedFiles((current) => current.filter((_, fileIndex) => fileIndex !== index))} className="shrink-0 text-slate-400 hover:text-red-500" title="첨부 취소">
                      <X className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" disabled={busy} className="btn-primary px-5 py-2.5 text-sm">{busy ? uploading ? '파일 업로드 중...' : '저장 중...' : editPost ? '수정하기' : '등록하기'}</button>
            <button type="button" onClick={() => setShowForm(false)} className="btn-ghost px-5 py-2.5 text-sm">취소</button>
          </div>
        </form>
      )}

      {loading ? (
        <div className="card-surface grid place-items-center py-16"><Loader2 className="h-8 w-8 animate-spin text-cyan" /></div>
      ) : items.length === 0 ? (
        <div className="card-surface grid place-items-center py-16 text-center">
          <Lock className="mb-3 h-10 w-10 text-slate-300" />
          <p className="text-sm text-slate-500">등록된 글이 없습니다.</p>
          <button onClick={openCreate} className="btn-primary mt-4 px-4 py-2 text-sm"><Plus className="h-4 w-4" /> 첫 글쓰기</button>
        </div>
      ) : (
        <div className="space-y-2">
          {ordered.map((p, i) => {
            const attCount = attachments.filter((a) => a.post_id === p.id).length;
            return (
              <div
                key={p.id}
                draggable
                onDragStart={() => handleDragStart(i)}
                onDragEnter={() => handleDragEnter(i)}
                onDragOver={(e) => e.preventDefault()}
                onDragEnd={handleDragEnd}
                onDrop={(e) => { e.preventDefault(); handleDragEnd(); }}
                className={`card-surface p-4 transition ${dragOverIndex === i && dragIndex.current !== null ? 'border-cyan ring-1 ring-cyan/40' : 'hover:border-cyan/40'}`}
              >
                <div className="flex items-start justify-between gap-3">
                  <span
                    className="mt-0.5 flex h-8 w-6 shrink-0 cursor-grab items-center justify-center text-slate-300 active:cursor-grabbing"
                    title="드래그하여 순서 변경"
                  >
                    <GripVertical className="h-4 w-4" />
                  </span>
                  <button onClick={() => openView(p)} className="min-w-0 flex-1 text-left">
                    <h3 className="truncate font-gothic text-base font-semibold text-slate-800">{p.title}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-3 text-xs text-slate-500">
                      <span>{p.author_name}</span>
                      <span className="flex items-center gap-1"><Calendar className="h-3 w-3" /> {formatDateTime(p.created_at)}</span>
                      {attCount > 0 && <span className="flex items-center gap-1 text-cyan"><FileText className="h-3 w-3" /> 첨부 {attCount}</span>}
                    </div>
                    <p className="mt-1.5 line-clamp-1 text-sm text-slate-400">{p.content.replace(/<[^>]*>/g, '').slice(0, 100)}</p>
                  </button>
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button onClick={() => openEdit(p)} className="rounded-lg border border-navy-700 p-2 text-slate-400 transition hover:border-cyan hover:text-cyan" title="수정">
                      <Pencil className="h-4 w-4" />
                    </button>
                    <button onClick={() => handleDelete(p)} disabled={busy} className="rounded-lg border border-navy-700 p-2 text-slate-400 transition hover:border-red-500 hover:text-red-400" title="삭제">
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
