/* Study data for the Researcher Dashboard: test documents, study runs, scores, checklists, surveys.
   Only STUDY runs (frozen prompt) on TEST documents count toward the results. */
import { supabase } from './supabase.js';

export const PROVIDERS = ['anthropic', 'openai', 'gemini'];
export const PROVIDER_NAME = { anthropic: 'Claude', openai: 'ChatGPT', gemini: 'Gemini' };
export const LANGS = ['en', 'fil'];
export const CHECK_ITEMS = ['f1', 'f2', 'f3', 'f4', 'r1', 'r2', 'r3', 'r4', 'u1', 'u2'];
const EXTRACTION_COLS = 'id, raw_text, edited_text, method, confidence, page_from, page_to, section_title, created_at';

/** "Phone photo", "Image", "PDF (text)" or "Scanned PDF". */
export function docType(doc, extraction) {
  if (doc.source_kind === 'camera') return 'Phone photo';
  if (doc.file_type === 'image') return 'Image';
  return extraction?.method === 'ocr' ? 'Scanned PDF' : 'PDF (text)';
}

const wordCount = t => ((t || '').match(/\S+/g) || []).length;

/** All test documents (any researcher's), with their extractions, ordered by code. */
export async function listTestDocuments() {
  const { data, error } = await supabase
    .from('documents')
    .select(`id, owner_id, title, test_code, topic, file_type, source_kind, page_count, created_at, extractions(${EXTRACTION_COLS})`)
    .eq('is_test_document', true)
    .order('test_code', { ascending: true });
  if (error) throw error;
  return data;
}

/** The next free code: D01, D02, … */
export function nextTestCode(testDocs) {
  const used = new Set(testDocs.map(d => d.test_code));
  for (let i = 1; i < 1000; i++) { const c = 'D' + String(i).padStart(2, '0'); if (!used.has(c)) return c; }
  return null;
}

/** Adds a document to the study (or updates its code/topic). */
export async function markTestDocument(documentId, testCode, topic) {
  const { error } = await supabase.from('documents')
    .update({ is_test_document: true, test_code: testCode, topic: topic || null })
    .eq('id', documentId);
  if (error) throw error;
}

/** Takes a document out of the study (its runs stay saved, but no longer count). */
export async function unmarkTestDocument(documentId) {
  const { error } = await supabase.from('documents')
    .update({ is_test_document: false, test_code: null, topic: null })
    .eq('id', documentId);
  if (error) throw error;
}

async function inChunks(table, cols, key, ids, extra = q => q) {
  const out = [];
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await extra(supabase.from(table).select(cols).in(key, ids.slice(i, i + 100)));
    if (error) throw error;
    out.push(...data);
  }
  return out;
}

/**
 * Loads everything the Results, Overview and Documents screens need.
 * rows: one per test document × language × model — the latest study run (or null if not run yet).
 */
export async function loadStudy() {
  const testDocs = await listTestDocuments();
  const extractionIds = testDocs.flatMap(d => d.extractions.map(e => e.id));
  const exps = extractionIds.length
    ? await inChunks('explanations',
      'id, extraction_id, provider, model_name, language, run_type, latency_ms, input_tokens, output_tokens, cost_usd, created_at, output_json, prompts(version)',
      'extraction_id', extractionIds, q => q.eq('run_type', 'study').order('created_at', { ascending: false }))
    : [];
  const expIds = exps.map(e => e.id);
  const [scores, reviews, surveys, team] = await Promise.all([
    expIds.length ? inChunks('auto_scores', '*', 'explanation_id', expIds) : [],
    expIds.length ? inChunks('checklist_reviews', 'id, explanation_id, reviewer_id, answers, notes, created_at', 'explanation_id', expIds) : [],
    supabase.from('survey_responses').select('answers, created_at').then(r => (r.error ? [] : r.data)),
    loadTeam(),
  ]);
  const scoreOf = Object.fromEntries(scores.map(s => [s.explanation_id, s]));
  const reviewsOf = {};
  for (const r of reviews) (reviewsOf[r.explanation_id] ||= []).push(r);

  const exToDoc = {};
  for (const d of testDocs) for (const e of d.extractions) exToDoc[e.id] = d;

  const rows = [];
  for (const d of testDocs) {
    const docExps = exps.filter(e => exToDoc[e.extraction_id]?.id === d.id);
    // The extraction used in the study: the one with the newest study run, otherwise the newest extraction
    const mainEx = d.extractions.find(e => e.id === docExps[0]?.extraction_id)
      ?? [...d.extractions].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    const source = mainEx ? (mainEx.edited_text ?? mainEx.raw_text ?? '') : '';
    for (const lang of LANGS) {
      for (const p of PROVIDERS) {
        const runs = docExps.filter(e => e.language === lang && e.provider === p);
        const e = runs[0] ?? null; // newest
        rows.push({
          doc: d, extraction: mainEx, code: d.test_code, title: d.title, topic: d.topic ?? '',
          type: docType(d, mainEx), words: wordCount(source), language: lang, provider: p,
          output: e, runs: runs.length, score: e ? scoreOf[e.id] ?? null : null, reviews: e ? reviewsOf[e.id] ?? [] : [],
        });
      }
    }
  }
  return { testDocs, rows, surveys, exps, reviews, team };
}

