/* Text extraction, done on the user's own device (no API key, no quota used).
   - Photos and images: Tesseract.js OCR in English + Filipino
   - PDFs: pdf.js reads the text layer; pages without text (scans) go through OCR.
     Long PDFs (manuals) are read one part at a time: the user picks a chapter or a page range.
   The libraries are loaded only when first needed, so the app opens fast. */

export const OCR_ENGINE = 'tesseract.js';
const OCR_LANGS = ['eng', 'fil'];      // Tesseract language codes: English + Filipino
const MAX_IMAGE_SIDE = 2000;           // px: big enough for OCR, small enough to upload on mobile data
const MIN_LINE_CONFIDENCE = 50;        // lines below this are almost always pictures read as letters
export const MAX_PDF_PAGES = 500;      // biggest PDF we open at all
export const MAX_PAGES_PER_READ = 10;  // most pages explained at once
export const MAX_FILE_MB = 50;         // Supabase free plan limit per file

/* ---------- Images ---------- */

/** Resizes a photo to at most 2000 px. Returns { canvas, blob }: the canvas (full quality) is read, the JPEG blob is stored. */
export async function prepareImage(file) {
  const bitmap = await createImageBitmap(file); // also applies the phone's rotation (EXIF)
  const scale = Math.min(1, MAX_IMAGE_SIDE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise((resolve, reject) =>
    canvas.toBlob(b => (b ? resolve(b) : reject(new Error('Could not read this image.'))), 'image/jpeg', 0.85));
  return { canvas, blob };
}

let workerPromise = null;
let progressHandler = () => {};

/** One Tesseract worker, created once and reused. */
function getWorker() {
  if (!workerPromise) {
    workerPromise = import('tesseract.js').then(async ({ createWorker }) => {
      const worker = await createWorker(OCR_LANGS, 1, { logger: m => progressHandler(m) });
      // Automatic page layout (Tesseract's PSM 3). The default treats the whole image as one block of text,
      // which turns fliers and pages with photos or columns into nonsense.
      await worker.setParameters({ tessedit_pageseg_mode: '3' });
      return worker;
    });
    workerPromise.catch(() => { workerPromise = null; }); // allow a retry after a network error
  }
  return workerPromise;
}

/** OCR one image (Blob, canvas or URL). Returns { text, confidence 0–100 }. */
async function ocrImage(image, onProgress) {
  progressHandler = m => {
    if (m.status === 'recognizing text') onProgress?.(m.progress, 'Reading the words');
    else if (m.status?.includes('loading') || m.status?.includes('initializing')) onProgress?.(null, 'Getting the reader ready');
  };
  const worker = await getWorker();
  const { data } = await worker.recognize(image, {}, { text: true, blocks: true });
  return layoutText(data);
}

/**
 * Builds the text from Tesseract's blocks: drops low-confidence lines (photos read as letters)
 * and puts the blocks in reading order, column by column, top to bottom.
 */
function layoutText(data) {
  const blocks = (data.blocks || []).map(b => {
    const lines = b.paragraphs.flatMap(p => p.lines.filter(l => l.confidence >= MIN_LINE_CONFIDENCE).map(l => l.text.trim()).filter(Boolean)
      .concat(['']));                                      // blank line between paragraphs
    const kept = b.paragraphs.flatMap(p => p.lines).filter(l => l.confidence >= MIN_LINE_CONFIDENCE);
    return { bbox: b.bbox, text: lines.join('\n').trim(), kept };
  }).filter(b => b.text);
  if (!blocks.length) return { text: cleanText(data.text), confidence: Math.round(data.confidence) };

  // Columns: blocks whose left–right spans overlap by at least half of the narrower one
  const columns = [];
  for (const b of [...blocks].sort((a, c) => a.bbox.x0 - c.bbox.x0)) {
    const col = columns.find(c => {
      const overlap = Math.min(c.x1, b.bbox.x1) - Math.max(c.x0, b.bbox.x0);
      return overlap >= 0.5 * Math.min(c.x1 - c.x0, b.bbox.x1 - b.bbox.x0);
    });
    if (col) { col.blocks.push(b); col.x0 = Math.min(col.x0, b.bbox.x0); col.x1 = Math.max(col.x1, b.bbox.x1); }
    else columns.push({ x0: b.bbox.x0, x1: b.bbox.x1, blocks: [b] });
  }
  const ordered = columns.sort((a, c) => a.x0 - c.x0).flatMap(c => c.blocks.sort((a, d) => a.bbox.y0 - d.bbox.y0));

  const lines = ordered.flatMap(b => b.kept);
  const words = lines.reduce((n, l) => n + (l.words?.length || 1), 0);
  const confidence = Math.round(lines.reduce((sum, l) => sum + l.confidence * (l.words?.length || 1), 0) / words);
  return { text: cleanText(ordered.map(b => b.text).join('\n\n')), confidence };
}

/**
 * Reads the text from a photo or image.
 * onProgress(fraction 0–1 or null, label) is called while working.
 * Returns { text, method, engine, confidence, pageCount, upload } — upload is the Blob to store.
 */
export async function extractImageText(file, onProgress) {
  if (!file.type.startsWith('image/')) throw new Error('Please choose a photo, an image or a PDF file.');
  onProgress?.(null, 'Preparing the photo');
  const { canvas, blob } = await prepareImage(file);
  const r = await ocrImage(canvas, onProgress); // read the lossless canvas: JPEG blur hurts small print
  return { ...r, method: 'ocr', engine: OCR_ENGINE, pageCount: 1, upload: blob };
}

/* ---------- PDFs ---------- */

let pdfjsPromise = null;
function getPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = Promise.all([
      import('pdfjs-dist'),
      import('pdfjs-dist/build/pdf.worker.min.mjs?url'),
    ]).then(([pdfjs, worker]) => {
      pdfjs.GlobalWorkerOptions.workerSrc = worker.default;
      return pdfjs;
    });
  }
  return pdfjsPromise;
}

