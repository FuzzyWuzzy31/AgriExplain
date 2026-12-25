/* Farmer: saved explanations (Phase 7) and reopening earlier explanations */
import { supabase } from './supabase.js';

const EXPLANATION_COLS = 'id, extraction_id, language, model_name, output_text, output_json, created_at';

/** A database explanation row → the shape the result screen uses. */
export function toExplanation(row) {
  const j = row.output_json || {};
  return {
    id: row.id,
    language: row.language,
    title: j.title || '',
    explanation: j.explanation || row.output_text,
    key_terms: Array.isArray(j.key_terms) ? j.key_terms : [],
    model: row.model_name,
    created_at: row.created_at,
  };
}

/** The user's saved explanations, newest first, with their document and text. */
export async function listSaved() {
  const { data, error } = await supabase
    .from('saved_explanations')
    .select(`explanation_id, created_at, explanations(${EXPLANATION_COLS},
      extractions(id, raw_text, edited_text, confidence, method, page_from, page_to, section_title,
        documents(id, title, file_type, page_count, storage_path)))`)
    .order('created_at', { ascending: false });
  if (error) throw error;
  return data.filter(s => s.explanations); // skip any whose explanation is gone
}

export async function saveExplanation(explanationId) {
  const { error } = await supabase.from('saved_explanations').insert({ explanation_id: explanationId });
  if (error && error.code !== '23505') throw error; // 23505 = already saved
}

export async function unsaveExplanation(explanationId) {
  const { error } = await supabase.from('saved_explanations').delete().eq('explanation_id', explanationId);
  if (error) throw error;
}

/** The newest farmer explanation per language for one extraction: { en?, fil? }. */
export async function explanationsFor(extractionId) {
  const { data, error } = await supabase
    .from('explanations')
    .select(EXPLANATION_COLS)
    .eq('extraction_id', extractionId)
    .eq('run_type', 'farmer')
    .order('created_at', { ascending: false });
  if (error) throw error;
  const out = {};
  for (const row of data) out[row.language] ||= toExplanation(row);
  return out;
}
