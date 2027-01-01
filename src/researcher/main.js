/* AgriExplain — Researcher Dashboard (Run screen uses live data when signed in; other screens still sample data) */
import '../styles/base.css';
import '../styles/researcher.css';
import { injectIcons } from '../shared/icons.js';
import { $, $$, icon, toast, esc } from '../shared/ui.js';
import { listMyDocuments, saveDocument } from '../lib/documents.js';
import { extractImageText, openPdf, readPdfPages, closePdfDocument, wordCount, MAX_PAGES_PER_READ } from '../lib/ocr.js';
import { getRunStatus, runComparison, latestOutputs, evaluateOutput, myReview, saveReview } from '../lib/research.js';
import { renderMarkdown } from '../lib/explain.js';
import {
  loadStudy, listTestDocuments, nextTestCode, markTestDocument, unmarkTestDocument, docType, summarize,
  agreementWithChecklist, surveySummary, outputsCsv, checklistCsv, downloadCsv, PROVIDERS, PROVIDER_NAME, LANGS,
  isStale, rankStudy,
} from '../lib/results.js';
import { isConfigured } from '../lib/supabase.js';
import { getSession, signIn, signOut, getProfile, friendlyError, initials } from '../lib/auth.js';
import { captchaToken } from '../lib/captcha.js';

injectIcons();
const pct = (a, b) => Math.round((a / b) * 100);

/* ---------- Sample data ---------- */
const models = [
  { id: 'chatgpt', name: 'ChatGPT', short: 'C', color: 'var(--m1)', fid: 91, read: 84, unsup: 4.2, pass: 86, runs: 13, time: 3.4, tokens: 412, cost: 0.0041 },
  { id: 'gemini',  name: 'Gemini',  short: 'G', color: 'var(--m2)', fid: 88, read: 87, unsup: 6.8, pass: 79, runs: 12, time: 2.6, tokens: 388, cost: 0.0061 },
  { id: 'claude',  name: 'Claude',  short: 'A', color: 'var(--m3)', fid: 94, read: 82, unsup: 1.3, pass: 92, runs: 11, time: 3.9, tokens: 436, cost: 0.0052 },
];
const TOTAL_RUNS = 8 * 2; // 8 documents × 2 languages, per model

const docs = [
  { id: 'D01', title: 'Rice fertilizer schedule', topic: 'Rice', type: 'Phone photo', words: 62, runs: 6, checks: 6 },
  { id: 'D02', title: 'Corn borer management', topic: 'Corn', type: 'PDF (text)', words: 318, runs: 6, checks: 6 },
  { id: 'D03', title: 'Compost preparation steps', topic: 'Soil', type: 'Scanned PDF', words: 254, runs: 6, checks: 6 },
  { id: 'D04', title: 'Mango flower induction', topic: 'Fruit', type: 'PDF (text)', words: 401, runs: 6, checks: 4 },
  { id: 'D05', title: 'Tilapia pond water quality', topic: 'Fishery', type: 'Image', words: 187, runs: 6, checks: 3 },
  { id: 'D06', title: 'Swine vaccination schedule', topic: 'Livestock', type: 'Phone photo', words: 226, runs: 4, checks: 0 },
  { id: 'D07', title: 'Tomato drip irrigation', topic: 'Vegetables', type: 'PDF (text)', words: 289, runs: 2, checks: 0 },
  { id: 'D08', title: 'Fall armyworm field guide', topic: 'Corn', type: 'Scanned PDF', words: 344, runs: 0, checks: 0 },
];

const source = 'Apply 14-14-14 complete fertilizer at the rate of 4 bags (50 kg/bag) per hectare as basal application, incorporated into the soil during final harrowing. Topdress with 46-0-0 (urea) at 1–2 bags/ha at early panicle initiation (EPI), approximately 45–50 days after transplanting (DAT). Maintain 2–3 cm floodwater during application to minimize volatilization losses.';

const prompt = `You are helping Filipino farmers understand agricultural documents.
Rewrite the SOURCE TEXT below in simple {LANGUAGE} that a farmer with basic schooling can understand.

Rules:
- Keep every fact, number, unit, timing and step from the source.
- Do not add any information, advice or claims that are not in the source.
- Use short sentences. Explain or replace technical terms.
- Keep steps in the same order, as a numbered list when there are steps.

SOURCE TEXT:
{TEXT}`;

const outputs = {
  chatgpt: {
    en: `<p>This guide tells you <strong>when</strong> and <strong>how much</strong> fertilizer to put on your rice field.</p><ol>
      <li><strong>Before planting:</strong> mix 4 sacks (50 kg each) of complete fertilizer (14-14-14) into every hectare during the last harrowing.</li>
      <li><strong>About 45–50 days after transplanting:</strong> when the rice starts forming its grain head, add 1 to 2 sacks of urea (46-0-0) per hectare.</li>
      <li><strong>While applying urea:</strong> keep 2–3 cm of water in the field so less fertilizer is lost to the air.</li></ol>`,
    fil: `<p>Sinasabi ng gabay na ito <strong>kailan</strong> at <strong>gaano karami</strong> ang abonong ilalagay sa palayan.</p><ol>
      <li><strong>Bago magtanim:</strong> ihalo sa lupa ang 4 na sako (50 kg bawat isa) ng complete fertilizer (14-14-14) sa bawat ektarya habang huling nagsusuyod.</li>
      <li><strong>Mga 45–50 araw matapos maglipat-tanim:</strong> kapag nagsisimula nang mabuo ang uhay, maglagay ng 1 hanggang 2 sakong urea (46-0-0) bawat ektarya.</li>
      <li><strong>Habang naglalagay ng urea:</strong> panatilihin ang 2–3 cm na tubig sa palayan para hindi masayang ang abono.</li></ol>`,
    scores: { fid: 92, read: 85, unsup: 0, flagged: 0, sentences: 4 },
  },
  gemini: {
    en: `<p>Feed your rice in two rounds.</p><ol>
      <li><strong>First round:</strong> at the last harrowing, mix 4 bags of 14-14-14 fertilizer into each hectare of soil.</li>
      <li><strong>Second round:</strong> 45–50 days after transplanting, spread 1–2 bags of urea per hectare. <mark class="flagged" title="Not found in the source">This can raise your harvest by up to 30%.</mark></li>
      <li>Keep a little water (2–3 cm) in the field when you spread the urea.</li></ol>`,
    fil: `<p>Dalawang beses mag-abono sa palay.</p><ol>
      <li><strong>Unang abono:</strong> sa huling pagsusuyod, ihalo ang 4 na sako ng 14-14-14 sa bawat ektarya.</li>
      <li><strong>Ikalawang abono:</strong> 45–50 araw matapos maglipat-tanim, magsabog ng 1–2 sakong urea bawat ektarya. <mark class="flagged" title="Wala sa orihinal">Maaari nitong itaas ang ani nang hanggang 30%.</mark></li>
      <li>Panatilihin ang kaunting tubig (2–3 cm) sa palayan habang nagsasabog ng urea.</li></ol>`,
    scores: { fid: 86, read: 90, unsup: 20, flagged: 1, sentences: 5 },
  },
  claude: {
    en: `<p>Fertilize your rice field two times.</p><ol>
      <li><strong>At the last harrowing, before planting:</strong> mix 4 sacks of complete fertilizer (14-14-14, 50 kg per sack) into each hectare of soil.</li>
      <li><strong>45 to 50 days after transplanting:</strong> this is when the young grain head (panicle) begins to form. Add 1 to 2 sacks of urea (46-0-0) per hectare.</li>
      <li><strong>Keep 2 to 3 cm of water</strong> in the field when you add the urea. This stops the fertilizer from escaping into the air as gas.</li></ol>`,
    fil: `<p>Dalawang beses mag-abono sa palayan.</p><ol>
      <li><strong>Sa huling pagsusuyod, bago magtanim:</strong> ihalo sa lupa ang 4 na sako ng complete fertilizer (14-14-14, 50 kg bawat sako) sa bawat ektarya.</li>
      <li><strong>45 hanggang 50 araw matapos maglipat-tanim:</strong> dito nagsisimulang mabuo ang uhay. Maglagay ng 1 hanggang 2 sakong urea (46-0-0) bawat ektarya.</li>
      <li><strong>Panatilihin ang 2 hanggang 3 cm na tubig</strong> sa palayan habang naglalagay ng urea, para hindi sumingaw ang abono.</li></ol>`,
    scores: { fid: 95, read: 83, unsup: 0, flagged: 0, sentences: 6 },
  },
};

const checklist = [
  { group: 'Source fidelity and information preservation', items: [
    ['f1', 'All key facts from the source are present'],
    ['f2', 'Numbers, rates and units are correct'],
    ['f3', 'Steps and timing are in the correct order'],
    ['f4', 'No meaning was changed or reversed'],
  ]},
  { group: 'Readability and understandability', items: [
    ['r1', 'Uses short, simple sentences'],
    ['r2', 'Technical terms are explained or replaced'],
    ['r3', 'Suitable for a farmer with basic schooling'],
    ['r4', 'Language or translation sounds natural'],
  ]},
  { group: 'Unsupported information', items: [
    ['u1', 'No added claims, numbers or results'],
    ['u2', 'No added advice, warnings or recommendations'],
  ]},
];

