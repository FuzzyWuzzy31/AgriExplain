/* Asking for an explanation (Edge Function "simplify") and showing it safely */
import { supabase } from './supabase.js';
import { esc } from '../shared/ui.js';

/**
 * Returns { id, language, title, explanation, key_terms, model } for an extraction.
 * Throws an Error with a plain message (and .code, e.g. 'daily_limit', 'busy') when it fails.
 */
export async function requestExplanation(extractionId, language) {
  const { data, error } = await supabase.functions.invoke('simplify', {
    body: { extraction_id: extractionId, language },
  });
  if (error) {
    let message = 'Could not make the explanation. Please check your internet and try again.';
    let code = 'network';
    try {
      const body = await error.context.json(); // the function's own { error, code }
      message = body.error || message;
      code = body.code || code;
    } catch { /* no response body: probably offline */ }
    const err = new Error(message);
    err.code = code;
    throw err;
  }
  return data.explanation;
}

/**
 * A small, safe Markdown renderer for explanations: paragraphs, numbered and bulleted lists, **bold**.
 * All text is escaped first, so the model's answer can never inject HTML.
 */
export function renderMarkdown(md) {
  const inline = s => esc(s).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1<em>$2</em>');
  const lines = String(md || '').replace(/\r/g, '').split('\n')
    // Models sometimes write "1. … 2. … 3. …" in one paragraph: put each step on its own line
    .flatMap(l => /(^|\s)1\.\s.+\s2\.\s/.test(l) ? l.split(/\s+(?=\d{1,2}\.\s)/) : [l]);
  const out = [];
  let list = null; // { type: 'ol' | 'ul', items: [] }
  let para = [];

  const flushPara = () => { if (para.length) { out.push(`<p>${para.map(inline).join('<br>')}</p>`); para = []; } };
  const flushList = () => { if (list) { out.push(`<${list.type}>${list.items.map(i => `<li>${inline(i)}</li>`).join('')}</${list.type}>`); list = null; } };

  for (const raw of lines) {
    const line = raw.trim();
    const ol = line.match(/^\d+[.)]\s+(.*)$/);
    const ul = line.match(/^[-*•]\s+(.*)$/);
    const heading = line.match(/^#{1,6}\s+(.*)$/);
    if (!line) { flushPara(); flushList(); continue; }
    if (ol || ul) {
      flushPara();
      const type = ol ? 'ol' : 'ul';
      if (list && list.type !== type) flushList();
      if (!list) list = { type, items: [] };
      list.items.push((ol || ul)[1]);
      continue;
    }
    flushList();
    if (heading) { flushPara(); out.push(`<p><strong>${inline(heading[1])}</strong></p>`); continue; }
    para.push(line);
  }
  flushPara();
  flushList();
  return out.join('');
}

/** Saves the farmer's 3-question feedback for one explanation. Answering twice is treated as done. */
export async function submitSurvey(explanationId, answers, comment) {
  const { error } = await supabase.from('survey_responses').insert({
    explanation_id: explanationId,
    answers,
    comment: comment || null,
  });
  if (error && error.code !== '23505') throw error; // 23505 = already answered
}
