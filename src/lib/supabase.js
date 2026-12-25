/* One shared Supabase client for the whole app.
   Values come from .env (see .env.example). Only public keys belong there. */
import { createClient } from '@supabase/supabase-js';

const url = import.meta.env.VITE_SUPABASE_URL;
// New projects call it the "publishable" key; older ones call it the "anon" key. Either works.
const key = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY;

/** False until .env has real values: the app then runs in preview mode with sample data. */
export const isConfigured = Boolean(url && key && !url.includes('your-project-id'));

export const supabase = isConfigured ? createClient(url, key) : null;

if (!isConfigured) {
  console.info('[AgriExplain] Supabase is not configured yet: running in preview mode. Copy .env.example to .env and fill it in.');
}