const activity = [
  ['check', 'Checklist submitted for D03 · Claude (EN)', '12 min ago'],
  ['play', 'Comparison run on D01 · Filipino', '35 min ago'],
  ['upload', 'Added D08 · Fall armyworm field guide', '1 h ago'],
  ['flag', 'Gemini output on D02 (FIL) flagged 2 unsupported sentences', 'Yesterday'],
  ['coin', 'OpenAI credit passed 30% used', 'Yesterday'],
];

const survey = { n: 42, items: [['Easy to understand', 4.4], ['Kept the important details', 4.1], ['Useful for my farm', 4.5]] };
const agreement = [['Source fidelity', 0.74], ['Readability', 0.62], ['Unsupported info', 0.81]];

/* ---------- State ---------- */
const state = { resLang: 'all', lang: 'en', checkModel: 'claude', docFilter: 'All', answers: {}, outModel: 'claude', sideBySide: false };

/* ---------- Overview ---------- */
function renderOverview() {
  if (live.study) return renderOverviewLive();
  const runs = models.reduce((a, m) => a + m.runs, 0);
  const checks = docs.reduce((a, d) => a + d.checks, 0);
  $('#kpis').innerHTML = [
    ['files', String(docs.length), 'Test documents', '1 added this week'],
    ['play', `${runs}/${TOTAL_RUNS * 3}`, 'Model outputs', `${pct(runs, TOTAL_RUNS * 3)}% of the study`],
    ['clipboard', String(checks), 'Checklists done', `${runs - checks} waiting`],
    ['users', String(survey.n), 'Farmer surveys', 'From the Farmer Dashboard'],
  ].map(([ic, v, l, s]) => `<div class="kpi"><span class="kpi-icon">${icon(ic)}</span><b>${v}</b><span>${l}</span><small>${s}</small></div>`).join('');

  const credits = [
    ['OpenAI · ChatGPT', 'Prepaid credit', 0.36, 5, '$'],
    ['Anthropic · Claude', 'Prepaid credit', 1.14, 5, '$'],
    ['Google · Gemini', 'Prepaid credit', 0.41, 5, '$'],
  ];
  $('#credits').innerHTML = credits.map(([name, kind, used, lim, cur]) => {
    const p = pct(used, lim);
    const fmt = x => cur ? `${cur}${x.toFixed(2)}` : x;
    return `<div class="credit">
      <div class="credit-top"><b>${name}</b><span>${fmt(used)} <small>of ${fmt(lim)}</small></span></div>
      <div class="bar"><i style="width:${p}%;background:${p > 80 ? 'var(--warn)' : 'var(--green)'}"></i></div>
      <small>${kind} · ${100 - p}% left</small>
    </div>`;
  }).join('') + `<p class="fine">Each model has its own $5 budget. Runs stop at 95% so a budget is never overspent.</p>`;

  $('#runProgress').innerHTML = models.map(m => `
    <div class="bar-row wide"><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span>
      <span class="bar"><i style="width:${pct(m.runs, TOTAL_RUNS)}%;background:${m.color}"></i></span>
      <em>${m.runs}/${TOTAL_RUNS}</em></div>`).join('');

  $('#activity').innerHTML = activity.map(([ic, t, w]) => `<li><span class="act-icon">${icon(ic)}</span><span>${t}</span><small>${w}</small></li>`).join('');
}