/**
 * Researchers' names and review languages (migration 20270101000000_reviewer_roster.sql).
 * Empty list if that migration has not been run yet, so nothing else breaks.
 */
async function loadTeam() {
  const { data, error } = await supabase.rpc('research_team');
  if (error) { console.warn('Reviewer names unavailable:', error.message); return []; }
  return data ?? [];
}

/* ---------------- Calculations ---------------- */

const mean = xs => { const v = xs.filter(x => x != null && !Number.isNaN(Number(x))).map(Number); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };

/** Checklist pass rate of one review, for some item prefix ('' = all, 'f', 'r', 'u'): yes ÷ (yes + no) × 100. */
export function passRate(answers, prefix = '') {
  const vals = Object.entries(answers || {}).filter(([k]) => k.startsWith(prefix)).map(([, v]) => v);
  const yes = vals.filter(v => v === 'yes').length, no = vals.filter(v => v === 'no').length;
  return yes + no ? (yes / (yes + no)) * 100 : null;
}
/** Average over all reviewers of one output. */
export const outputPass = (row, prefix = '') => mean(row.reviews.map(r => passRate(r.answers, prefix)));

/** Per-model summary for a set of rows. */
/** Scoring method of the current fact check. Older scores keep their numbers but their unsupported rate is left out. */
export const CURRENT_METHOD = 'v1+judge-v2';
export const isStale = score => Boolean(score) && score.method_version !== CURRENT_METHOD;
const fresh = score => score && !isStale(score);

export function summarize(rows) {
  return Object.fromEntries(PROVIDERS.map(p => {
    const mine = rows.filter(r => r.provider === p && r.output);
    const scored = mine.filter(r => r.score);
    const en = scored.filter(r => r.language === 'en'), fil = scored.filter(r => r.language === 'fil');
    return [p, {
      outputs: mine.length,
      scored: scored.length,
      reviewed: mine.filter(r => r.reviews.length).length,
      fidelity: mean(scored.map(r => r.score.fidelity)),
      reading_ease_en: mean(en.map(r => r.score.details?.readability?.flesch_reading_ease)),
      grade_en: mean(en.map(r => r.score.details?.readability?.flesch_kincaid_grade)),
      words_per_sentence: mean(scored.map(r => r.score.details?.readability?.avg_words_per_sentence)),
      words_per_sentence_fil: mean(fil.map(r => r.score.details?.readability?.avg_words_per_sentence)),
      long_word_pct: mean(scored.map(r => r.score.details?.readability?.long_word_pct)),
      unsupported: mean(scored.filter(r => fresh(r.score)).map(r => r.score.unsupported_rate)),
      agreement: mean(scored.filter(r => fresh(r.score)).map(r => r.score.details?.judge_agreement_pct)),
      stale: scored.filter(r => isStale(r.score)).length,
      checklist: mean(mine.map(r => outputPass(r))),
      latency_s: mean(mine.map(r => (r.output.latency_ms ?? 0) / 1000)),
      tokens: mean(mine.map(r => (r.output.input_tokens ?? 0) + (r.output.output_tokens ?? 0))),
      cost: mine.reduce((a, r) => a + Number(r.output.cost_usd ?? 0), 0),
    }];
  }));
}

/* ---------------- Overall ranking (average rank + Friedman test) ----------------
 * For every test document × language where all three models have current scores:
 *   1. rank the models 1–3 on each criterion (1 = best; ties share the average rank):
 *        fidelity (higher is better), readability (English: Flesch Reading Ease, higher is better;
 *        Filipino: words per sentence, lower is better), unsupported information rate (lower is better)
 *   2. a model's rank for that document = the mean of its three criterion ranks
 * The overall result is each model's mean rank across documents (lower is better).
 * The Friedman test checks whether the differences could be chance (ranks of step 2 within each document).
 */

/** Ranks 1..n (1 = best), ties get the average of the ranks they span. */
export function rankValues(values, lowerIsBetter) {
  const idx = values.map((v, i) => i).sort((a, b) => (lowerIsBetter ? values[a] - values[b] : values[b] - values[a]));
  const ranks = new Array(values.length);
  for (let i = 0; i < idx.length;) {
    let j = i;
    while (j + 1 < idx.length && values[idx[j + 1]] === values[idx[i]]) j++;
    for (let k = i; k <= j; k++) ranks[idx[k]] = (i + j) / 2 + 1;
    i = j + 1;
  }
  return ranks;
}

