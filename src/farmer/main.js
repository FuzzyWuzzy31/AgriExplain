/* AgriExplain — Farmer Dashboard (one AI model behind the scenes: ChatGPT by default, set by FARMER_PROVIDER) */
import '../styles/base.css';
import { injectIcons } from '../shared/icons.js';
import { $, $$, icon, toast, esc } from '../shared/ui.js';
import { extractImageText, openPdf, readPdfPages, renderPagePreview, wordCount, closePdfDocument, MAX_PAGES_PER_READ } from '../lib/ocr.js';
import { saveDocument, addExtraction, saveEditedText, listMyDocuments, fileUrl } from '../lib/documents.js';
import { requestExplanation, renderMarkdown, submitSurvey } from '../lib/explain.js';
import { listSaved, saveExplanation, unsaveExplanation, explanationsFor, toExplanation } from '../lib/saved.js';
import { supabase, isConfigured } from '../lib/supabase.js';
import { getSession, signUp, signIn, signOut, startGuest, isGuestSession, getProfile, updateProfile, friendlyError, initials } from '../lib/auth.js';
import { captchaToken } from '../lib/captcha.js';

injectIcons();

/* ---------- Sample data ---------- */
const source = 'Apply 14-14-14 complete fertilizer at the rate of 4 bags (50 kg/bag) per hectare as basal application, incorporated into the soil during final harrowing. Topdress with 46-0-0 (urea) at 1–2 bags/ha at early panicle initiation (EPI), approximately 45–50 days after transplanting (DAT). Maintain 2–3 cm floodwater during application to minimize volatilization losses.';

const explanation = {
  en: `<p>Put fertilizer on your rice field two times.</p>
    <ol>
      <li><strong>Before planting, at the last harrowing:</strong> mix 4 sacks of complete fertilizer (14-14-14, 50 kg per sack) into each hectare of soil.</li>
      <li><strong>45 to 50 days after transplanting:</strong> this is when the young grain head starts to form. Add 1 to 2 sacks of urea (46-0-0) per hectare.</li>
      <li><strong>Keep 2 to 3 cm of water</strong> in the field when you add the urea. This stops the fertilizer from escaping into the air.</li>
    </ol>`,
  fil: `<p>Dalawang beses mag-abono sa palayan.</p>
    <ol>
      <li><strong>Bago magtanim, sa huling pagsusuyod:</strong> ihalo sa lupa ang 4 na sako ng complete fertilizer (14-14-14, 50 kg bawat sako) sa bawat ektarya.</li>
      <li><strong>45 hanggang 50 araw matapos maglipat-tanim:</strong> dito nagsisimulang mabuo ang uhay. Maglagay ng 1 hanggang 2 sakong urea (46-0-0) bawat ektarya.</li>
      <li><strong>Panatilihin ang 2 hanggang 3 cm na tubig</strong> sa palayan habang naglalagay ng urea, para hindi sumingaw ang abono.</li>
    </ol>`,
};

const glossary = {
  en: [
    ['Basal application', 'Fertilizer put into the soil before or at planting.'],
    ['Topdress', 'Adding fertilizer on top of the field while the crop is growing.'],
    ['Panicle initiation', 'When the rice plant starts forming its grain head (uhay).'],
  ],
  fil: [
    ['Basal application', 'Abonong inilalagay sa lupa bago o habang nagtatanim.'],
    ['Topdress', 'Pagdagdag ng abono sa ibabaw ng palayan habang lumalaki ang pananim.'],
    ['Panicle initiation', 'Kapag nagsisimula nang mabuo ang uhay ng palay.'],
  ],
};

const docs = [
  { title: 'Rice fertilizer guide', type: 'img', when: 'Today, 9:14 AM', lang: 'EN', day: 'Today', saved: true },
  { title: 'Corn borer control leaflet', type: 'pdf', when: 'Today, 7:02 AM', lang: 'FIL', day: 'Today', saved: false },
  { title: 'Organic compost preparation', type: 'img', when: 'Mon, 4:30 PM', lang: 'FIL', day: 'This week', saved: true },
  { title: 'Mango flower induction bulletin', type: 'pdf', when: 'Sun, 10:15 AM', lang: 'EN', day: 'This week', saved: true },
  { title: 'Tilapia pond water care', type: 'img', when: 'Dec 2', lang: 'FIL', day: 'Earlier', saved: false },
];

const survey = [
  { id: 'q1', q: 'Was it easy to understand?', fil: 'Madali bang maintindihan?' },
  { id: 'q2', q: 'Did it keep the important details?', fil: 'Kumpleto ba ang mahahalagang detalye?' },
  { id: 'q3', q: 'Is it useful for your farm?', fil: 'Makakatulong ba ito sa iyong sakahan?' },
];
const scale = ['Not at all', 'A little', 'Somewhat', 'Mostly', 'Very'];

/* ---------- State ---------- */
const state = {
  lang: 'en',
  view: 'simple',
  filter: 'All',
  current: null, // the document being worked on: { title, text, document, extraction, thumbUrl, ... }
  pdf: null,     // an open long PDF while choosing parts: { pdf, pageCount, outline, file, section, ... }
  myDocs: null,  // account holder's real documents from Supabase (null = use sample data)
  saved: null,   // account holder's saved explanations (null = not loaded / sample data)
  multi: false,  // Scan → Multi-page: photos wait in a tray and are read together
  tray: [],      // [{ file, kind, url }]
};

/* ---------- Renderers ---------- */
const docItem = d => `
  <a class="item" href="${d.savedId ? '#result' : d.id ? '#review' : '#result'}" ${d.savedId ? `data-saved="${d.savedId}"` : d.id ? `data-doc="${d.id}"` : ''}>
    <span class="item-icon ${d.type}">${icon(d.type === 'pdf' ? 'pdf' : 'image')}</span>
    <span class="item-body">
      <b>${esc(d.title)}</b>
      <span class="item-meta"><small>${d.when}</small>${d.pages ? `<span class="chip plain">${d.pages}</span>` : ''}${d.lang ? `<span class="chip plain">${d.lang}</span>` : ''}${d.saved ? `<span class="chip">${icon('bookmark')}Saved</span>` : ''}</span>
    </span>
    ${icon('chev', 'chev')}
  </a>`;