/* ---------- Documents ---------- */
function renderDocs() {
  if (live.study) return renderDocsLive();
  const filters = ['All', 'Not started', 'In progress', 'Complete'];
  $('#docFilters').innerHTML = filters.map(f => `<button class="${f === state.docFilter ? 'on' : ''}" data-df="${f}">${f}</button>`).join('');
  const status = d => d.runs === 0 ? 'Not started' : d.runs === 6 && d.checks === 6 ? 'Complete' : 'In progress';
  const q = $('#docSearch').value.toLowerCase();
  const list = docs.filter(d => (state.docFilter === 'All' || status(d) === state.docFilter) && (d.title + d.topic + d.id).toLowerCase().includes(q));
  const cols = ['ID', 'Document', 'Type', 'Words', 'Runs', 'Checklists', 'Status'];
  $('#docTable').innerHTML = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    list.map(d => {
      const s = status(d);
      const cls = s === 'Complete' ? 'good' : s === 'In progress' ? 'warn' : 'plain';
      const cells = [d.id, `<b>${d.title}</b><small class="block">${d.topic}</small>`, d.type, d.words, `${d.runs}/6`, `${d.checks}/6`, `<span class="chip ${cls}">${s}</span>`];
      return `<tr data-doc="${d.id}">${cells.map((c, i) => `<td data-l="${cols[i]}">${c}</td>`).join('')}</tr>`;
    }).join('')}</tbody>`;
}

/* ---------- Run ---------- */
// Live mode (signed-in researcher): real documents, real runs. Otherwise the sample data above.
const PROVIDER_OF = { chatgpt: 'openai', gemini: 'gemini', claude: 'anthropic' };
const KEY_OF = { openai: 'OPENAI_API_KEY', gemini: 'GEMINI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
const live = { on: false, status: null, statusError: '', scoring: new Set(), scoreProgress: {}, scoreErrors: {}, factView: new Set(), items: [], extractionId: null, outputs: {}, running: new Set(), errors: {}, pdf: null, file: null };
const money = n => (n < 0.01 && n > 0 ? '<$0.01' : '$' + n.toFixed(2));
const currentItem = () => live.items.find(i => i.extractionId === live.extractionId);

function renderRun() {
  if (!live.on) {
    $('#runDoc').innerHTML = docs.map(d => `<option value="${d.id}">${d.id} · ${d.title}</option>`).join('');
    $('#promptText').textContent = prompt;
    $('#sourceText').textContent = source;
    $('#sourceMeta').textContent = 'D01 · Rice fertilizer schedule · Phone photo · OCR confidence 94% · 62 words';
    renderOutputs();
    return;
  }
  const st = live.status;
  $('#runDoc').innerHTML = live.items.length
    ? live.items.map(i => `<option value="${i.extractionId}" ${i.extractionId === live.extractionId ? 'selected' : ''}>${esc(i.label)}</option>`).join('')
    : '<option value="">No documents yet: add one</option>';
  $('#promptText').textContent = st?.prompt?.template ?? '';
  if (!st) {
    $('#modelStatus').innerHTML = `<div class="out-state err">${icon('info')}<span>Could not check the models: ${esc(live.statusError || 'no answer from the server')}</span><button class="btn outline" type="button" id="statusRetry">Try again</button></div>`;
  }
  if (st) {
    $('#runSettings').innerHTML = `
      <span class="chip ${st.prompt.is_frozen ? '' : 'warn'}">${icon('lock')}Prompt ${esc(st.prompt.version)} · ${st.prompt.is_frozen ? 'frozen (study runs)' : 'draft (pilot runs)'}</span>
      <span class="chip plain">Temperature: each model's default</span>
      <span class="chip plain">Max output ${st.max_output_tokens.toLocaleString()} tokens</span>
      <span class="chip plain">Model versions saved with each run</span>`;
    $('#modelStatus').innerHTML = orderedModels().map(m => {
      const p = st.providers[PROVIDER_OF[m.id]];
      const use = PROVIDER_OF[m.id] === 'gemini' && !Number(p.budget_usd)
        ? (p.daily_limit ? `${Math.max(0, p.daily_limit - p.requests_today)} of ${p.daily_limit} free requests left today` : 'free tier')
        : (p.budget_usd ? `${money(p.spent_usd)} of $${Number(p.budget_usd).toFixed(2)} credit used` : `${money(p.spent_usd)} used`);
      return `<div class="ms ${p.connected ? 'on' : 'off'}">
        <span class="avatar" style="background:${m.color}">${m.short}</span>
        <div><b>${m.name}</b><small>${esc(p.model)}</small></div>
        <span class="ms-state">${p.connected ? `${icon('check')}Connected` : 'Not connected yet'}</span>
        <small class="ms-use">${p.connected ? use : `Add ${KEY_OF[PROVIDER_OF[m.id]]} in Supabase secrets`}</small>
      </div>`;
    }).join('');
    const n = models.filter(m => st.providers[PROVIDER_OF[m.id]].connected).length;
    $('#runBtn').innerHTML = `${icon('play')}${n === 3 ? 'Run all three models' : n ? `Run ${n} connected model${n > 1 ? 's' : ''}` : 'No models connected'}`;
    $('#runNote').textContent = st.prompt.is_frozen ? 'Results count as study data.' : 'Draft prompt: results are saved as pilot runs, not study data.';
  }
  const item = currentItem();
  $('#sourceText').textContent = item?.text ?? 'Add a document to start.';
  $('#sourceMeta').textContent = item?.meta ?? '';
  renderOutputs();
}

const NAME_OF = { openai: 'ChatGPT', anthropic: 'Claude', gemini: 'Gemini' };
const LABEL_TEXT = { supported: 'Supported', unsupported: 'Unsupported', not_a_claim: 'Not a claim' };

/** Score tiles, missing facts and judge info for one output. */
function scoreBlock(p, o) {
  const s = o.score;
  if (live.scoring.has(p)) {
    const pr = live.scoreProgress[p];
    return `<div class="out-state"><span class="spinner sm"></span>Scoring and fact-checking…${pr ? ` ${pr.done} of ${pr.total} fact checks done` : ''}</div>`;
  }
  if (live.scoreErrors[p]) return `<div class="out-state err">${icon('info')}<span>${esc(live.scoreErrors[p])}</span></div><button class="btn outline block" type="button" data-score="${p}">Try scoring again</button>`;
  if (!s) return `<button class="btn outline block" type="button" data-score="${p}">${icon('chart')}Score this output</button>`;
  const d = s.details || {};
  const f = d.fidelity || {};
  const r = d.readability || {};
  const flagged = (s.flagged_sentences || []).length;
  const readTile = s.readability_method === 'flesch-reading-ease'
    ? `<div><b>${Math.round(s.readability)}</b><small>Reading ease</small><em>Grade ${r.flesch_kincaid_grade ?? '—'}</em></div>`
    : `<div><b>${s.readability ?? '—'}</b><small>Words / sentence</small><em>${r.long_word_pct ?? '—'}% long words</em></div>`;
  const judges = (d.judges || []);
  const stale = isStale(s)
    ? `<div class="out-state err">${icon('info')}<span>Fact-checked with the older setting (Gemini at default thinking). Its unsupported rate is left out of Results until you score it again.</span></div><button class="btn outline block" type="button" data-score="${p}">Update fact check (only Gemini runs again)</button>`
    : '';
  const judgeLine = judges.map(j => `${NAME_OF[j.provider]}${j.status === 'error' ? ` (failed: ${esc(j.error || '')})` : j.status === 'pending' ? ' (not done yet)' : ''}`).join(' and ');
  return `
    ${stale}
    ${flagged ? `<div class="flag-note">${icon('flag')}<span>${flagged} of ${s.sentence_count} sentences flagged as not supported by the source</span></div>` : ''}
    <div class="mini-scores">
      <div><b>${s.fidelity == null ? '—' : Math.round(s.fidelity) + '%'}</b><small>Fidelity</small><em>${f.total ? `${f.found.length} of ${f.total} facts` : 'no numbers in source'}</em></div>
      ${readTile}
      <div><b class="${s.unsupported_rate ? 'bad' : ''}">${s.unsupported_rate == null ? '—' : Math.round(s.unsupported_rate) + '%'}</b><small>Unsupported</small><em>${s.unsupported_rate == null ? (judges.some(j => j.status !== 'ok' && j.status !== 'partial') ? 'needs both fact checks' : 'not checked') : `${flagged} of ${s.sentence_count}`}</em></div>
    </div>
    ${f.missing?.length ? `<p class="facts-line miss">${icon('x')}<span>Missing facts: ${f.missing.map(esc).join(', ')}</span></p>` : ''}
    ${f.extra_numbers?.length ? `<p class="facts-line">${icon('info')}<span>Numbers not in the source: ${f.extra_numbers.map(esc).join(', ')}</span></p>` : ''}
    <p class="out-foot">${icon('check')}Fact-checked by ${judgeLine || 'no judges'}${d.judge_agreement_pct != null ? ` · judges agree on ${Math.round(d.judge_agreement_pct)}% of sentences` : ''}</p>
    <div class="score-actions">
      <button class="btn outline" type="button" data-factview="${p}" aria-pressed="${live.factView.has(p)}">${live.factView.has(p) ? 'Show explanation' : 'Show fact check'}</button>
      <button class="btn ghost" type="button" data-score="${p}" data-force="1">Score again</button>
    </div>`;
}

/** The output split into sentences, each with the judges' labels and reasons. */
function factCheckView(o) {
  const rows = o.score?.details?.sentences || [];
  if (!rows.length) return '<p class="out-foot">No fact check yet.</p>';
  return `<ol class="fact-list">${rows.map(r => {
    const vs = Object.entries(r.verdicts || {});
    return `<li class="${r.flagged ? 'flagged' : ''}">
      <p>${esc(r.text)}</p>
      ${vs.map(([j, v]) => `<span class="verdict ${v.label}"><b>${NAME_OF[j]}:</b> ${LABEL_TEXT[v.label]}${v.reason ? ` · ${esc(v.reason)}` : ''}</span>`).join('')}
    </li>`;
  }).join('')}</ol>`;
}

function outputBody(m) {
  const p = PROVIDER_OF[m.id];
  const o = live.outputs[p];
  const connected = live.status?.providers[p]?.connected;
  if (live.running.has(p)) return `<div class="out-state"><span class="spinner sm"></span>Running ${m.name}…</div>`;
  if (live.errors[p]) {
    return `<div class="out-state err">${icon('info')}<span>${esc(live.errors[p])}</span></div>
      <button class="btn outline block" type="button" data-rerun="${p}">Try again</button>`;
  }
  if (!o) return `<div class="out-state">${connected === false ? `Not connected yet. Add <code>${KEY_OF[p]}</code> in Supabase → Edge Functions → Secrets.` : 'Not run yet for this language.'}</div>`;
  return `
    ${o.fallback_used ? `<div class="flag-note">${icon('flag')}<span>Claude declined; another Claude model (${esc(o.model)}) answered. Exclude from the comparison.</span></div>` : ''}
    ${o.title ? `<h3 class="out-title">${esc(o.title)}</h3>` : ''}
    ${live.factView.has(p) ? factCheckView(o) : `<article class="explain plain">${renderMarkdown(o.explanation)}</article>`}
    ${!live.factView.has(p) && o.key_terms?.length ? `<dl class="out-terms">${o.key_terms.map(t => `<div><dt>${esc(t.term)}</dt><dd>${esc(t.meaning)}</dd></div>`).join('')}</dl>` : ''}
    <p class="out-foot">${esc(o.model)} · ${o.run_type ?? ''} · ${new Date(o.created_at).toLocaleString('en-PH', { dateStyle: 'medium', timeStyle: 'short' })}</p>
    ${scoreBlock(p, o)}
    <a class="btn outline block" href="#checklist" data-check="${m.id}"><svg><use href="#i-clipboard"/></svg>Verify with checklist</a>`;
}

// Outputs: one card at a time, Claude first. Switch with the tabs, a swipe, or the arrow keys.
const OUTPUT_ORDER = ['claude', 'chatgpt', 'gemini'];
const orderedModels = () => OUTPUT_ORDER.map(id => models.find(m => m.id === id));

function tabState(m) {
  if (!live.on) return 'done';
  const p = PROVIDER_OF[m.id];
  if (live.running.has(p)) return 'running';
  if (live.scoring.has(p)) return 'scoring';
  if (live.errors[p]) return 'error';
  if (live.outputs[p]) return 'done';
  return live.status?.providers[p]?.connected === false ? 'off' : 'empty';
}
const TAB_LABEL = { scoring: 'Scoring…', running: 'Running…', error: 'Error', done: 'Done', off: 'Not connected', empty: 'Not run' };

function cardHtml(m) {
  if (live.on) {
    const o = live.outputs[PROVIDER_OF[m.id]];
    const sub = o
      ? `${(o.latency_ms / 1000).toFixed(1)}s · ${(o.input_tokens + o.output_tokens).toLocaleString()} tokens · ${o.cost_usd ? money(o.cost_usd) : 'free tier'}`
      : esc(live.status?.providers[PROVIDER_OF[m.id]]?.model ?? '');
    return `<section class="panel out" data-model="${m.id}">
      <header class="out-head"><span class="avatar" style="background:${m.color}">${m.short}</span><div><b>${m.name}</b><small>${sub}</small></div></header>
      ${outputBody(m)}
    </section>`;
  }
  const o = outputs[m.id];
  return `<section class="panel out" data-model="${m.id}">
    <header class="out-head">
      <span class="avatar" style="background:${m.color}">${m.short}</span>
      <div><b>${m.name}</b><small>${m.time}s · ${m.tokens} tokens · ${m.cost ? '$' + m.cost.toFixed(4) : 'free tier'}</small></div>
    </header>
    ${o.scores.flagged ? `<div class="flag-note">${icon('flag')}<span>${o.scores.flagged} of ${o.scores.sentences} sentences not supported by the source</span></div>` : ''}
    <article class="explain plain">${o[state.lang]}</article>
    ${scoreTiles(o.scores)}
    <a class="btn outline block" href="#checklist" data-check="${m.id}"><svg><use href="#i-clipboard"/></svg>Verify with checklist</a>
  </section>`;
}

function renderOutputs() {
  $$('#runLang button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));
  const list = orderedModels();
  const i = Math.max(0, OUTPUT_ORDER.indexOf(state.outModel));
  const tabs = list.map((m, k) => {
    const st = tabState(m);
    return `<button type="button" role="tab" id="otab-${m.id}" aria-selected="${k === i}" aria-controls="outCard" tabindex="${k === i ? 0 : -1}"
      class="otab ${k === i ? 'on' : ''}" data-out="${m.id}" style="--mc:${m.color}">
      <span class="avatar" style="background:${m.color}">${m.short}</span>
      <span class="otab-text"><b>${m.name}</b><small class="ost ${st}">${st === 'running' || st === 'scoring' ? '<span class="spinner sm"></span>' : ''}${TAB_LABEL[st]}</small></span>
    </button>`;
  }).join('');
  $('#outputs').classList.toggle('side', state.sideBySide);
  $('#outputs').innerHTML = `
    <div class="out-bar">
      <div class="otabs" role="tablist" aria-label="Model outputs">${tabs}</div>
      <button type="button" class="btn outline side-toggle" id="sideToggle" aria-pressed="${state.sideBySide}">${state.sideBySide ? 'One at a time' : 'Side by side'}</button>
    </div>
    ${state.sideBySide
      ? `<div class="out-grid">${list.map(cardHtml).join('')}</div>`
      : `<div id="outCard" role="tabpanel" aria-labelledby="otab-${list[i].id}">${cardHtml(list[i])}
          <p class="swipe-hint">${i + 1} of ${list.length} · swipe or use the tabs to see ${list[(i + 1) % list.length].name}</p></div>`}`;
}

function showModel(id, focus = false) {
  if (!OUTPUT_ORDER.includes(id) || id === state.outModel) return;
  state.outModel = id;
  renderOutputs();
  if (focus) $(`#otab-${id}`)?.focus();
  const bar = $('.out-bar');
  if (bar && bar.getBoundingClientRect().top < 0) bar.scrollIntoView({ block: 'start' }); // jump back to the top of the card
}
const stepModel = (d, focus) => showModel(OUTPUT_ORDER[(OUTPUT_ORDER.indexOf(state.outModel) + d + OUTPUT_ORDER.length) % OUTPUT_ORDER.length], focus);