/** Readability value used for ranking, and whether lower is better. */
const rankReadability = r => (r.language === 'en'
  ? { v: r.score?.details?.readability?.flesch_reading_ease, low: false }
  : { v: r.score?.details?.readability?.avg_words_per_sentence, low: true });

/**
 * Friedman test on ranks within blocks (each block: one rank per model).
 * With 3 models the statistic has 2 degrees of freedom, so p = e^(−χ²/2) exactly (chi-square approximation).
 */
export function friedmanTest(blocks) {
  const n = blocks.length, k = blocks[0]?.length ?? 0;
  if (n < 2 || k < 2) return null;
  const sums = Array.from({ length: k }, (_, j) => blocks.reduce((a, b) => a + b[j], 0));
  let chi2 = (12 / (n * k * (k + 1))) * sums.reduce((a, r) => a + r * r, 0) - 3 * n * (k + 1);
  // Tie correction
  let ties = 0;
  for (const b of blocks) {
    const counts = {};
    for (const r of b) counts[r] = (counts[r] || 0) + 1;
    for (const t of Object.values(counts)) ties += t ** 3 - t;
  }
  const c = 1 - ties / (n * k * (k * k - 1));
  chi2 = c > 0 ? chi2 / c : 0;
  const df = k - 1;
  const p = df === 2 ? Math.exp(-chi2 / 2) : null;
  return { chi2: Math.max(0, chi2), df, p, n };
}

/** Average-rank result for a set of rows (see above). */
export function rankStudy(rows) {
  const groups = {};
  for (const r of rows) (groups[`${r.code}|${r.language}`] ||= []).push(r);
  const blocks = [];
  for (const rs of Object.values(groups)) {
    const ordered = PROVIDERS.map(p => rs.find(x => x.provider === p));
    const complete = ordered.every(r => r?.output && fresh(r.score)
      && r.score.fidelity != null && rankReadability(r).v != null && r.score.unsupported_rate != null);
    if (!complete) continue;
    const rf = rankValues(ordered.map(r => Number(r.score.fidelity)), false);
    const rr = rankValues(ordered.map(r => Number(rankReadability(r).v)), rankReadability(ordered[0]).low);
    const ru = rankValues(ordered.map(r => Number(r.score.unsupported_rate)), true);
    const avg = PROVIDERS.map((_, i) => (rf[i] + rr[i] + ru[i]) / 3);
    const inDoc = rankValues(avg, true);
    blocks.push({
      code: ordered[0].code, language: ordered[0].language,
      ranks: Object.fromEntries(PROVIDERS.map((p, i) => [p, { fidelity: rf[i], readability: rr[i], unsupported: ru[i], avg: avg[i], rank: inDoc[i] }])),
    });
  }
  const models = Object.fromEntries(PROVIDERS.map(p => [p, {
    avg_rank: mean(blocks.map(b => b.ranks[p].avg)),
    fidelity: mean(blocks.map(b => b.ranks[p].fidelity)),
    readability: mean(blocks.map(b => b.ranks[p].readability)),
    unsupported: mean(blocks.map(b => b.ranks[p].unsupported)),
    firsts: blocks.filter(b => b.ranks[p].rank === 1).length,
  }]));
  const order = blocks.length ? [...PROVIDERS].sort((a, b) => models[a].avg_rank - models[b].avg_rank) : [];
  return { blocks, models, order, friedman: friedmanTest(blocks.map(b => PROVIDERS.map(p => b.ranks[p].rank))) };
}

/** Pearson correlation of paired values (null if fewer than 3 pairs). */
export function pearson(pairs) {
  const v = pairs.filter(([a, b]) => a != null && b != null).map(([a, b]) => [Number(a), Number(b)]);
  if (v.length < 3) return { r: null, n: v.length };
  const mx = mean(v.map(x => x[0])), my = mean(v.map(x => x[1]));
  let sxy = 0, sxx = 0, syy = 0;
  for (const [x, y] of v) { sxy += (x - mx) * (y - my); sxx += (x - mx) ** 2; syy += (y - my) ** 2; }
  return { r: sxx && syy ? sxy / Math.sqrt(sxx * syy) : null, n: v.length };
}

/** Do the automatic scores agree with the checklist ratings? (per output, across all models) */
export function agreementWithChecklist(rows) {
  const done = rows.filter(r => r.score && r.reviews.length);
  return [
    { label: 'Fidelity ↔ checklist fidelity items', expect: 'positive', ...pearson(done.map(r => [r.score.fidelity, outputPass(r, 'f')])) },
    { label: 'Words per sentence ↔ checklist readability items', expect: 'negative', ...pearson(done.map(r => [r.score.details?.readability?.avg_words_per_sentence, outputPass(r, 'r')])) },
    { label: 'Unsupported rate ↔ checklist unsupported items', expect: 'negative', ...pearson(done.filter(r => fresh(r.score)).map(r => [r.score.unsupported_rate, outputPass(r, 'u')])) },
  ];
}

