import { useCallback, useEffect, useState } from 'react';
import { adminSupabase, isAdminSupabaseConfigured } from './adminSupabase';

export interface AdminPost {
  id: string;
  title: string;
  content: string;
  created_by: string;
  author_name: string;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface AdminPostAttachment {
  id: string;
  post_id: string;
  file_name: string;
  storage_path: string;
  file_size: number;
  created_at: string;
}

export function useAdminPosts() {
  const [items, setItems] = useState<AdminPost[]>([]);
  const [attachments, setAttachments] = useState<AdminPostAttachment[]>([]);
  const [loading, setLoading] = useState(true);

  const refresh = useCallback(async () => {
    if (!isAdminSupabaseConfigured || !adminSupabase) {
      setItems([]);
      setAttachments([]);
      return;
    }
    setLoading(true);
    try {
      const [{ data: posts, error: postsError }, { data: atts, error: attError }] = await Promise.all([
        adminSupabase.from('admin_posts').select('*').order('sort_order', { ascending: true }).order('created_at', { ascending: false }),
        adminSupabase.from('admin_post_attachments').select('*').order('created_at', { ascending: true }),
      ]);
      if (postsError) throw postsError;
      if (attError) throw attError;
      setItems((posts as AdminPost[]) ?? []);
      setAttachments((atts as AdminPostAttachment[]) ?? []);
    } catch (e) {
      console.error('admin posts load error', e);
      setItems([]);
      setAttachments([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { refresh(); }, [refresh]);

  return { items, attachments, loading, refresh };
}

export async function createAdminPost(input: { title: string; content: string; authorName: string }) {
  if (!isAdminSupabaseConfigured || !adminSupabase) throw new Error('연결 오류');
  const { data, error } = await adminSupabase
    .from('admin_posts')
    .insert({ title: input.title, content: input.content, author_name: input.authorName })
    .select()
    .single();
  if (error) throw new Error(`게시글 등록 실패: ${error.message}`);
  return data as AdminPost;
}

export async function updateAdminPost(id: string, patch: { title?: string; content?: string }) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error } = await adminSupabase
    .from('admin_posts')
    .update({ ...patch, updated_at: new Date().toISOString() })
    .eq('id', id);
  if (error) throw new Error(`게시글 수정 실패: ${error.message}`);
}

export async function reorderAdminPosts(orderedIds: string[]) {
  if (!isAdminSupabaseConfigured || !adminSupabase || orderedIds.length === 0) return;
  const { error } = await adminSupabase.rpc('reorder_admin_posts', { p_ids: orderedIds });
  if (error) throw new Error(`순서 저장 실패: ${error.message}`);
}

export async function deleteAdminPost(id: string) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  // 첨부파일 먼저 삭제 (스토리지 경로 필요)
  const { data: atts } = await adminSupabase
    .from('admin_post_attachments')
    .select('storage_path')
    .eq('post_id', id);
  if (atts && atts.length > 0) {
    const paths = (atts as { storage_path: string }[]).map((a) => a.storage_path);
    await adminSupabase.storage.from('admin-attachments').remove(paths);
  }
  const { error } = await adminSupabase.from('admin_posts').delete().eq('id', id);
  if (error) throw new Error(`게시글 삭제 실패: ${error.message}`);
}

export async function uploadAdminAttachment(postId: string, file: File): Promise<AdminPostAttachment | null> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return null;
  const ext = file.name.includes('.') ? file.name.split('.').pop() : 'dat';
  const path = `${postId}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
  const { error: upError } = await adminSupabase.storage
    .from('admin-attachments')
    .upload(path, file, { upsert: false });
  if (upError) throw new Error(`파일 업로드 실패: ${upError.message}`);
  const { data, error } = await adminSupabase
    .from('admin_post_attachments')
    .insert({ post_id: postId, file_name: file.name, storage_path: path, file_size: file.size })
    .select()
    .single();
  if (error) {
    await adminSupabase.storage.from('admin-attachments').remove([path]);
    throw new Error(`첨부파일 기록 실패: ${error.message}`);
  }
  return data as AdminPostAttachment;
}

export async function deleteAdminAttachment(attachment: AdminPostAttachment) {
  if (!isAdminSupabaseConfigured || !adminSupabase) return;
  const { error: rmError } = await adminSupabase.storage.from('admin-attachments').remove([attachment.storage_path]);
  if (rmError) console.error('attachment remove error', rmError);
  const { error } = await adminSupabase
    .from('admin_post_attachments')
    .delete()
    .eq('id', attachment.id);
  if (error) throw new Error(`첨부파일 삭제 실패: ${error.message}`);
}

export async function getAdminAttachmentUrl(path: string): Promise<string | null> {
  if (!isAdminSupabaseConfigured || !adminSupabase) return null;
  const { data, error } = await adminSupabase.storage.from('admin-attachments').createSignedUrl(path, 300);
  if (error || !data) return null;
  return data.signedUrl;
}