// Keep the model tabs just below the pinned top bar on phones (the sidebar takes over at 900px)
function setHeadHeight() {
  const h = matchMedia('(min-width: 900px)').matches ? 0 : $('.r-side').offsetHeight;
  document.documentElement.style.setProperty('--r-head', h + 'px');
}
addEventListener('resize', setHeadHeight);
new ResizeObserver(setHeadHeight).observe($('.r-side'));

// Swipe left/right on the card (touch screens)
let touch = null;
$('#outputs').addEventListener('touchstart', e => {
  if (state.sideBySide || !e.target.closest('#outCard')) return;
  touch = { x: e.touches[0].clientX, y: e.touches[0].clientY };
}, { passive: true });
$('#outputs').addEventListener('touchend', e => {
  if (!touch) return;
  const dx = e.changedTouches[0].clientX - touch.x, dy = e.changedTouches[0].clientY - touch.y;
  touch = null;
  if (Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.5) stepModel(dx < 0 ? 1 : -1);
}, { passive: true });

// Arrow keys on the tabs
$('#outputs').addEventListener('keydown', e => {
  if (!e.target.closest('.otab')) return;
  if (e.key === 'ArrowRight') { e.preventDefault(); stepModel(1, true); }
  if (e.key === 'ArrowLeft') { e.preventDefault(); stepModel(-1, true); }
});

/* Live data */
async function loadRunDocs(selectId) {
  const [mine, tests] = await Promise.all([listMyDocuments(100), listTestDocuments().catch(() => [])]);
  live.myDocs = mine;
  const toItems = (d, isTest) => (d.extractions || []).map(ex => {
    const text = ex.edited_text ?? ex.raw_text ?? '';
    const pages = ex.page_from ? ` · pp. ${ex.page_from}–${ex.page_to}` : '';
    return {
      extractionId: ex.id,
      docId: d.id,
      label: `${isTest ? d.test_code + ' · ' : ''}${d.title}${ex.section_title ? ' · ' + ex.section_title : ''}${pages}`,
      text,
      meta: [isTest ? `Test document ${d.test_code}${d.topic ? ' · ' + d.topic : ''}` : 'Not in the study', docType(d, ex), ex.method === 'ocr' ? `OCR${ex.confidence ? ' ' + Math.round(ex.confidence) + '%' : ''}` : 'PDF text', `${wordCount(text)} words`].join(' · '),
    };
  });
  live.items = [...tests.flatMap(d => toItems(d, true)), ...mine.flatMap(d => toItems(d, false))];
  live.extractionId = selectId ?? (live.items.some(i => i.extractionId === live.extractionId) ? live.extractionId : live.items[0]?.extractionId ?? null);
}

async function refreshStatus() {
  try {
    live.status = await getRunStatus();
    live.statusError = '';
  } catch (err) {
    console.error(err);
    live.statusError = err.message;
  }
  if (live.study) renderOverview(); // the API credits card on Overview uses this status too
}

async function loadOutputs() {
  live.outputs = {};
  live.errors = {};
  live.scoreErrors = {};
  live.factView.clear();
  renderOutputs();
  if (!live.extractionId) return;
  const id = live.extractionId, lang = state.lang;
  try {
    const found = await latestOutputs(id, lang);
    if (id === live.extractionId && lang === state.lang) { live.outputs = found; renderOutputs(); renderChecklist(); }
  } catch (err) { console.error(err); toast('Could not load saved outputs.'); }
}

async function startLive() {
  live.on = true;
  live.userId = (await getSession().catch(() => null))?.user?.id ?? null;
  refreshStudy();
  $('#sourceText').textContent = 'Loading…';
  $('#outputs').innerHTML = '';
  await Promise.all([refreshStatus(), loadRunDocs().catch(err => { console.error(err); toast('Could not load your documents.'); })]);
  renderRun();
  loadOutputs();
}

/** Scores one output: each fact-check model runs as its own request, then the scores are combined. force = score again. */
async function scoreOutput(p, force = false) {
  const o = live.outputs[p];
  if (!o) return;
  const id = o.id;
  const current = () => live.outputs[p]?.id === id;
  live.scoring.add(p);
  delete live.scoreErrors[p];
  const judges = ['gemini', 'openai', 'anthropic'].filter(j => j !== p); // never the model that wrote it
  live.scoreProgress[p] = { done: 0, total: judges.length };
  renderOutputs();
  const failures = [];
  try {
    await Promise.all(judges.map(judge =>
      evaluateOutput(id, { judge, force })
        .catch(err => failures.push(err.message))
        .finally(() => { live.scoreProgress[p].done++; if (current()) renderOutputs(); })));
    const { score } = await evaluateOutput(id); // combine whatever was saved
    if (current()) {
      live.outputs[p].score = score;
      if (failures.length) live.scoreErrors[p] = failures[0];
    }
  } catch (err) {
    if (current()) live.scoreErrors[p] = err.message;
  } finally {
    live.scoring.delete(p);
    delete live.scoreProgress[p];
    renderOutputs();
  }
}

async function runModels(providers) {
  if (!live.extractionId) { toast('Add or choose a document first.'); return; }
  const id = live.extractionId, lang = state.lang;
  providers.forEach(p => { live.running.add(p); delete live.errors[p]; });
  renderOutputs();
  $('#runBtn').disabled = true;
  try {
    const res = await runComparison(id, lang, providers, $('#runForce').checked);
    for (const r of res.results) {
      if (id !== live.extractionId || lang !== state.lang) break;
      if (r.explanation) live.outputs[r.provider] = { ...r.explanation, run_type: res.run_type };
      else live.errors[r.provider] = r.error;
    }
    const cached = res.results.filter(r => r.status === 'cached').length;
    if (cached) toast(`${cached} model${cached > 1 ? 's were' : ' was'} already run on this text: showing the saved output. Tick "Run again" to make a new one.`);
  } catch (err) {
    providers.forEach(p => { live.errors[p] = err.message; });
  } finally {
    providers.forEach(p => live.running.delete(p));
    $('#runBtn').disabled = false;
    renderOutputs();
    // Score every new output that has no scores yet (fact checks run in parallel)
    const toScore = providers.filter(p => live.outputs[p] && !live.outputs[p].score);
    await Promise.all(toScore.map(p => scoreOutput(p)));
    await refreshStatus();
    renderRun();
    refreshStudySoon();
  }
}

/* Add a document (photo, image or PDF) from the Run screen */
function addStatus(text) { $('#addDocStatus').textContent = text; }
const progress = (fraction, label) => addStatus(`${label || 'Reading'}${fraction != null ? ` · ${Math.round(fraction * 100)}%` : ''}…`);

async function saveAdded(file, result) {
  if (wordCount(result.text) < 3) throw new Error('No text was found in this file.');
  addStatus('Saving…');
  const kind = file.type === 'application/pdf' ? 'pdf_upload' : 'image_upload';
  const { extraction } = await saveDocument({ file, kind, result: { ...result, upload: file }, keepFile: true });
  await loadRunDocs(extraction.id);
  closeAdd();
  renderRun();
  loadOutputs();
  toast('Document added. Check the source text, then run the models.');
}

function closeAdd() {
  if (live.pdf) closePdfDocument(live.pdf.pdf);
  live.pdf = null; live.file = null;
  $('#addDocPanel').hidden = true;
  $('#addDocPages').hidden = true;
  $('#addDocInput').value = '';
}

$('#addDocInput').addEventListener('change', async e => {
  const file = e.target.files[0];
  if (!file) return;
  if (!live.on) { toast('Sign in to add documents.'); return; }
  if (location.hash !== '#run') location.hash = 'run';
  closeAdd();
  live.file = file;
  $('#addDocPanel').hidden = false;
  $('#addDocMeta').textContent = file.name;
  try {
    if (file.type === 'application/pdf') {
      addStatus('Opening the PDF…');
      live.pdf = await openPdf(file);
      const n = live.pdf.pageCount;
      if (n <= MAX_PAGES_PER_READ) {
        await saveAdded(file, await readPdfPages(live.pdf.pdf, 1, n, progress));
      } else {
        $('#addDocMeta').textContent = `${file.name} · ${n} pages. Choose up to ${MAX_PAGES_PER_READ} pages to read.`;
        $('#addFrom').value = 1; $('#addTo').value = MAX_PAGES_PER_READ;
        $('#addFrom').max = $('#addTo').max = n;
        $('#addDocPages').hidden = false;
        addStatus('');
      }
    } else {
      await saveAdded(file, await extractImageText(file, progress));
    }
  } catch (err) {
    console.error(err);
    addStatus(err.message || 'This file could not be read.');
  }
});