/** Farmer survey averages (1–5). */
export function surveySummary(surveys) {
  const items = [['q1', 'Easy to understand'], ['q2', 'Kept the important details'], ['q3', 'Useful for my farm']];
  return { n: surveys.length, items: items.map(([k, l]) => [l, mean(surveys.map(s => s.answers?.[k]))]) };
}

/* ---------------- CSV export ---------------- */

const csvCell = v => {
  if (v == null) return '';
  const s = typeof v === 'number' ? String(Math.round(v * 1000) / 1000) : String(v);
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
const toCsv = (header, lines) => '\uFEFF' + [header, ...lines].map(l => l.map(csvCell).join(',')).join('\r\n'); // BOM: Excel reads UTF-8 (ñ, –)

/** One row per output (test document × language × model), study runs only. */
export function outputsCsv(rows) {
  const header = ['test_code', 'title', 'topic', 'document_type', 'source_words', 'language', 'model_provider', 'model_name', 'prompt_version',
    'study_runs', 'run_date', 'latency_s', 'input_tokens', 'output_tokens', 'cost_usd',
    'fidelity_pct', 'facts_found', 'facts_total', 'missing_facts', 'extra_numbers',
    'flesch_reading_ease', 'flesch_kincaid_grade', 'avg_words_per_sentence', 'avg_letters_per_word', 'long_word_pct',
    'sentences', 'flagged_sentences', 'unsupported_rate_pct', 'judges', 'judge_agreement_pct', 'scoring_version',
    'reviewers', 'checklist_pass_pct', 'checklist_fidelity_pct', 'checklist_readability_pct', 'checklist_unsupported_pct',
    'rank_fidelity', 'rank_readability', 'rank_unsupported', 'avg_rank', 'rank_in_document'];
  const rankOf = {};
  for (const b of rankStudy(rows).blocks) for (const p of PROVIDERS) rankOf[`${b.code}|${b.language}|${p}`] = b.ranks[p];
  const lines = rows.filter(r => r.output).map(r => {
    const o = r.output, s = r.score, d = s?.details ?? {}, f = d.fidelity ?? {}, rd = d.readability ?? {};
    const rk = rankOf[`${r.code}|${r.language}|${r.provider}`] ?? {};
    return [r.code, r.title, r.topic, r.type, r.words, r.language, PROVIDER_NAME[r.provider], o.model_name, o.prompts?.version,
      r.runs, o.created_at, (o.latency_ms ?? 0) / 1000, o.input_tokens, o.output_tokens, Number(o.cost_usd ?? 0),
      s?.fidelity, f.found?.length, f.total, (f.missing ?? []).join('; '), (f.extra_numbers ?? []).join('; '),
      rd.flesch_reading_ease, rd.flesch_kincaid_grade, rd.avg_words_per_sentence, rd.avg_letters_per_word, rd.long_word_pct,
      s?.sentence_count, (s?.flagged_sentences ?? []).length, s?.unsupported_rate,
      (d.judges ?? []).filter(j => j.status !== 'error').map(j => j.model).join('; '), d.judge_agreement_pct, s?.method_version,
      r.reviews.length, outputPass(r), outputPass(r, 'f'), outputPass(r, 'r'), outputPass(r, 'u'),
      rk.fidelity, rk.readability, rk.unsupported, rk.avg, rk.rank];
  });
  return toCsv(header, lines);
}

/** One row per checklist review (for inter-rater agreement). team: from research_team(), for names and languages. */
export function checklistCsv(rows, team = []) {
  const who = Object.fromEntries(team.map(t => [t.reviewer_id, t]));
  const header = ['test_code', 'language', 'model_provider', 'model_name', 'reviewer_name', 'reviewer_language', 'language_match', 'reviewer_id', 'reviewed_at', ...CHECK_ITEMS, 'pass_pct', 'notes'];
  const lines = rows.flatMap(r => r.reviews.map(v => {
    const t = who[v.reviewer_id];
    const match = t?.review_language ? (t.review_language === r.language ? 'yes' : 'no') : '';
    return [r.code, r.language, PROVIDER_NAME[r.provider], r.output?.model_name, t?.name ?? '', t?.review_language ?? '', match, v.reviewer_id, v.created_at,
      ...CHECK_ITEMS.map(k => v.answers?.[k] ?? ''), passRate(v.answers), v.notes ?? ''];
  }));
  return toCsv(header, lines);
}

export function downloadCsv(filename, csv) {
  const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
  const a = Object.assign(document.createElement('a'), { href: url, download: filename });
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
