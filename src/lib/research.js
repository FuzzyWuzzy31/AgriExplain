/* Researcher runs: the "research-run" Edge Function and saved outputs */
import { supabase } from './supabase.js';

async function invoke(body) {
  const { data, error } = await supabase.functions.invoke('research-run', { body });
  if (error) {
    let message = 'Could not reach the server. Check your internet and try again.';
    let code = 'network';
    try {
      const b = await error.context.json();
      message = b.error || message;
      code = b.code || code;
    } catch {
      // 546 / 504 = the server stopped a request that ran too long
      const status = error.context?.status;
      if (status === 546 || status === 504) { message = 'This took too long and the server stopped it. Try again.'; code = 'timeout'; }
    }
    const err = new Error(message);
    err.code = code;
    throw err;
  }
  return data;
}

/** Which models are connected, their model names, credit used, and the current prompt. */
export const getRunStatus = () => invoke({ action: 'status' });

/** Runs the chosen models on one extraction. Returns { run_type, prompt_version, results: [...] }. */
export const runComparison = (extractionId, language, providers, force = false) =>
  invoke({ extraction_id: extractionId, language, providers, force });

/** Scores one output: key-fact recall, readability, and the fact check by the two other models. */
/** Scores one output. With judge: runs that one fact-check model. Without: only combines what is saved (fast). */
export const evaluateOutput = (explanationId, { judge, force = false } = {}) =>
  invoke({ action: 'evaluate', explanation_id: explanationId, judge, force });

/** Saved automatic scores for some outputs, keyed by explanation id. */
export async function scoresFor(explanationIds) {
  if (!explanationIds.length) return {};
  const { data, error } = await supabase.from('auto_scores').select('*').in('explanation_id', explanationIds);
  if (error) throw error;
  return Object.fromEntries(data.map(s => [s.explanation_id, s]));
}

/** The latest saved researcher output per model for one extraction and language. */
export async function latestOutputs(extractionId, language) {
  const { data, error } = await supabase
    .from('explanations')
    .select('id, provider, language, model_name, output_text, output_json, latency_ms, input_tokens, output_tokens, cost_usd, run_type, created_at')
    .eq('extraction_id', extractionId).eq('language', language).in('run_type', ['pilot', 'study'])
    .order('created_at', { ascending: false });
  if (error) throw error;
  const latest = {};
  for (const r of data) {
    latest[r.provider] ??= {
      id: r.id, provider: r.provider, language: r.language, model: r.model_name,
      title: r.output_json?.title ?? '', explanation: r.output_text, key_terms: r.output_json?.key_terms ?? [],
      latency_ms: r.latency_ms, input_tokens: r.input_tokens, output_tokens: r.output_tokens,
      cost_usd: Number(r.cost_usd ?? 0), fallback_used: Boolean(r.output_json?.fallback_used),
      run_type: r.run_type, created_at: r.created_at,
    };
  }
  const scores = await scoresFor(Object.values(latest).map(o => o.id)).catch(() => ({}));
  for (const o of Object.values(latest)) o.score = scores[o.id] ?? null;
  return latest;
}

/** This researcher's checklist review of one output (or null). */
export async function myReview(explanationId) {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase.from('checklist_reviews').select('*')
    .eq('explanation_id', explanationId).eq('reviewer_id', user.id).maybeSingle();
  if (error) throw error;
  return data;
}

/** Saves (or updates) this researcher's checklist review of one output. */
export async function saveReview(explanationId, answers, notes) {
  const { data: { user } } = await supabase.auth.getUser();
  const { error } = await supabase.from('checklist_reviews').upsert(
    { explanation_id: explanationId, reviewer_id: user.id, checklist_version: 'v1', answers, notes: notes || null },
    { onConflict: 'explanation_id,reviewer_id' },
  );
  if (error) throw error;
}