$('#addReadBtn').addEventListener('click', async () => {
  const n = live.pdf?.pageCount ?? 0;
  const from = Number($('#addFrom').value), to = Number($('#addTo').value);
  if (!(from >= 1 && to >= from && to <= n)) { addStatus(`Choose pages between 1 and ${n}.`); return; }
  if (to - from + 1 > MAX_PAGES_PER_READ) { addStatus(`Choose at most ${MAX_PAGES_PER_READ} pages at a time.`); return; }
  $('#addReadBtn').disabled = true;
  try {
    await saveAdded(live.file, await readPdfPages(live.pdf.pdf, from, to, progress));
  } catch (err) {
    console.error(err);
    addStatus(err.message || 'These pages could not be read.');
  } finally {
    $('#addReadBtn').disabled = false;
  }
});
$('#addCancelBtn').addEventListener('click', closeAdd);

$('#runDoc').addEventListener('change', e => {
  if (!live.on) return;
  live.extractionId = e.target.value || null;
  renderRun();
  loadOutputs();
});

function scoreTiles(s) {
  return `<div class="mini-scores">
    <div><b>${s.fid}%</b><small>Fidelity</small></div>
    <div><b>${s.read}</b><small>Readability</small></div>
    <div><b class="${s.unsup ? 'bad' : ''}">${s.unsup}%</b><small>Unsupported</small></div>
  </div>`;
}

/* ---------- Checklist ---------- */
// Live mode: reviews the real outputs of the document and language chosen on the Run screen.
const CHECK_OPTS = [['yes', 'Yes'], ['no', 'No'], ['na', 'N/A']];
const CHECK_TOTAL = () => checklist.reduce((a, g) => a + g.items.length, 0);
live.reviews = {}; // explanation id → saved review (null = none yet)

function checkItemsHtml(ans) {
  return checklist.map(g => `
    <fieldset class="check-group">
      <legend>${g.group}</legend>
      ${g.items.map(([id, text]) => `
        <div class="check-row">
          <span>${text}</span>
          <div class="pills" role="radiogroup" aria-label="${text}">
            ${CHECK_OPTS.map(([v, l]) => `<label class="pill ${v}"><input type="radio" name="${id}" id="${id}_${v}" value="${v}" ${ans[id] === v ? 'checked' : ''}><span>${l}</span></label>`).join('')}
          </div>
        </div>`).join('')}
    </fieldset>`).join('');
}

function renderChecklist() {
  const order = OUTPUT_ORDER.map(id => models.find(m => m.id === id));
  if (!OUTPUT_ORDER.includes(state.checkModel)) state.checkModel = 'claude';
  const m = models.find(x => x.id === state.checkModel);
  const reviewedMark = x => {
    const o = live.on && live.outputs[PROVIDER_OF[x.id]];
    return o && live.reviews[o.id] ? ' ✓' : '';
  };
  $('#checkModels').innerHTML = order.map(x => `
    <button role="tab" aria-selected="${x.id === m.id}" class="${x.id === m.id ? 'on' : ''}" data-cm="${x.id}">
      <span class="mdot" style="background:${x.color}"></span>${x.name}${reviewedMark(x)}</button>`).join('');

  if (!live.on) { // preview mode: sample data
    $('#pendingCount').textContent = `${docs.reduce((a, d) => a + d.runs - d.checks, 0)} outputs waiting for review`;
    $('#checkSource').textContent = source;
    $('#checkOutTitle').textContent = `${m.name} output · D01 · ${state.lang === 'en' ? 'English' : 'Filipino'}`;
    $('#checkOutput').innerHTML = outputs[m.id][state.lang];
    $('#checkItems').innerHTML = checkItemsHtml(state.answers[m.id] || {});
    return;
  }

  const item = currentItem();
  const o = live.outputs[PROVIDER_OF[m.id]];
  const available = order.filter(x => live.outputs[PROVIDER_OF[x.id]]);
  const done = available.filter(x => live.reviews[live.outputs[PROVIDER_OF[x.id]].id]).length;
  $('#pendingCount').textContent = available.length ? `${done} of ${available.length} outputs reviewed for this document` : 'No outputs to review yet';
  $('#checkSource').textContent = item?.text ?? 'Choose a document on the Run screen.';
  $('#checkOutTitle').textContent = `${m.name} output · ${item?.label ?? ''} · ${state.lang === 'en' ? 'English' : 'Filipino'}`;
  $('#checkOutput').innerHTML = o ? renderMarkdown(o.explanation) : `<p class="out-foot">${icon('info')}No ${m.name} output yet for this document and language. Run the models on the Run screen first.</p>`;
  $('#checklistForm').hidden = !o;
  if (!o) return;

  const saved = live.reviews[o.id];
  if (saved === undefined) { // not loaded yet
    $('#checkItems').innerHTML = '<div class="out-state"><span class="spinner sm"></span>Loading your review…</div>';
    myReview(o.id).then(r => { live.reviews[o.id] = r; if (state.answers[o.id] === undefined) state.answers[o.id] = { ...(r?.answers || {}) }; renderChecklist(); })
      .catch(err => { console.error(err); live.reviews[o.id] = null; renderChecklist(); });
    return;
  }
  state.answers[o.id] ??= { ...(saved?.answers || {}) };
  $('#checkItems').innerHTML = langWarnHtml() + (saved ? `<p class="out-foot">${icon('check')}You reviewed this output on ${new Date(saved.created_at).toLocaleDateString('en-PH', { dateStyle: 'medium' })}. Changes update your review.</p>` : '') + checkItemsHtml(state.answers[o.id]);
  if (document.activeElement !== $('#checkNotes')) $('#checkNotes').value = saved?.notes ?? '';
}

/** The signed-in researcher's review language ('en' | 'fil'), or null if none is assigned. */
function myReviewLanguage() {
  return live.study?.team?.find(t => t.is_me)?.review_language ?? null;
}
const LANG_NAME = { en: 'English', fil: 'Filipino' };

/** Warning shown when a reviewer opens a checklist in a language that is not theirs. */
function langWarnHtml() {
  const mine = myReviewLanguage();
  if (!mine || mine === state.lang) return '';
  return `<p class="lang-warn" role="alert">${icon('flag')}<span>You review <b>${LANG_NAME[mine]}</b> outputs, but this is the <b>${LANG_NAME[state.lang]}</b> output. Switch the language on the Run comparison screen before reviewing.</span></p>`;
}

/** Key for the answers of the output being reviewed (explanation id live, model id in preview). */
function checkKey() {
  if (!live.on) return state.checkModel;
  return live.outputs[PROVIDER_OF[state.checkModel]]?.id;
}

/* ---------- Results ---------- */
const ordinal = n => ['1st', '2nd', '3rd'][n] ?? `${n + 1}th`;

/** Overall ranking panel. res: result of rankStudy() (or sample data in preview). */
function renderOverall(res) {
  const body = $('#overallBody');
  if (!res.order.length) {
    body.innerHTML = `<p class="out-foot">${icon('info')}Appears once all three models have current scores for at least one document and language.</p>`;
    return;
  }
  const n = res.blocks.length;
  const rk = v => (v == null ? '—' : v.toFixed(2));
  const f = res.friedman;
  let test = 'The significance test needs at least two complete documents.';
  if (f?.p != null) {
    const pTxt = f.p < 0.001 ? 'p < 0.001' : `p = ${f.p.toFixed(3)}`;
    test = `Friedman test: χ²(${f.df}) = ${f.chi2.toFixed(2)}, ${pTxt}. ` + (f.p < 0.05
      ? 'The differences between the models are statistically significant.'
      : 'The differences are not statistically significant, so they could be due to chance.')
      + (n < 10 ? ' With few documents this result is only approximate.' : '');
  }
  body.innerHTML = `
    <div class="table-scroll" tabindex="0" aria-label="Overall ranking (scrolls sideways)">
      <table class="r-table overall-table">
        <thead><tr><th>Place</th><th>Model</th><th>Fidelity</th><th>Readability</th><th>Unsupported</th><th>Average rank</th><th>Ranked 1st</th></tr></thead>
        <tbody>${res.order.map((p, i) => { const m = modelOfProvider(p), s = res.models[p]; return `<tr>
          <td><b>${ordinal(i)}</b></td>
          <td><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span></td>
          <td>${rk(s.fidelity)}</td><td>${rk(s.readability)}</td><td>${rk(s.unsupported)}</td>
          <td class="${i === 0 ? 'top' : ''}"><b>${rk(s.avg_rank)}</b></td>
          <td>${s.firsts} of ${n}</td></tr>`; }).join('')}</tbody>
      </table>
    </div>
    <p class="out-foot">${icon('chart')}Based on ${n} complete document–language pair${n === 1 ? '' : 's'}. ${test}</p>`;
}