/** Opens a PDF and reads its table of contents (if it has one). Nothing is read from the pages yet. */
export async function openPdf(file) {
  if (file.size > MAX_FILE_MB * 1024 * 1024) {
    throw new Error(`This file is bigger than ${MAX_FILE_MB} MB. Please choose a smaller one, or save only the chapter you need as a separate PDF.`);
  }
  const pdfjs = await getPdfjs();
  let pdf;
  try {
    pdf = await pdfjs.getDocument({ data: await file.arrayBuffer() }).promise;
  } catch (err) {
    if (err?.name === 'PasswordException') throw new Error('This PDF is password-protected. Please use a PDF without a password.');
    throw new Error('This PDF could not be opened. It may be damaged.');
  }
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(`This PDF has ${pdf.numPages} pages. The most AgriExplain can open is ${MAX_PDF_PAGES}.`);
  }
  return { pdf, pageCount: pdf.numPages, outline: await readOutline(pdf) };
}

/** Page number (1-based) that an outline entry points to, or null. */
async function destPage(pdf, dest) {
  try {
    const d = typeof dest === 'string' ? await pdf.getDestination(dest) : dest;
    if (!d?.[0]) return null;
    return (await pdf.getPageIndex(d[0])) + 1;
  } catch {
    return null;
  }
}

/**
 * The PDF's bookmarks as a flat list of chapters (level 0) and sections (level 1):
 * [{ title, page, end, level }]. Empty when the PDF has no table of contents.
 */
async function readOutline(pdf) {
  let outline;
  try { outline = await pdf.getOutline(); } catch { return []; }
  if (!outline?.length) return [];

  const flat = [];
  const walk = async (items, level) => {
    for (const it of items) {
      if (flat.length >= 80) return;
      const page = await destPage(pdf, it.dest);
      const title = (it.title || '').replace(/\s+/g, ' ').trim();
      if (page && title) flat.push({ title, page, level });
      if (level < 1 && it.items?.length) await walk(it.items, level + 1);
    }
  };
  await walk(outline, 0);

  // A section ends just before the next entry at the same or a higher level
  flat.forEach((item, i) => {
    const next = flat.slice(i + 1).find(x => x.level <= item.level && x.page > item.page);
    item.end = next ? next.page - 1 : pdf.numPages;
  });
  return flat;
}

/** Draws a small picture of one page, so the user can check they chose the right part. */
export async function renderPagePreview(pdf, pageNumber, canvas, width = 150) {
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: (width * (window.devicePixelRatio || 1)) / base.width });
  canvas.width = viewport.width;
  canvas.height = viewport.height;
  await page.render({ canvas, viewport }).promise;
}

/**
 * Reads pages from..to (1-based, inclusive). Pages with a text layer are read directly;
 * pages without one (scans) go through OCR.
 */
export async function readPdfPages(pdf, from, to, onProgress) {
  const total = to - from + 1;
  const parts = [];
  const confidences = [];
  let usedOcr = false;

  for (let n = from, i = 0; n <= to; n++, i++) {
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    let text = content.items.map(it => it.str + (it.hasEOL ? '\n' : ' ')).join('');

    if (text.replace(/\s/g, '').length < 30) {
      // Little or no text layer: this page is probably a scan, so OCR a picture of it
      usedOcr = true;
      const viewport = page.getViewport({ scale: 2 });
      const canvas = document.createElement('canvas');
      canvas.width = viewport.width;
      canvas.height = viewport.height;
      await page.render({ canvas, viewport }).promise;
      const r = await ocrImage(canvas, (p, label) =>
        onProgress?.(p == null ? null : (i + p) / total, `${label} · page ${n}`));
      text = r.text;
      confidences.push(r.confidence);
    } else {
      onProgress?.((i + 1) / total, `Reading page ${n}`);
    }
    parts.push(cleanText(text));
  }

  return {
    text: parts.filter(Boolean).join('\n\n'),
    method: usedOcr ? 'ocr' : 'pdf_text',
    engine: usedOcr ? OCR_ENGINE : 'pdf.js',
    confidence: confidences.length ? Math.round(confidences.reduce((a, b) => a + b, 0) / confidences.length) : null,
    pageCount: pdf.numPages,
    pageFrom: from,
    pageTo: to,
  };
}

/* ---------- Helpers ---------- */

/** Tidies OCR output: joins words broken across lines, removes extra spaces and empty lines. */
export function cleanText(text) {
  return (text || '')
    .replace(/\r/g, '')
    .replace(/(\w)-\n(\w)/g, '$1$2')  // "fertil-\nizer" → "fertilizer"
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export const wordCount = text => (text.match(/\S+/g) || []).length;

/** Frees a PDF's memory. pdf.js 6 moved destroy() from the document to its loading task. */
export function closePdfDocument(pdf) {
  try {
    const p = pdf?.loadingTask?.destroy ? pdf.loadingTask.destroy() : pdf?.destroy?.();
    p?.catch?.(() => {});
  } catch { /* already closed */ }
}
