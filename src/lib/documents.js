/* Saving documents and their extracted text to Supabase.
   - Account holders: the file goes to Storage (documents/<user id>/<document id>.<ext>) for their history
   - Guests: only the text is kept (needed for the explanation); the file itself is not stored */
import { supabase } from './supabase.js';

const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'application/pdf': 'pdf' };

/** "Rice fertilizer guide.jpg" → "Rice fertilizer guide"; photos get a dated name. */
export function titleFromFile(file, kind) {
  if (kind === 'camera' || /^(image|img|photo|pxl|dsc)[-_ ]?\d/i.test(file.name)) {
    return 'Photo ' + new Date().toLocaleString('en-PH', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  }
  return file.name.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim() || 'Untitled document';
}

/**
 * Creates the document row (and uploads the file for account holders), then saves the extracted text.
 * Returns { document, extraction }.
 */
export async function saveDocument({ file, kind, result, keepFile }) {
  const { data: { user } } = await supabase.auth.getUser();
  const id = crypto.randomUUID();
  const isPdf = file.type === 'application/pdf';
  let storagePath = null;

  if (keepFile) {
    const blob = result.upload;
    storagePath = `${user.id}/${id}.${EXT[blob.type] || 'bin'}`;
    const { error } = await supabase.storage.from('documents').upload(storagePath, blob, { contentType: blob.type });
    if (error) throw error;
  }

  const { data: document, error: docErr } = await supabase.from('documents').insert({
    id,
    title: titleFromFile(file, kind),
    file_type: isPdf ? 'pdf' : 'image',
    source_kind: kind,
    storage_path: storagePath,
    page_count: result.pageCount,
  }).select().single();
  if (docErr) throw docErr;

  const extraction = await addExtraction(id, result);
  return { document, extraction };
}

/** Saves extracted text for a document (also used for another part of an already-saved PDF). */
export async function addExtraction(documentId, result) {
  const row = {
    document_id: documentId,
    method: result.method,
    ocr_engine: result.engine,
    raw_text: result.text,
    confidence: result.confidence,
  };
  // Only for part of a long PDF (needs the 20261225010000_long_pdfs.sql update)
  if (result.pageFrom) Object.assign(row, { page_from: result.pageFrom, page_to: result.pageTo, section_title: result.sectionTitle || null });

  const { data: extraction, error: exErr } = await supabase.from('extractions').insert(row).select().single();
  if (exErr) throw exErr;
  return extraction;
}

/** Saves the user's corrections to the OCR text. */
export async function saveEditedText(extractionId, text) {
  const { error } = await supabase.from('extractions').update({ edited_text: text }).eq('id', extractionId);
  if (error) throw error;
}

const EXTRACTION_COLS = 'id, raw_text, edited_text, confidence, method, created_at';
let hasPageColumns = true; // false until the long-PDF database update has been run

/** The user's own documents, newest first, each with its extractions. */
export async function listMyDocuments(limit = 50) {
  try {
    return await queryMyDocuments(limit, hasPageColumns ? `${EXTRACTION_COLS}, page_from, page_to, section_title` : EXTRACTION_COLS);
  } catch (err) {
    if (hasPageColumns && /page_from|section_title/.test(err.message || '')) {
      hasPageColumns = false; // database not updated yet: carry on without page ranges
      return queryMyDocuments(limit, EXTRACTION_COLS);
    }
    throw err;
  }
}

async function queryMyDocuments(limit, extractionCols) {
  const { data: { user } } = await supabase.auth.getUser();
  const { data, error } = await supabase
    .from('documents')
    .select(`id, title, file_type, source_kind, page_count, storage_path, created_at, extractions(${extractionCols})`)
    .eq('owner_id', user.id)
    .eq('is_test_document', false)
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw error;
  return data;
}

/** A short-lived link to view a stored file (private bucket). */
export async function fileUrl(storagePath) {
  const { data, error } = await supabase.storage.from('documents').createSignedUrl(storagePath, 60 * 10);
  if (error) throw error;
  return data.signedUrl;
}