function renderResults() {
  if (live.study) return renderResultsLive();
  $('#winner').innerHTML = `
    <small>Study progress</small>
    <div class="winner-row">
      <span class="avatar lg" style="background:var(--green)">${icon('chart')}</span>
      <div><h2>36 of 60 outputs</h2><p>36 scored · 25 with checklist reviews · 8 test documents. Only study runs (frozen prompt) count.</p></div>
      <b class="winner-score">60<span>%</span></b>
    </div>`;
  // Sample ranking (preview only)
  const sm = (fidelity, readability, unsupported, firsts) => ({ fidelity, readability, unsupported, avg_rank: (fidelity + readability + unsupported) / 3, firsts });
  renderOverall({
    blocks: new Array(12).fill(null),
    models: { anthropic: sm(1.3, 2.4, 1.2, 7), openai: sm(2.0, 1.9, 2.1, 3), gemini: sm(2.7, 1.7, 2.7, 2) },
    order: ['anthropic', 'openai', 'gemini'],
    friedman: { chi2: 5.17, df: 2, p: 0.075, n: 12 },
  });

  const crit = [
    { k: 'fid', t: 'Source fidelity & information preservation', n: 'Higher is better', unit: '%', max: 100, low: false },
    { k: 'read', t: 'Readability & understandability', n: 'Higher is better', unit: '', max: 100, low: false },
    { k: 'unsup', t: 'Unsupported information rate', n: 'Lower is better', unit: '%', max: 10, low: true },
  ];
  $('#criteria').innerHTML = crit.map(c => {
    const best = [...models].sort((a, b) => c.low ? a[c.k] - b[c.k] : b[c.k] - a[c.k])[0];
    return `<section class="panel">
      <h2>${c.t}</h2><p class="panel-sub">${c.n}</p>
      ${models.map(m => `<div class="bar-row"><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span>
        <span class="bar"><i style="width:${(m[c.k] / c.max) * 100}%;background:${m.color}"></i></span><em>${m[c.k]}${c.unit}</em></div>`).join('')}
      <span class="best">${icon('check')}Best: ${best.name}</span>
    </section>`;
  }).join('');

  const top = (k, low) => (low ? Math.min : Math.max)(...models.map(m => m[k]));
  const cols = ['Model', 'Fidelity', 'Readability', 'Unsupported', 'Checklist pass'];
  $('#summaryTable').innerHTML = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    models.map(m => `<tr>
      <td><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span></td>
      <td class="${m.fid === top('fid') ? 'top' : ''}">${m.fid}%</td>
      <td class="${m.read === top('read') ? 'top' : ''}">${m.read}</td>
      <td class="${m.unsup === top('unsup', true) ? 'top' : ''}">${m.unsup}%</td>
      <td class="${m.pass === top('pass') ? 'top' : ''}">${m.pass}%</td></tr>`).join('')}</tbody>`;

  $('#surveyMeta').textContent = `${survey.n} responses · average on a 1–5 scale`;
  $('#surveyBars').innerHTML = survey.items.map(([l, v]) => `
    <div class="bar-row wide"><span>${l}</span><span class="bar"><i style="width:${(v / 5) * 100}%;background:var(--green)"></i></span><em>${v.toFixed(1)}</em></div>`).join('');

  $('#agree').innerHTML = agreement.map(([l, r]) => `
    <div class="agree-item"><b>r = ${r.toFixed(2)}</b><span>${l}</span><small>${r >= 0.7 ? 'Strong agreement' : 'Moderate agreement'}</small></div>`).join('');
}

/* ---------- Live study data: Overview, Test documents, Results ---------- */
// Only STUDY runs (frozen prompt) on TEST documents count. Loaded after sign-in, refreshed after runs and reviews.
const MODEL_OF = { openai: 'chatgpt', gemini: 'gemini', anthropic: 'claude' };
const modelOfProvider = p => models.find(m => m.id === MODEL_OF[p]);
const num = (v, d = 0, unit = '') => (v == null ? '—' : `${Number(v).toFixed(d)}${unit}`);
function ago(iso) {
  const s = (Date.now() - new Date(iso).getTime()) / 1000;
  if (s < 60) return 'just now';
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  if (s < 172800) return 'Yesterday';
  return new Date(iso).toLocaleDateString('en-PH', { dateStyle: 'medium' });
}

async function refreshStudy() {
  try {
    live.study = await loadStudy();
    live.studyError = '';
  } catch (err) {
    console.error(err);
    live.studyError = err.message || 'Could not load the study data.';
  }
  renderOverview(); renderDocs(); renderResults();
  if (live.on) renderChecklist(); // shows the language warning once the team list is in
}
let studyTimer;
const refreshStudySoon = () => { clearTimeout(studyTimer); studyTimer = setTimeout(refreshStudy, 800); };

function studyCounts(rows, testDocs) {
  const needed = testDocs.length * LANGS.length * PROVIDERS.length;
  const done = rows.filter(r => r.output).length;
  return { needed, done, scored: rows.filter(r => r.score).length, reviewed: rows.filter(r => r.reviews.length).length };
}

function renderOverviewLive() {
  const { testDocs, rows, surveys, exps, reviews } = live.study;
  const c = studyCounts(rows, testDocs);
  const topics = new Set(testDocs.map(d => d.topic).filter(Boolean)).size;
  $('#kpis').innerHTML = [
    ['files', String(testDocs.length), 'Test documents', testDocs.length ? `${topics} topic${topics === 1 ? '' : 's'}` : 'Add them in Test documents'],
    ['play', `${c.done}/${c.needed}`, 'Study outputs', c.needed ? `${pct(c.done, c.needed)}% of the study · ${c.scored} scored` : 'No test documents yet'],
    ['clipboard', `${c.reviewed}/${c.done}`, 'Checklists done', `${c.done - c.reviewed} waiting`],
    ['users', String(surveys.length), 'Farmer surveys', 'From the Farmer Dashboard'],
  ].map(([ic, v, l, s]) => `<div class="kpi"><span class="kpi-icon">${icon(ic)}</span><b>${v}</b><span>${l}</span><small>${s}</small></div>`).join('');

  const st = live.status?.providers;
  $('#credits').innerHTML = st ? PROVIDERS.map(p => {
    const s = st[p], m = modelOfProvider(p);
    const isFree = p === 'gemini' && !Number(s.budget_usd); // Gemini on the free tier: count requests, not dollars
    const used = isFree ? s.requests_today : s.spent_usd;
    const lim = isFree ? s.daily_limit : Number(s.budget_usd);
    const pc = lim ? Math.min(100, pct(used, lim)) : 0;
    const fmt = x => (isFree ? x : '$' + Number(x).toFixed(2));
    return `<div class="credit">
      <div class="credit-top"><b>${m.name} · ${esc(s.model)}</b><span>${fmt(used)} <small>of ${lim ? fmt(lim) : '—'}</small></span></div>
      <div class="bar"><i style="width:${pc}%;background:${pc > 80 ? 'var(--warn)' : 'var(--green)'}"></i></div>
      <small>${isFree ? 'Free tier, requests today (resets 4 pm PH time)' : 'Prepaid credit (runs + fact checks)'} · ${lim ? `${100 - pc}% left` : 'no limit set'}${s.connected ? '' : ' · not connected'}</small>
    </div>`;
  }).join('') : live.statusError
    ? `<p class="panel-sub">${esc(live.statusError)}</p><button class="btn outline sm" type="button" id="creditsRetry">Try again</button>`
    : `<p class="panel-sub"><span class="spinner sm"></span> Loading…</p>`;

  const per = testDocs.length * LANGS.length;
  $('#runProgress').innerHTML = OUTPUT_ORDER.map(id => {
    const m = models.find(x => x.id === id), p = PROVIDER_OF[id];
    const n = rows.filter(r => r.provider === p && r.output).length;
    return `<div class="bar-row wide"><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span>
      <span class="bar"><i style="width:${per ? pct(n, per) : 0}%;background:${m.color}"></i></span><em>${n}/${per}</em></div>`;
  }).join('');

  const codeOfEx = {};
  for (const d of testDocs) for (const e of d.extractions) codeOfEx[e.id] = d.test_code;
  const expById = Object.fromEntries(exps.map(e => [e.id, e]));
  const lang = l => (l === 'en' ? 'EN' : 'FIL');
  const events = [
    ...exps.slice(0, 10).map(e => ({ at: e.created_at, ic: 'play', t: `${PROVIDER_NAME[e.provider]} output · ${codeOfEx[e.extraction_id]} (${lang(e.language)})` })),
    ...reviews.map(r => { const e = expById[r.explanation_id]; return e && { at: r.created_at, ic: 'check', t: `Checklist saved · ${codeOfEx[e.extraction_id]} · ${PROVIDER_NAME[e.provider]} (${lang(e.language)})` }; }).filter(Boolean),
    ...testDocs.map(d => ({ at: d.created_at, ic: 'upload', t: `Test document ${d.test_code} · ${d.title}` })),
  ].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  $('#activity').innerHTML = events.length
    ? events.map(e => `<li><span class="act-icon">${icon(e.ic)}</span><span>${esc(e.t)}</span><small>${ago(e.at)}</small></li>`).join('')
    : '<li><span class="act-icon">' + icon('info') + '</span><span>No study activity yet. Add test documents, then run them with the frozen prompt.</span><small></small></li>';
  $('#overviewNote').textContent = 'Counts only study runs (frozen prompt) on test documents.';
}

function renderDocsLive() {
  const { testDocs, rows } = live.study;
  const filters = ['All', 'Test documents', 'Not in study', 'Not started', 'In progress', 'Complete'];
  $('#docFilters').innerHTML = filters.map(f => `<button class="${f === state.docFilter ? 'on' : ''}" data-df="${f}">${f}</button>`).join('');
  $('#docsHelp').hidden = false;
  const me = live.userId;
  const testItems = testDocs.map(d => {
    const mine = rows.filter(r => r.doc.id === d.id);
    const runs = mine.filter(r => r.output).length, checks = mine.filter(r => r.reviews.length).length;
    const status = runs === 0 ? 'Not started' : runs === 6 && checks === 6 ? 'Complete' : 'In progress';
    const ex = mine[0]?.extraction;
    return { d, test: true, ex, code: d.test_code, title: d.title, topic: d.topic ?? '', type: docType(d, ex), words: mine[0]?.words ?? 0, runs, checks, status, mineDoc: d.owner_id === me };
  });
  const otherItems = (live.myDocs || []).map(d => {
    const ex = [...(d.extractions || [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
    return { d, test: false, ex, code: '', title: d.title, topic: '', type: docType(d, ex), words: wordCount(ex ? (ex.edited_text ?? ex.raw_text ?? '') : ''), status: 'Not in study', mineDoc: true };
  });
  const q = $('#docSearch').value.toLowerCase();
  const f = state.docFilter;
  const list = [...testItems, ...otherItems].filter(it =>
    (f === 'All' || (f === 'Test documents' && it.test) || (f === 'Not in study' && !it.test) || it.status === f)
    && (it.title + it.topic + it.code).toLowerCase().includes(q));
  const cols = ['Code', 'Document', 'Type', 'Words', 'Study runs', 'Checklists', 'Status', ''];
  $('#docTable').innerHTML = `<thead><tr>${cols.map(c => `<th>${c}</th>`).join('')}</tr></thead><tbody>${
    list.length ? list.map(it => {
      const cls = it.status === 'Complete' ? 'good' : it.status === 'In progress' ? 'warn' : 'plain';
      const action = it.test
        ? (it.mineDoc ? `<button class="btn outline sm" type="button" data-mark="${it.d.id}">Edit</button> <button class="btn ghost sm" type="button" data-unmark="${it.d.id}">Remove</button>` : '')
        : `<button class="btn primary sm" type="button" data-mark="${it.d.id}">Add to study</button>`;
      const cells = [it.code || '—', `<b>${esc(it.title)}</b>${it.topic ? `<small class="block">${esc(it.topic)}</small>` : ''}`, it.type, it.words,
        it.test ? `${it.runs}/6` : '—', it.test ? `${it.checks}/6` : '—', `<span class="chip ${cls}">${it.status}</span>`, action];
      return `<tr data-open="${it.ex?.id ?? ''}">${cells.map((c, i) => `<td data-l="${cols[i] || 'Actions'}">${c}</td>`).join('')}</tr>`;
    }).join('') : `<tr><td colspan="8" class="empty-cell">No documents here yet. Use <b>Add document</b> to upload one.</td></tr>`}</tbody>`;
}

function renderResultsLive() {
  const { testDocs, rows, surveys } = live.study;
  $$('#resLang button').forEach(b => b.classList.toggle('on', b.dataset.rl === state.resLang));
  const rs = state.resLang === 'all' ? rows : rows.filter(r => r.language === state.resLang);
  const sum = summarize(rs);
  const c = studyCounts(rs, testDocs);
  const needed = state.resLang === 'all' ? c.needed : testDocs.length * PROVIDERS.length;
  $('#winner').innerHTML = `
    <small>Study progress${state.resLang === 'all' ? '' : state.resLang === 'en' ? ' · English' : ' · Filipino'}</small>
    <div class="winner-row">
      <span class="avatar lg" style="background:var(--green)">${icon('chart')}</span>
      <div><h2>${c.done} of ${needed} outputs</h2><p>${c.scored} scored · ${c.reviewed} with checklist reviews · ${testDocs.length} test document${testDocs.length === 1 ? '' : 's'}. Only study runs (frozen prompt) count.</p></div>
      <b class="winner-score">${needed ? pct(c.done, needed) : 0}<span>%</span></b>
    </div>`;

  const order = OUTPUT_ORDER.map(id => PROVIDER_OF[id]);
  const readEn = state.resLang === 'en';
  const crit = [
    { k: 'fidelity', t: 'Source fidelity (key-fact recall)', n: 'Higher is better', unit: '%', max: 100, low: false, d: 0 },
    readEn
      ? { k: 'reading_ease_en', t: 'Readability (Flesch Reading Ease)', n: 'Higher is easier', unit: '', max: 100, low: false, d: 0 }
      : { k: 'words_per_sentence', t: 'Readability (words per sentence)', n: 'Lower is easier · comparable across languages', unit: '', max: 30, low: true, d: 1 },
    { k: 'unsupported', t: 'Unsupported information rate', n: 'Lower is better', unit: '%', max: Math.max(10, ...order.map(p => sum[p].unsupported ?? 0)), low: true, d: 1 },
  ];
  $('#criteria').innerHTML = crit.map(cr => {
    const vals = order.filter(p => sum[p][cr.k] != null);
    const best = vals.sort((a, b) => (cr.low ? sum[a][cr.k] - sum[b][cr.k] : sum[b][cr.k] - sum[a][cr.k]))[0];
    return `<section class="panel">
      <h2>${cr.t}</h2><p class="panel-sub">${cr.n}</p>
      ${order.map(p => { const m = modelOfProvider(p), v = sum[p][cr.k]; return `<div class="bar-row"><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span>
        <span class="bar"><i style="width:${v == null ? 0 : Math.min(100, (Math.max(0, v) / cr.max) * 100)}%;background:${m.color}"></i></span><em>${num(v, cr.d, cr.unit)}</em></div>`; }).join('')}
      ${best ? `<span class="best">${icon('check')}Best so far: ${modelOfProvider(best).name}</span>` : '<span class="best muted">No scored outputs yet</span>'}
    </section>`;
  }).join('');

  const cols = ['Model', 'Outputs', 'Fidelity', readEn ? 'Reading ease' : 'Words/sentence', 'Unsupported', 'Checklist pass', 'Avg time', 'Cost'];
  const top = (k, low) => { const v = order.map(p => sum[p][k]).filter(x => x != null); return v.length ? (low ? Math.min : Math.max)(...v) : null; };
  const rk = readEn ? 'reading_ease_en' : 'words_per_sentence';
  const cell = (p, k, low, d, unit) => `<td class="${sum[p][k] != null && sum[p][k] === top(k, low) ? 'top' : ''}">${num(sum[p][k], d, unit)}</td>`;
  $('#summaryTable').innerHTML = `<thead><tr>${cols.map(x => `<th>${x}</th>`).join('')}</tr></thead><tbody>${
    order.map(p => { const m = modelOfProvider(p), s = sum[p]; return `<tr>
      <td><span class="mname"><span class="mdot" style="background:${m.color}"></span>${m.name}</span></td>
      <td>${s.outputs}</td>${cell(p, 'fidelity', false, 0, '%')}${cell(p, rk, !readEn, readEn ? 0 : 1, '')}${cell(p, 'unsupported', true, 1, '%')}${cell(p, 'checklist', false, 0, '%')}
      <td>${num(s.latency_s, 1, 's')}</td><td>$${s.cost.toFixed(2)}</td></tr>`; }).join('')}</tbody>`;

  renderOverall(rankStudy(rs));

  const sv = surveySummary(surveys);
  $('#surveyMeta').textContent = sv.n ? `${sv.n} response${sv.n === 1 ? '' : 's'} · average on a 1–5 scale` : 'No farmer survey responses yet';
  $('#surveyBars').innerHTML = sv.items.map(([l, v]) => `
    <div class="bar-row wide"><span>${l}</span><span class="bar"><i style="width:${v == null ? 0 : (v / 5) * 100}%;background:var(--green)"></i></span><em>${num(v, 1)}</em></div>`).join('');

  $('#agree').innerHTML = agreementWithChecklist(rs).map(a => `
    <div class="agree-item"><b>${a.r == null ? '—' : 'r = ' + a.r.toFixed(2)}</b><span>${a.label}</span>
      <small>${a.r == null ? `Needs at least 3 scored and reviewed outputs (now ${a.n})` : `${a.n} outputs · expected ${a.expect} · ${Math.abs(a.r) >= 0.7 ? 'strong' : Math.abs(a.r) >= 0.4 ? 'moderate' : 'weak'}`}</small></div>`).join('');
  const stale = Object.values(sum).reduce((a, m) => a + m.stale, 0);
  $('#resultsNote').textContent = 'Means across test documents (study runs only). Use the CSV exports for the statistical tests.'
    + (stale ? ` ${stale} output${stale > 1 ? 's were' : ' was'} fact-checked with the older Gemini setting: their unsupported rate is left out until scored again on the Run screen.` : '');
}

/* Add to study / edit / remove */
let markingDoc = null;
function openMark(docId) {
  const test = live.study?.testDocs.find(d => d.id === docId);
  const mine = (live.myDocs || []).find(d => d.id === docId);
  const d = test || mine;
  if (!d) return;
  markingDoc = d;
  $('#markDocTitle').textContent = d.title;
  $('#markCode').value = test ? test.test_code : nextTestCode(live.study?.testDocs || []);
  $('#markTopic').value = test?.topic ?? '';
  $('#markMsg').textContent = '';
  $('#markDialog').showModal();
  $('#markTopic').focus();
}
$('#markCancel').addEventListener('click', () => $('#markDialog').close());
$('#markForm').addEventListener('submit', async e => {
  e.preventDefault();
  const code = $('#markCode').value.trim().toUpperCase();
  if (!code) { $('#markMsg').textContent = 'Enter a test code.'; return; }
  $('#markSave').disabled = true;
  try {
    await markTestDocument(markingDoc.id, code, $('#markTopic').value.trim());
    $('#markDialog').close();
    toast(`${code} is now a test document.`);
    await Promise.all([refreshStudy(), loadRunDocs()]);
    renderRun(); renderDocs();
  } catch (err) {
    console.error(err);
    $('#markMsg').textContent = err.code === '23505' ? `The code ${code} is already used. Choose another.` : 'Could not save. Please try again.';
  } finally {
    $('#markSave').disabled = false;
  }
});
async function removeFromStudy(docId) {
  const d = live.study?.testDocs.find(x => x.id === docId);
  if (!d || !confirm(`Remove ${d.test_code} · ${d.title} from the study? Its runs stay saved but no longer count in the Results.`)) return;
  try {
    await unmarkTestDocument(docId);
    toast(`${d.test_code} removed from the study.`);
    await Promise.all([refreshStudy(), loadRunDocs()]);
    renderRun(); renderDocs();
  } catch (err) { console.error(err); toast('Could not remove it. Please try again.'); }
}

/* CSV exports */
function exportCsv(kind) {
  if (!live.study) { toast('Sign in as a researcher to export the study data.'); return; }
  const date = new Date().toISOString().slice(0, 10);
  if (kind === 'outputs') {
    if (!live.study.rows.some(r => r.output)) { toast('No study outputs to export yet.'); return; }
    downloadCsv(`agriexplain-outputs-${date}.csv`, outputsCsv(live.study.rows));
  } else {
    if (!live.study.rows.some(r => r.reviews.length)) { toast('No checklist reviews to export yet.'); return; }
    downloadCsv(`agriexplain-checklists-${date}.csv`, checklistCsv(live.study.rows, live.study.team));
  }
}
$('#exportOutputs').addEventListener('click', () => exportCsv('outputs'));
$('#exportChecklist').addEventListener('click', () => exportCsv('checklist'));

/* ---------- Routing ---------- */
const screens = $$('.screen').map(s => s.dataset.screen);
function show() {
  const name = screens.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'overview';
  $$('.screen').forEach(s => s.classList.toggle('active', s.dataset.screen === name));
  $$('.r-nav a').forEach(a => {
    const on = a.dataset.tab === name;
    a.classList.toggle('on', on);
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  $('.r-nav a.on')?.scrollIntoView({ block: 'nearest', inline: 'center' });
  window.scrollTo(0, 0);
}

/* ---------- Events ---------- */
document.addEventListener('click', e => {
  const lang = e.target.closest('#runLang [data-lang]');
  if (lang) { state.lang = lang.dataset.lang; renderOutputs(); renderChecklist(); if (live.on) loadOutputs(); return; }

  const sc = e.target.closest('[data-score]');
  if (sc) { scoreOutput(sc.dataset.score, Boolean(sc.dataset.force)).then(() => refreshStatus()).then(() => { renderRun(); refreshStudySoon(); }); return; }
  const fv = e.target.closest('[data-factview]');
  if (fv) { const p = fv.dataset.factview; live.factView.has(p) ? live.factView.delete(p) : live.factView.add(p); renderOutputs(); return; }

  const otab = e.target.closest('[data-out]');
  if (otab) { showModel(otab.dataset.out); return; }
  if (e.target.closest('#sideToggle')) { state.sideBySide = !state.sideBySide; renderOutputs(); return; }

  if (e.target.closest('#statusRetry')) { refreshStatus().then(renderRun); return; }
  if (e.target.closest('#creditsRetry')) { live.statusError = ''; renderOverview(); refreshStatus(); return; }

  const rerun = e.target.closest('[data-rerun]');
  if (rerun) { runModels([rerun.dataset.rerun]); return; }

  const check = e.target.closest('[data-check]');
  if (check) { state.checkModel = check.dataset.check; renderChecklist(); return; }

  const cm = e.target.closest('[data-cm]');
  if (cm) { state.checkModel = cm.dataset.cm; renderChecklist(); return; }

  const df = e.target.closest('[data-df]');
  if (df) { state.docFilter = df.dataset.df; renderDocs(); return; }

  const mk = e.target.closest('[data-mark]');
  if (mk) { openMark(mk.dataset.mark); return; }
  const um = e.target.closest('[data-unmark]');
  if (um) { removeFromStudy(um.dataset.unmark); return; }
  const open = e.target.closest('tr[data-open]');
  if (open && open.dataset.open && live.on) {
    live.extractionId = open.dataset.open;
    location.hash = 'run';
    renderRun();
    loadOutputs();
    return;
  }
  const rl = e.target.closest('[data-rl]');
  if (rl) { state.resLang = rl.dataset.rl; renderResults(); return; }

  const row = e.target.closest('tr[data-doc]');
  if (row) { location.hash = 'run'; return; }

  if (e.target.closest('#runBtn')) {
    if (!live.on) { toast('Preview: showing sample outputs. Sign in as a researcher to run the models.'); return; }
    if (!live.status) { toast('Could not check the models yet. Tap Try again above the Run button.'); return; }
    const connected = models.map(m => PROVIDER_OF[m.id]).filter(p => live.status?.providers[p]?.connected);
    if (!connected.length) { toast('No models are connected yet. Add the API keys in Supabase secrets.'); return; }
    runModels(connected);
    return;
  }
});

document.addEventListener('change', e => {
  if (e.target.matches('#checkItems input')) {
    const key = checkKey();
    if (key) (state.answers[key] ||= {})[e.target.name] = e.target.value;
  }
});

$('#checklistForm').addEventListener('submit', async e => {
  e.preventDefault();
  const key = checkKey();
  const answers = state.answers[key] || {};
  const done = Object.keys(answers).length;
  if (done < CHECK_TOTAL()) { toast(`Answer all ${CHECK_TOTAL()} items first (${done} done).`); return; }
  const next = () => {
    const i = OUTPUT_ORDER.indexOf(state.checkModel);
    state.checkModel = OUTPUT_ORDER[(i + 1) % OUTPUT_ORDER.length];
    renderChecklist();
    window.scrollTo(0, 0);
  };
  if (!live.on) { toast('Review submitted (preview). Next output loaded.'); $('#checkNotes').value = ''; next(); return; }
  const mine = myReviewLanguage();
  if (mine && mine !== state.lang
    && !confirm(`You are assigned to review ${LANG_NAME[mine]} outputs, but this is the ${LANG_NAME[state.lang]} output. Save this review anyway?`)) return;
  const btn = $('button[type="submit"]', e.target);
  btn.disabled = true;
  try {
    await saveReview(key, answers, $('#checkNotes').value.trim());
    live.reviews[key] = { answers, notes: $('#checkNotes').value.trim(), created_at: new Date().toISOString() };
    toast('Review saved.');
    refreshStudySoon();
    next();
  } catch (err) {
    console.error(err);
    toast('Could not save the review. Please try again.');
  } finally {
    btn.disabled = false;
  }
});

$('#docSearch').addEventListener('input', renderDocs);
addEventListener('hashchange', show);

/* ---------- Access gate: only signed-in researchers ---------- */
function lock(mode, email = '') {
  document.body.classList.add('locked');
  $('#gateForm').hidden = mode !== 'signin';
  $('#gateDenied').hidden = mode !== 'denied';
  $('#gateEmail').textContent = email;
}

async function checkAccess() {
  if (!isConfigured) { document.body.classList.remove('locked'); return; } // preview mode
  const session = await getSession().catch(() => null);
  if (!session) return lock('signin');
  if (session.user?.is_anonymous) return lock('signin'); // a farmer-app guest: signing in here replaces the guest session
  try {
    const p = await getProfile();
    if (p?.role !== 'researcher') return lock('denied', p?.email || session.user.email);
    $('#rName').textContent = p.full_name || p.email;
    $('#rInitials').textContent = initials(p.full_name || p.email);
    document.body.classList.remove('locked');
    if (!live.on) startLive();
  } catch (err) {
    console.error(err);
    lock('signin');
    $('#gateMsg').textContent = 'Could not check your access. Please try again.';
  }
}

$('#gateForm').addEventListener('submit', async e => {
  e.preventDefault();
  const msg = $('#gateMsg');
  const btn = $('button[type="submit"]', e.target);
  const email = $('#rEmail').value.trim();
  const password = $('#rPassword').value;
  msg.textContent = '';
  if (!email || !password) { msg.textContent = 'Please enter your email and password.'; return; }
  btn.disabled = true;
  try {
    await signIn(email, password, await captchaToken($('#gateCaptcha')));
    await checkAccess();
  } catch (err) {
    msg.textContent = friendlyError(err);
  } finally {
    btn.disabled = false;
  }
});

async function doSignOut() {
  if (isConfigured) await signOut().catch(err => toast(friendlyError(err)));
  live.on = false;
  if (isConfigured) lock('signin'); else location.href = 'index.html';
}
$('#rSignOut').addEventListener('click', doSignOut);
$('#gateSignOut').addEventListener('click', doSignOut);

/* ---------- Boot ---------- */
renderOverview();
renderDocs();
renderRun();
renderChecklist();
renderResults();
show();
checkAccess();