/** Turns a Supabase document row into the shape the list uses. */
function toListItem(row) {
  const ex = latestExtraction(row);
  const date = new Date(row.created_at);
  const days = (Date.now() - date) / 864e5;
  const today = date.toDateString() === new Date().toDateString();
  return {
    id: row.id,
    title: row.title,
    type: row.file_type === 'pdf' ? 'pdf' : 'img',
    when: date.toLocaleString('en-PH', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }),
    day: today ? 'Today' : days < 7 ? 'This week' : 'Earlier',
    pages: ex?.page_from ? (ex.page_from === ex.page_to ? `p. ${ex.page_from}` : `pp. ${ex.page_from}–${ex.page_to}`) : '',
    saved: savedDocIds().has(row.id),
    row,
  };
}

/** Short date for lists: time today, otherwise day and time. */
function whenLabel(iso) {
  const date = new Date(iso);
  const today = date.toDateString() === new Date().toDateString();
  return date.toLocaleString('en-PH', today ? { hour: 'numeric', minute: '2-digit' } : { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

/** Ids of documents that have at least one saved explanation. */
const savedDocIds = () => new Set((state.saved || []).map(s => s.explanations.extractions?.documents?.id).filter(Boolean));
/** Is this explanation saved? */
const isSaved = id => Boolean(id && state.saved?.some(s => s.explanation_id === id));

/** A saved explanation → the shape the list uses. */
function savedListItem(s) {
  const x = s.explanations, ex = x.extractions || {}, doc = ex.documents || {};
  return {
    savedId: s.explanation_id,
    title: ex.section_title ? `${doc.title} · ${ex.section_title}` : (doc.title || x.output_json?.title || 'Explanation'),
    type: doc.file_type === 'pdf' ? 'pdf' : 'img',
    when: 'Saved ' + whenLabel(s.created_at),
    lang: x.language === 'fil' ? 'FIL' : 'EN',
  };
}

function renderLists() {
  const all = state.myDocs ? state.myDocs.map(toListItem) : docs;
  const empty = msg => `<p class="empty-note">${msg}</p>`;

  $('#recentList').innerHTML = all.length
    ? all.slice(0, 3).map(docItem).join('')
    : empty('No documents yet. Scan or upload your first farm guide.');
  const saved = state.saved ? state.saved.map(savedListItem) : state.myDocs ? [] : all.filter(d => d.saved);
  $('#statDocs').textContent = state.myDocs ? state.myDocs.length : isConfigured ? '–' : all.length;
  $('#statSaved').textContent = state.saved ? state.saved.length : isConfigured ? '–' : saved.length;
  $('#savedList').innerHTML = saved.length ? saved.map(docItem).join('') : empty('Nothing saved yet. Tap Save on an explanation to keep it here.');

  const filters = state.myDocs ? ['All', 'Images', 'PDFs'] : ['All', 'Images', 'PDFs', 'English', 'Filipino'];
  $('#histFilters').innerHTML = filters.map(f => `<button class="${f === state.filter ? 'on' : ''}" data-f="${f}">${f}</button>`).join('');
  const q = $('#histSearch').value.toLowerCase();
  const list = all.filter(d =>
    ({ All: true, Images: d.type === 'img', PDFs: d.type === 'pdf', English: d.lang === 'EN', Filipino: d.lang === 'FIL' })[state.filter] &&
    d.title.toLowerCase().includes(q));
  let lastDay = '';
  $('#historyList').innerHTML = list.length ? list.map(d => {
    const head = d.day !== lastDay ? `<p class="day">${d.day}</p>` : '';
    lastDay = d.day;
    return head + docItem(d);
  }).join('') : empty(all.length ? 'No documents match.' : 'Your scanned and uploaded documents will appear here.');
}

function renderResult() {
  const c = state.current;
  const real = isConfigured && Boolean(c?.extraction);
  const exp = real ? c.explanations?.[state.lang] : null;

  if (state.view === 'original') {
    $('#explain').innerHTML = `<p class="original-label">${icon('text')}Original text from your document</p><p class="original">${esc(c ? c.text : source)}</p>`;
  } else if (!real) {
    // Preview mode (Supabase not connected): sample explanation
    $('#explain').innerHTML = (c ? `<p class="dev-note">${icon('info')}Preview mode: connect Supabase to get a real explanation. Tap <b>Original</b> to see your text.</p>` : '') + explanation[state.lang];
  } else if (exp) {
    $('#explain').innerHTML = renderMarkdown(exp.explanation);
  } else {
    // Switched language on the result screen: make that version now
    $('#explain').innerHTML = `<div class="inline-loading"><span class="pulse"></span>Making the ${state.lang === 'fil' ? 'Filipino' : 'English'} version…</div>`;
    if (location.hash === '#result') fetchLanguage(state.lang);
  }

  if (c) $('#resultTitle').textContent = c.sectionTitle ? `${c.title} · ${c.sectionTitle}` : c.title;
  $('#resultHeading').textContent = real ? (exp?.title || '') : 'When and how much fertilizer to apply';
  const terms = real ? (exp?.key_terms || []).map(t => [t.term, t.meaning]) : glossary[state.lang];
  $('#glossaryBox').hidden = state.view === 'original' || !terms.length;
  $('#glossary').innerHTML = terms.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('');
  $$('#resLang button, #reviewLang button, #welcomeLang button, .lang-toggle button').forEach(b => b.classList.toggle('on', b.dataset.lang === state.lang));
  $$('.view-switch button').forEach(b => b.classList.toggle('on', b.dataset.view === state.view));
  renderSaveBtn();
}

/** Save button: "Save" or "Saved" for the explanation on screen. */
function renderSaveBtn() {
  const exp = state.current?.explanations?.[state.lang];
  const on = isSaved(exp?.id);
  const btn = $('#saveBtn');
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.innerHTML = `${icon('bookmark')}${on ? 'Saved' : 'Save'}`;
}

function renderSurvey() {
  $('#surveyQs').innerHTML = survey.map(s => `
    <fieldset class="rate">
      <legend>${s.q}<small>${s.fil}</small></legend>
      <div class="rate-row">
        ${scale.map((label, i) => `
          <label><input type="radio" name="${s.id}" id="${s.id}_${i + 1}" value="${i + 1}"><span>${i + 1}</span></label>`).join('')}
      </div>
      <div class="rate-ends"><small>${scale[0]}</small><small>${scale[4]}</small></div>
    </fieldset>`).join('');
}

/* ---------- Routing (hash) ---------- */
const screens = $$('.screen').map(s => s.dataset.screen);
const tabFor = { pages: 'scan', review: 'scan', loading: 'scan', result: 'scan', help: 'home', privacy: 'profile' };
let loadTimer;
let session = null; // Supabase session: a guest (anonymous) or an account, or null before 'Start now'
const isGuest = () => isConfigured && isGuestSession(session);

function show() {
  const name = screens.includes(location.hash.slice(1)) ? location.hash.slice(1) : 'welcome';
  const screen = $(`[data-screen="${name}"]`);

  // Guard (skipped in preview mode, when Supabase is not configured yet):
  // - nobody yet: only Welcome, Sign in and Sign up
  // - guests: everything, plus Sign in / Sign up to upgrade (History and Saved show a lock note)
  // - account holders: everything except Welcome, Sign in and Sign up
  if (isConfigured) {
    const isPublic = screen.hasAttribute('data-public');
    if (!session && !isPublic) { location.replace('#welcome'); return; }
    if (session && isPublic && (name === 'welcome' || !isGuest())) { location.replace('#home'); return; }
    // Nothing scanned yet: "Check the text" and "Explanation" need a document first
    if (!state.current && (name === 'review' || name === 'result' || name === 'loading')) { location.replace('#scan'); return; }
    if (!state.pdf && name === 'pages') { location.replace('#scan'); return; }
  }
  document.body.classList.toggle('guest', isGuest());

  $$('.screen').forEach(s => s.classList.toggle('active', s === screen));
  document.body.classList.toggle('no-tabs', screen.hasAttribute('data-notabs'));
  const tab = tabFor[name] || name;
  $$('.tabbar a').forEach(a => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    on ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  if (name === 'help') hideHelpCard(); // they found it: no need for the "New here?" tip
  else if (name === 'home') $('#helpCard').hidden = helpSeen();

  // Preview mode only: pretend the AI finishes after a moment
  clearTimeout(loadTimer);
  if (name === 'loading' && !isConfigured) loadTimer = setTimeout(() => { if (location.hash === '#loading') location.hash = 'result'; }, 2600);
}

/* ---------- Events ---------- */
document.addEventListener('click', e => {
  const langBtn = e.target.closest('[data-lang]');
  if (langBtn) { state.lang = langBtn.dataset.lang; stopListening(); renderResult(); return; }

  const viewBtn = e.target.closest('[data-view]');
  if (viewBtn) { state.view = viewBtn.dataset.view; stopListening(); renderResult(); return; }

  const modeBtn = e.target.closest('.mode-switch [data-mode]');
  if (modeBtn) { setMulti(modeBtn.dataset.mode === 'multi'); return; }

  const seg = e.target.closest('.seg button, .mode-switch button');
  if (seg) { $$('button', seg.parentElement).forEach(b => b.classList.toggle('on', b === seg)); return; }

  const chip = e.target.closest('#histFilters button');
  if (chip) { state.filter = chip.dataset.f; renderLists(); return; }

  if (e.target.closest('#saveBtn')) { toggleSave(); return; }
  if (e.target.closest('#listenBtn')) { toggleListen(); return; }
  if (e.target.closest('#shareBtn, #shareTop')) { shareExplanation(); return; }

  const sendBtn = e.target.closest('#surveySend');
  if (sendBtn) sendSurvey(sendBtn);
});
$('#histSearch').addEventListener('input', renderLists);
addEventListener('hashchange', show);
addEventListener('hashchange', () => { if (location.hash !== '#result') stopListening(); });

/* ---------- Upload and text extraction (Phase 4) ---------- */
const KIND_FROM_TYPE = f => (f.type === 'application/pdf' ? 'pdf_upload' : 'image_upload');

function setReviewMode(mode) { // 'reading' | 'ready' | 'error'
  $('#reading').hidden = mode !== 'reading';
  $('#readError').hidden = mode !== 'error';
  $('#reviewBody').hidden = mode !== 'ready';
}

function setThumb(src, isPdf) {
  $('#docThumb').innerHTML = isPdf
    ? `<span class="thumb-pdf">${icon('pdf')}</span>`
    : src ? `<img src="${src}" alt="">` : '';
}

function confidenceChip(confidence) {
  if (confidence == null) return `<span class="chip good">${icon('check')}Text read from the PDF</span>`;
  if (confidence >= 80) return `<span class="chip good">${icon('check')}Text is clear (${confidence}%)</span>`;
  if (confidence >= 60) return `<span class="chip warn">${icon('info')}Some words may be wrong. Please check</span>`;
  return `<span class="chip warn">${icon('info')}Hard to read. Please check carefully</span>`;
}

/** "Pages 32–41 of 180", or "3 pages" when the whole document was read. */
function pagesLabel(c) {
  if (c.pageFrom) return c.pageFrom === c.pageTo ? `Page ${c.pageFrom} of ${c.pageCount}` : `Pages ${c.pageFrom}–${c.pageTo} of ${c.pageCount}`;
  return c.pageCount === 1 ? '1 page' : `${c.pageCount} pages`;
}

/** Fills the "Check the text" screen with the current document. */
function renderReview() {
  const c = state.current;
  $('#docTitle').textContent = c.sectionTitle ? `${c.title} · ${c.sectionTitle}` : c.title;
  $('#docMeta').textContent = `${pagesLabel(c)} · ${wordCount(c.text)} words`;
  $('#docChip').innerHTML = confidenceChip(c.confidence);
  $('#ocrText').value = c.text;
  $('#otherPart').hidden = !state.pdf;
  $('#reviewNote').textContent = !isConfigured
    ? 'Preview mode: nothing is saved.'
    : isGuest()
      ? 'Guest mode: your file is not stored. Only the text is used to make the explanation.'
      : 'Saved to your History.';
}

/** Switches to "Check the text" and shows the reading progress. */
function startReading(meta, isPdf, thumbUrl) {
  location.hash = 'review';
  $('#docTitle').textContent = state.current.title;
  $('#docMeta').textContent = meta;
  $('#docChip').innerHTML = '';
  setThumb(thumbUrl, isPdf);
  setReviewMode('reading');
  $('#readingBar').style.width = '0%';
  $('#reading').classList.add('indeterminate');
}

function onReadProgress(fraction, label) {
  $('#readingStatus').textContent = `${label}…`;
  $('#reading').classList.toggle('indeterminate', fraction == null);
  if (fraction != null) $('#readingBar').style.width = `${Math.round(fraction * 100)}%`;
}

function showReadError(err) {
  console.error(err);
  $('#readErrorMsg').textContent = err.message?.includes('fetch')
    ? 'No internet connection. The reader needs internet the first time it is used.'
    : friendlyError(err);
  setReviewMode('error');
}

/** Text is ready: save it (when signed in) and show it for checking. */
async function finishReading({ file, kind, result }) {
  if (wordCount(result.text) < 3) {
    throw new Error('No text was found. Make sure the page is flat, well lit and fills the frame, then try again.');
  }
  const { text, pageCount, confidence, pageFrom = null, pageTo = null, sectionTitle = null } = result;
  Object.assign(state.current, { text, pageCount, confidence, pageFrom, pageTo, sectionTitle, extraction: null });

  if (isConfigured && session) {
    $('#readingStatus').textContent = 'Saving…';
    const existing = state.pdf?.savedDocument; // another part of a PDF that is already saved
    const saved = existing
      ? { document: existing, extraction: await addExtraction(existing.id, result) }
      : await saveDocument({ file, kind, result, keepFile: !isGuest() });
    Object.assign(state.current, saved, { title: saved.document.title });
    if (state.pdf) state.pdf.savedDocument = saved.document;
    if (!isGuest()) loadDocs();
  }
  renderReview();
  setReviewMode('ready');
}

/** A photo, image or PDF was chosen. */
async function handleFile(file, kind) {
  if (!file) return;
  if (kind === 'auto') kind = KIND_FROM_TYPE(file);
  const isPdf = file.type === 'application/pdf';

  if (state.current?.thumbUrl) URL.revokeObjectURL(state.current.thumbUrl);
  closePdf();
  const thumbUrl = isPdf ? null : URL.createObjectURL(file);
  state.current = { title: file.name.replace(/\.[a-z0-9]+$/i, ''), text: '', thumbUrl, pageCount: 1, confidence: null };
  startReading(isPdf ? 'PDF' : 'Photo', isPdf, thumbUrl);

  try {
    if (!isPdf) {
      await finishReading({ file, kind, result: await extractImageText(file, onReadProgress) });
      return;
    }
    onReadProgress(null, 'Opening the PDF');
    const opened = await openPdf(file);
    if (opened.pageCount <= MAX_PAGES_PER_READ) {
      // Short PDF: read it all
      const result = await readPdfPages(opened.pdf, 1, opened.pageCount, onReadProgress);
      closePdfDocument(opened.pdf);
      await finishReading({ file, kind, result: { ...result, upload: file, pageFrom: null, pageTo: null } });
      return;
    }
    // Long PDF (a manual): let the user choose a chapter or pages first
    state.pdf = { ...opened, file, kind, section: null, savedDocument: null };
    location.hash = 'pages';
    renderPages();
  } catch (err) {
    showReadError(err);
  }
}

function closePdf() {
  if (state.pdf) { closePdfDocument(state.pdf.pdf); state.pdf = null; }
}

/* ----- "Choose what to explain" (long PDFs) ----- */

function renderPages() {
  const { pageCount, outline, file } = state.pdf;
  const max = MAX_PAGES_PER_READ;
  $('#pagesTitle').textContent = state.current.title;
  $('#pagesMeta').textContent = `${pageCount} pages · ${(file.size / 1048576).toFixed(1)} MB`;
  $('#tocBox').hidden = !outline.length;
  $('#rangeTitle').textContent = outline.length ? 'Or choose pages' : 'Choose pages';
  $('#tocList').innerHTML = outline.map((s, i) => {
    const len = s.end - s.page + 1;
    const where = s.page === s.end ? `Page ${s.page}` : `Pages ${s.page}–${s.end}`;
    return `<button type="button" class="toc-item lvl${s.level}" data-toc="${i}">
      <span class="toc-title">${esc(s.title)}</span>
      <small>${where}${len > max ? ` · first ${max} pages` : ''}</small>
    </button>`;
  }).join('');
  $('#pageFrom').max = pageCount;
  $('#pageTo').max = pageCount;
  setRange(1, Math.min(max, pageCount), null);
}

function setRange(from, to, sectionIndex) {
  $('#pageFrom').value = from;
  $('#pageTo').value = to;
  state.pdf.section = sectionIndex == null ? null : state.pdf.outline[sectionIndex];
  $$('.toc-item').forEach(b => b.classList.toggle('on', Number(b.dataset.toc) === sectionIndex));
  updatePick();
}

function readRange() {
  const n = state.pdf.pageCount;
  const max = MAX_PAGES_PER_READ;
  const from = parseInt($('#pageFrom').value, 10);
  const to = parseInt($('#pageTo').value, 10);
  if (!from || !to) return { error: 'Please enter both page numbers.' };
  if (from < 1 || to > n) return { error: `Pages must be between 1 and ${n}.` };
  if (to < from) return { error: '"To page" must be the same as or after "From page".' };
  if (to - from + 1 > max) return { error: `Please choose ${max} pages or fewer at a time.` };
  return { from, to };
}

let previewTimer;
function updatePick() {
  const r = readRange();
  $('#pagesMsg').textContent = r.error || '';
  $('#readPagesBtn').disabled = Boolean(r.error);
  if (r.error) return;
  const sec = state.pdf.section;
  const pages = r.from === r.to ? `Page ${r.from}` : `Pages ${r.from}–${r.to}`;
  $('#pickSummary').textContent = sec ? `${sec.title} · ${pages}` : `${pages} (${r.to - r.from + 1} pages)`;
  clearTimeout(previewTimer);
  const pdf = state.pdf.pdf;
  previewTimer = setTimeout(() => renderPagePreview(pdf, r.from, $('#pagePreview')).catch(() => {}), 250);
}

$('#tocList').addEventListener('click', e => {
  const btn = e.target.closest('[data-toc]');
  if (!btn) return;
  const i = Number(btn.dataset.toc);
  const s = state.pdf.outline[i];
  setRange(s.page, Math.min(s.end, s.page + MAX_PAGES_PER_READ - 1), i);
});

['#pageFrom', '#pageTo'].forEach(sel => $(sel).addEventListener('input', () => {
  // Typing page numbers by hand means it's no longer exactly the chosen chapter
  state.pdf.section = null;
  $$('.toc-item').forEach(b => b.classList.remove('on'));
  updatePick();
}));

$('#readPagesBtn').addEventListener('click', async () => {
  const r = readRange();
  if (r.error) return;
  const { pdf, file, kind, section, pageCount } = state.pdf;
  state.current = { title: state.current.title, text: '', pageCount, confidence: null };
  startReading(`Pages ${r.from}–${r.to} of ${pageCount}`, true, null);
  try {
    const result = await readPdfPages(pdf, r.from, r.to, onReadProgress);
    await finishReading({ file, kind, result: { ...result, upload: file, sectionTitle: section?.title } });
  } catch (err) {
    showReadError(err);
  }
});

// Every file input (camera, image, PDF, drop box) goes through handleFile
document.addEventListener('change', e => {
  const input = e.target.closest('input[type="file"][data-kind]');
  if (!input) return;
  const files = [...input.files];
  input.value = ''; // so choosing the same file again still works
  const images = files.filter(f => f.type.startsWith('image/'));
  if (state.multi && images.length && images.length === files.length) {
    addTrayPages(images, input.dataset.kind === 'camera' ? 'camera' : 'image_upload');
    return;
  }
  handleFile(files[0], input.dataset.kind);
});

// "Explain this": save the corrections, then ask the farmer model (through the Edge Function)
$('#explainBtn').addEventListener('click', async () => {
  const text = $('#ocrText').value.trim();
  if (wordCount(text) < 3) { toast('There is no text to explain yet.'); return; }
  const c = state.current;
  if (c) {
    const changed = text !== c.text;
    c.text = text;
    if (changed) c.explanations = {}; // different text → new explanation
    if (changed && c.extraction) {
      try { await saveEditedText(c.extraction.id, text); }
      catch (err) { console.error(err); toast('Your changes could not be saved. Please try again.'); return; }
    }
  }
  state.view = 'simple';
  if (!isConfigured) { renderResult(); location.hash = 'loading'; return; } // preview mode demo
  if (!c?.extraction) { toast('This document was not saved, so it cannot be explained. Please scan it again.'); return; }
  explainCurrent();
});

let explainRun = 0; // goes up on every request, so a cancelled or outdated answer is ignored

async function explainCurrent() {
  const c = state.current;
  const run = ++explainRun;
  $('#loadingBox').hidden = false;
  $('#loadFail').hidden = true;
  location.hash = 'loading';
  try {
    const exp = await requestExplanation(c.extraction.id, state.lang);
    if (run !== explainRun || location.hash !== '#loading') return; // user cancelled
    (c.explanations ||= {})[state.lang] = exp;
    state.view = 'simple';
    resetSurvey();
    renderResult();
    location.hash = 'result';
  } catch (err) {
    if (run !== explainRun) return;
    console.error(err);
    $('#loadFailMsg').textContent = err.message;
    $('#retryExplain').hidden = err.code === 'daily_limit';
    $('#loadFailSignup').hidden = !(err.code === 'daily_limit' && isGuest());
    $('#loadingBox').hidden = true;
    $('#loadFail').hidden = false;
  }
}

$('#retryExplain').addEventListener('click', explainCurrent);
$('#cancelExplain').addEventListener('click', () => { explainRun++; });

/** The other language, asked for from the result screen. */
const fetchingLang = new Set();
async function fetchLanguage(lang) {
  const c = state.current;
  if (!c?.extraction || fetchingLang.has(lang)) return;
  fetchingLang.add(lang);
  try {
    const exp = await requestExplanation(c.extraction.id, lang);
    (c.explanations ||= {})[lang] = exp;
    if (state.current === c) renderResult();
  } catch (err) {
    if (state.current === c && state.lang === lang) {
      $('#explain').innerHTML = `<div class="inline-error">${icon('info')}<span>${esc(err.message)}</span><button class="btn outline" type="button" data-retry-lang="${lang}">Try again</button></div>`;
    }
  } finally {
    fetchingLang.delete(lang);
  }
}
document.addEventListener('click', e => {
  const b = e.target.closest('[data-retry-lang]');
  if (b) { renderResult(); fetchLanguage(b.dataset.retryLang); }
});

/* ----- Listen (read aloud with the phone's own voice) and Share ----- */

/** Markdown → plain text for reading aloud and sharing. */
const plain = md => String(md || '').replace(/\*\*(.+?)\*\*/g, '$1').replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1$2').replace(/^\s*[-*]\s+/gm, '• ').trim();

/** What is on screen now: { title, body, terms[], lang } (null while there is nothing to read). */
function shownContent() {
  const c = state.current;
  if (state.view === 'original') return c?.text ? { title: c.title, body: c.text, terms: [], lang: null } : null;
  const exp = c?.explanations?.[state.lang];
  if (exp) return { title: exp.title || c.title, body: plain(exp.explanation), terms: exp.key_terms || [], lang: state.lang };
  if (!isConfigured) return { title: $('#resultHeading').textContent, body: $('#explain').innerText, terms: [], lang: state.lang }; // preview mode
  return null;
}

const canSpeak = 'speechSynthesis' in window;
let listening = false;
let speakRun = 0; // goes up on every Listen, so a stopped reading cannot reset the button later

function setListenBtn(on) {
  listening = on;
  const btn = $('#listenBtn');
  btn.classList.toggle('on', on);
  btn.setAttribute('aria-pressed', String(on));
  btn.innerHTML = on ? `${icon('stop')}Stop` : `${icon('speaker')}Listen`;
}

function stopListening() {
  speakRun++;
  if (canSpeak && (listening || speechSynthesis.speaking)) speechSynthesis.cancel();
  if (listening) setListenBtn(false);
}

/** The best voice for a language ('en' / 'fil'), or null to use the phone's default. */
function voiceFor(lang) {
  const voices = speechSynthesis.getVoices();
  const want = lang === 'fil' ? [/^fil/i, /^tl/i] : [/^en-PH/i, /^en/i];
  for (const re of want) { const v = voices.find(x => re.test(x.lang)); if (v) return v; }
  return null;
}

function toggleListen() {
  if (listening) { stopListening(); return; }
  if (!canSpeak) { toast('Reading aloud is not available in this browser.'); return; }
  const content = shownContent();
  if (!content) { toast('Wait for the explanation to finish first.'); return; }
  const lang = content.lang || state.lang;
  const terms = content.terms.length ? [(lang === 'fil' ? 'Mahahalagang salita.' : 'Key terms.'), ...content.terms.map(t => `${t.term}: ${t.meaning}.`)] : [];
  // Short pieces: some browsers stop reading long texts halfway
  const pieces = [content.title + '.', ...content.body.split(/\n+|(?<=[.!?])\s+/), ...terms].map(x => x.replace(/^•\s*/, '').trim()).filter(Boolean);
  const voice = voiceFor(lang);
  if (lang === 'fil' && !voice) toast('No Filipino voice on this phone, so the default voice will read it.', 3500);
  speechSynthesis.cancel();
  const run = ++speakRun;
  pieces.forEach((text, i) => {
    const u = new SpeechSynthesisUtterance(text);
    u.lang = voice?.lang || (lang === 'fil' ? 'fil-PH' : 'en-PH');
    if (voice) u.voice = voice;
    u.rate = 0.95; // a little slower than normal, easier to follow
    if (i === pieces.length - 1) u.onend = () => { if (run === speakRun) setListenBtn(false); };
    u.onerror = e => { if (run === speakRun && e.error !== 'interrupted' && e.error !== 'canceled') { console.error(e); setListenBtn(false); } };
    speechSynthesis.speak(u);
  });
  setListenBtn(true);
}
if (canSpeak) speechSynthesis.getVoices(); // starts loading the voice list early

async function shareExplanation() {
  const content = shownContent();
  if (!content) { toast('Wait for the explanation to finish first.'); return; }
  const fil = content.lang === 'fil';
  const terms = content.terms.length ? `\n\n${fil ? 'Mahahalagang salita' : 'Key terms'}:\n${content.terms.map(t => `• ${t.term}: ${t.meaning}`).join('\n')}` : '';
  const note = content.lang
    ? (fil ? 'Pinasimple ng AgriExplain (AI). Suriin ang mahahalagang detalye sa orihinal na dokumento o sa inyong agricultural technician.'
           : 'Simplified by AgriExplain (AI). Check important details against the original document or with your agricultural technician.')
    : 'Text from the original document, shared from AgriExplain.';
  const text = `${content.title}\n\n${content.body}${terms}\n\n— ${note}`;
  if (navigator.share) {
    try { await navigator.share({ title: content.title, text }); return; }
    catch (err) { if (err.name === 'AbortError') return; console.error(err); } // closed the share menu, or not allowed: copy instead
  }
  copyText(text) ? toast('Copied. Paste it in a message to share.') : toast('Sharing is not available here.');
}

/** Copies text; works on http pages too, where the newer clipboard API is blocked. */
function copyText(text) {
  if (navigator.clipboard && window.isSecureContext) { navigator.clipboard.writeText(text).catch(() => {}); return true; }
  const ta = document.createElement('textarea');
  ta.value = text;
  ta.setAttribute('readonly', '');
  ta.style.cssText = 'position:fixed;opacity:0;top:0';
  document.body.append(ta);
  ta.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* not allowed */ }
  ta.remove();
  return ok;
}

/* ----- Feedback survey (saved to survey_responses) ----- */
let surveyTemplate = '';
function resetSurvey() { if (surveyTemplate) $('#survey').innerHTML = surveyTemplate; }

async function sendSurvey(btn) {
  const missing = survey.filter(s => !$(`input[name="${s.id}"]:checked`));
  if (missing.length) { toast(`Please answer all ${survey.length} questions.`); return; }
  const answers = Object.fromEntries(survey.map(s => [s.id, Number($(`input[name="${s.id}"]:checked`).value)]));
  const exp = state.current?.explanations?.[state.lang];
  if (isConfigured && exp) {
    btn.disabled = true;
    try {
      await submitSurvey(exp.id, answers, $('#surveyNote').value.trim());
    } catch (err) {
      console.error(err);
      toast('Your feedback could not be sent. Please try again.');
      btn.disabled = false;
      return;
    }
  }
  $('#survey').innerHTML = `<div class="survey-done">${icon('check')}<h2>Salamat! Thank you.</h2><p>Your feedback was recorded.</p></div>`;
}

/** The newest extraction of a document row (a long PDF can have several parts). */
function latestExtraction(row) {
  return [...(row.extractions || [])].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
}

/** Account holders: load their real documents for Home and History. */
async function loadDocs() {
  try {
    state.myDocs = await listMyDocuments();
    renderLists();
  } catch (err) {
    console.error(err);
    toast('Could not load your documents.');
  }
}

/** Account holders: load their saved explanations. */
async function loadSaved() {
  try {
    state.saved = await listSaved();
  } catch (err) {
    console.error(err);
    if (/saved_explanations/.test(err.message || '')) console.warn('Run supabase/migrations/20261225060000_saved_explanations.sql');
    state.saved = [];
  }
  renderLists();
  renderSaveBtn();
}

let saving = false;
async function toggleSave() {
  if (!isConfigured) { toast('Preview mode: connect Supabase to save explanations.'); return; }
  if (isGuest()) { toast('Create a free account to save explanations.', 3200); return; }
  const exp = state.current?.explanations?.[state.lang];
  if (!exp?.id) { toast('Wait for the explanation to finish first.'); return; }
  if (saving) return;
  saving = true;
  const was = isSaved(exp.id);
  try {
    if (was) {
      await unsaveExplanation(exp.id);
      toast('Removed from Saved.');
    } else {
      await saveExplanation(exp.id);
      toast('Saved. Find it in the Saved tab.');
    }
    await loadSaved();
  } catch (err) {
    console.error(err);
    toast(/saved_explanations/.test(err.message || '') ? 'Saving is not set up yet (database update needed).' : 'Could not save. Please try again.');
  } finally {
    saving = false;
  }
}

/** Fills state.current from a document row and one of its extractions. */
function setCurrentFrom(doc, ex) {
  state.current = {
    title: doc.title, document: doc, extraction: ex, pageCount: doc.page_count || 1,
    text: ex.edited_text || ex.raw_text, confidence: ex.method === 'pdf_text' ? null : Math.round(ex.confidence),
    pageFrom: ex.page_from || null, pageTo: ex.page_to || null, sectionTitle: ex.section_title || null,
    explanations: {},
  };
  closePdf();
  setThumb(null, doc.file_type === 'pdf');
  renderReview();
  setReviewMode('ready');
  if (doc.storage_path && doc.file_type === 'image') {
    fileUrl(doc.storage_path).then(url => setThumb(url, false)).catch(() => {});
  }
}

/** Opening a saved explanation: straight to the explanation, no new AI request. */
function openSaved(explanationId) {
  const s = state.saved?.find(x => x.explanation_id === explanationId);
  const ex = s?.explanations?.extractions;
  if (!ex?.documents) return;
  setCurrentFrom(ex.documents, ex);
  const c = state.current;
  const exp = toExplanation(s.explanations);
  c.explanations[exp.language] = exp;
  state.lang = exp.language;
  state.view = 'simple';
  resetSurvey();
  renderResult();
  // The other language version, if one was made before (so switching EN/FIL does not ask the AI again)
  explanationsFor(ex.id).then(found => {
    if (state.current !== c) return;
    for (const [lang, e] of Object.entries(found)) c.explanations[lang] ||= e;
  }).catch(() => {});
}

document.addEventListener('click', e => {
  const link = e.target.closest('[data-saved]');
  if (link) openSaved(link.dataset.saved); // the link itself then opens #result
});

/** Opening a document from History or Recent */
async function openDocument(id) {
  const item = state.myDocs?.find(d => d.id === id);
  if (!item) return;
  const ex = latestExtraction(item);
  if (!ex) { toast('This document has no text yet.'); return; }
  setCurrentFrom(item, ex);
  const c = state.current;
  // Already explained before? Show that explanation instead of the text check (no new AI request)
  try {
    const found = await explanationsFor(ex.id);
    if (state.current !== c || location.hash !== '#review') return; // the user moved on
    const lang = found[state.lang] ? state.lang : Object.keys(found)[0];
    if (!lang) return; // never explained: stay on "Check the text"
    Object.assign(c.explanations, found);
    state.lang = lang;
    state.view = 'simple';
    resetSurvey();
    renderResult();
    location.replace('#result');
  } catch (err) {
    console.error(err); // stay on "Check the text"
  }
}

document.addEventListener('click', e => {
  const link = e.target.closest('[data-doc]');
  if (link) openDocument(link.dataset.doc); // the link itself then opens #review
});

/* ---------- Accounts (Supabase Auth) ---------- */
const LANG_NAMES = { en: 'English', fil: 'Filipino' };

async function loadProfile() {
  try {
    const p = await getProfile();
    if (!p) return;
    state.lang = p.preferred_language;
    showSavedLang(p.preferred_language);
    applyTextSize(p.text_size);
    renderResult();
    if (isGuest()) {
      $('#helloName').textContent = '';
      $('#profInitials').textContent = 'G';
      $('#profName').textContent = 'Guest';
      $('#profMeta').textContent = 'Not signed in · history is not kept';
      state.myDocs = null;
      state.saved = null;
      return;
    }
    loadDocs();
    loadSaved();
    const first = (p.full_name || '').trim().split(/\s+/)[0];
    $('#helloName').textContent = first ? `, ${first}` : '';
    $('#profInitials').textContent = initials(p.full_name || p.email);
    $('#profName').textContent = p.full_name || p.email;
    $('#profMeta').textContent = p.location || p.email;
  } catch (err) {
    console.error(err);
    toast('Could not load your profile.');
  }
}

/** Disables the form's button while working, and shows errors under the fields. */
async function submitForm(form, msgEl, work) {
  const btn = $('button[type="submit"]', form);
  msgEl.textContent = '';
  msgEl.classList.remove('ok');
  btn.disabled = true;
  try {
    await work();
  } catch (err) {
    msgEl.textContent = friendlyError(err);
  } finally {
    btn.disabled = false;
  }
}

$('#signupForm').addEventListener('submit', e => {
  e.preventDefault();
  const msg = $('#signupMsg');
  const fullName = $('#suName').value.trim();
  const email = $('#suEmail').value.trim();
  const password = $('#suPassword').value;
  if (!fullName || !email || !password) { msg.textContent = 'Please fill in your name, email and password.'; return; }
  if (!isConfigured) { msg.textContent = 'Preview mode: connect Supabase in .env to create real accounts.'; return; }
  submitForm(e.target, msg, async () => {
    const data = await signUp({ email, password, fullName, location: $('#suLocation').value.trim(), language: state.lang, captchaToken: await captchaToken($('#signupCaptcha')) });
    if (!data.session) {
      // Email confirmation is on: the user must click the link in their inbox first
      msg.classList.add('ok');
      msg.textContent = `Almost done! We sent a confirmation link to ${email}. Open it, then sign in.`;
      e.target.reset();
    }
  });
});

$('#signinForm').addEventListener('submit', e => {
  e.preventDefault();
  const msg = $('#signinMsg');
  const email = $('#siEmail').value.trim();
  const password = $('#siPassword').value;
  if (!email || !password) { msg.textContent = 'Please enter your email and password.'; return; }
  if (!isConfigured) { msg.textContent = 'Preview mode: connect Supabase in .env to sign in.'; return; }
  submitForm(e.target, msg, async () => signIn(email, password, await captchaToken($('#signinCaptcha'))));
});

// Welcome → "Start now": use the app right away as a guest
$('#startGuest').addEventListener('click', async e => {
  if (!isConfigured) { location.hash = 'home'; return; }
  const btn = e.currentTarget;
  const msg = $('#welcomeMsg');
  msg.textContent = '';
  btn.disabled = true;
  try {
    await startGuest(state.lang, await captchaToken($('#welcomeCaptcha'))); // onAuthStateChange then moves to Home
  } catch (err) {
    msg.textContent = friendlyError(err);
  } finally {
    btn.disabled = false;
  }
});

// Signing out of an account drops back to guest mode, so the app stays usable
function showSavedLang(lang) {
  $('#profLang').textContent = LANG_NAMES[lang] || LANG_NAMES.en;
  $('#statLang').textContent = lang === 'fil' ? 'FIL' : 'EN';
}

/* Profile → Explanation language: switch between English and Filipino and save it as the default. */
$('#profLangBtn').addEventListener('click', async () => {
  const btn = $('#profLangBtn');
  const next = $('#profLang').textContent === LANG_NAMES.fil ? 'en' : 'fil';
  if (!isConfigured || !session) { // preview mode: nothing to save
    state.lang = next; showSavedLang(next); renderResult(); return;
  }
  btn.disabled = true;
  try {
    await updateProfile({ preferred_language: next });
    state.lang = next;
    showSavedLang(next);
    stopListening();
    renderResult();
    toast(next === 'fil' ? 'New explanations will be in Filipino.' : 'New explanations will be in English.');
  } catch (err) {
    console.error(err);
    toast('Your language could not be saved. Please try again.');
  } finally {
    btn.disabled = false;
  }
});

/* Profile → Text size: Normal → Large → Extra large, saved to the profile. */
const TEXT_SIZES = ['normal', 'large', 'xlarge'];
const TEXT_SIZE_NAMES = { normal: 'Normal', large: 'Large', xlarge: 'Extra large' };
let textSize = 'normal';

function applyTextSize(size) {
  textSize = TEXT_SIZES.includes(size) ? size : 'normal';
  document.body.classList.toggle('text-large', textSize === 'large');
  document.body.classList.toggle('text-xlarge', textSize === 'xlarge');
  $('#profTextSize').textContent = TEXT_SIZE_NAMES[textSize];
}

$('#profTextBtn').addEventListener('click', async () => {
  const btn = $('#profTextBtn');
  const prev = textSize;
  const next = TEXT_SIZES[(TEXT_SIZES.indexOf(prev) + 1) % TEXT_SIZES.length];
  applyTextSize(next); // show it right away
  if (!isConfigured || !session) return; // preview mode: nothing to save
  btn.disabled = true;
  try {
    await updateProfile({ text_size: next });
  } catch (err) {
    console.error(err);
    applyTextSize(prev);
    toast('Your text size could not be saved. Please try again.');
  } finally {
    btn.disabled = false;
  }
});

$('#signOutBtn').addEventListener('click', async () => {
  if (!isConfigured) { location.hash = 'welcome'; return; }
  try {
    const token = await captchaToken($('#signOutCaptcha')); // before signing out, so a failed check keeps the account signed in
    await signOut();
    await startGuest(state.lang, token);
    location.hash = 'home';
    toast('Signed out. You can keep using AgriExplain as a guest.');
  } catch (err) {
    toast(friendlyError(err));
  }
});

/* ---------- Scan → Multi-page: several photos read as one document ---------- */
function setMulti(on) {
  state.multi = on;
  $$('.mode-switch [data-mode]').forEach(b => b.classList.toggle('on', (b.dataset.mode === 'multi') === on));
  $('#imageInput').multiple = on;
  $('#vfHint span').textContent = on ? 'Take a photo of each page, in order' : 'Tap the green button to take a photo';
  renderTray();
}

function addTrayPages(files, kind) {
  const room = MAX_PAGES_PER_READ - state.tray.length;
  if (room <= 0) { toast(`You can read up to ${MAX_PAGES_PER_READ} pages at a time.`); return; }
  if (files.length > room) toast(`Only the first ${room} were added. Up to ${MAX_PAGES_PER_READ} pages at a time.`);
  for (const file of files.slice(0, room)) state.tray.push({ file, kind, url: URL.createObjectURL(file) });
  renderTray();
}

function clearTray() {
  state.tray.forEach(p => URL.revokeObjectURL(p.url));
  state.tray = [];
  renderTray();
}

function renderTray() {
  const n = state.tray.length;
  $('#pageTray').hidden = !state.multi;
  $('#trayCount').textContent = n ? `${n} page${n === 1 ? '' : 's'}` : 'No pages yet';
  $('#trayThumbs').innerHTML = state.tray.map((p, i) => `
    <div class="tray-page"><img src="${p.url}" alt="Page ${i + 1}"><b>${i + 1}</b>
      <button type="button" data-remove-page="${i}" aria-label="Remove page ${i + 1}">${icon('x')}</button></div>`).join('');
  const btn = $('#readTrayBtn');
  btn.disabled = n === 0;
  btn.textContent = n ? `Read ${n} page${n === 1 ? '' : 's'}` : 'Read pages';
}

$('#trayThumbs').addEventListener('click', e => {
  const btn = e.target.closest('[data-remove-page]');
  if (!btn) return;
  const [page] = state.tray.splice(Number(btn.dataset.removePage), 1);
  URL.revokeObjectURL(page.url);
  renderTray();
});

$('#readTrayBtn').addEventListener('click', async () => {
  const pages = [...state.tray];
  const n = pages.length;
  if (!n) return;
  if (state.current?.thumbUrl) URL.revokeObjectURL(state.current.thumbUrl);
  closePdf();
  const first = pages[0];
  const thumbUrl = URL.createObjectURL(first.file);
  state.current = { title: first.file.name.replace(/\.[a-z0-9]+$/i, ''), text: '', thumbUrl, pageCount: n, confidence: null };
  startReading(`${n} photos`, false, thumbUrl);
  try {
    const texts = [];
    const scores = [];
    let upload = null;
    let engine = null;
    for (let i = 0; i < n; i++) {
      const r = await extractImageText(pages[i].file, (f, label) =>
        onReadProgress(f == null ? null : (i + f) / n, `Page ${i + 1} of ${n} · ${label}`));
      if (r.text) texts.push(r.text);
      if (r.confidence != null) scores.push(r.confidence);
      upload ||= r.upload; // the first page is kept as the document's picture
      engine = r.engine;
    }
    const confidence = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
    const result = { text: texts.join('\n\n'), confidence, method: 'ocr', engine, pageCount: n, upload };
    clearTray();
    await finishReading({ file: first.file, kind: first.kind, result });
  } catch (err) {
    showReadError(err); // the tray stays, so the user can try again
  }
});

/* ---------- Profile → Leave guest mode ---------- */
$('#leaveGuestBtn').addEventListener('click', async () => {
  if (!isGuest()) return;
  if (!confirm('Leave guest mode? The documents you scanned as a guest will no longer be available on this phone.')) return;
  try {
    await signOut();
    state.current = null;
    clearTray();
    location.hash = 'welcome';
  } catch (err) {
    toast(friendlyError(err));
  }
});

/* ---------- Help & tips: a one-time "New here?" card on Home ---------- */
const HELP_KEY = 'agriexplain-help-seen';
function helpSeen() {
  try { return localStorage.getItem(HELP_KEY) === '1'; } catch { return false; }
}
function hideHelpCard() {
  try { localStorage.setItem(HELP_KEY, '1'); } catch { /* private mode: the card just comes back */ }
  $('#helpCard').hidden = true;
}
$('#helpCardClose').addEventListener('click', hideHelpCard);

/* ---------- Boot ---------- */
if (!isConfigured) $('#ocrText').value = source; // preview mode sample
renderLists();
renderSurvey();
surveyTemplate = $('#survey').innerHTML;
renderResult();

if (isConfigured) {
  session = await getSession().catch(() => null);
  if (session) loadProfile();
  supabase.auth.onAuthStateChange((event, s) => {
    session = s;
    // Run outside the callback: Supabase advises against awaiting its calls inside it
    setTimeout(() => {
      if (event === 'SIGNED_IN') loadProfile();
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') show();
    });
  });
}
show();
