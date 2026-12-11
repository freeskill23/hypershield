import { createClient, SupabaseClient } from '@supabase/supabase-js';

// Supabase anon key is public-safe (protected by RLS).
// We embed fallback values so deployed builds work even when .env
// (which is gitignored) is not present at build time.
const FALLBACK_URL = 'https://cnrpkymyermkibkbityz.supabase.co';
const FALLBACK_ANON_KEY =
  'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNucnBreW15ZXJta2lia2JpdHl6Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1OTk3MzYsImV4cCI6MjEwMDE3NTczNn0.6VcHiWvQMNkRF9C2dfIOv-dLSm5UTmsQv1siIXxuiBU';

export const supabaseUrl = (import.meta.env.VITE_SUPABASE_URL as string | undefined) || FALLBACK_URL;
export const supabaseAnonKey = (import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined) || FALLBACK_ANON_KEY;

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

export const supabase: SupabaseClient | null = isSupabaseConfigured
  ? createClient(supabaseUrl, supabaseAnonKey)
  : null;
