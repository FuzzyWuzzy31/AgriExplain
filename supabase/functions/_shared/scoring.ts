// =====================================================================
// AgriExplain: automatic scores (method version below). Calculations only: no API calls.
//
// 1. Source fidelity = numeric key-fact recall
//    Key facts = the numbers in the source: amounts, doses, rates, ranges, timings, measurements,
//    fertilizer grades (e.g. 14-14-14). Score = % of the source's distinct key facts found in the output.
//    Numbers written as words (e.g. "four", "apat") count as found. Works for Filipino outputs too,
//    because numbers do not change between languages.
// 2. Readability
//    English: Flesch Reading Ease and Flesch-Kincaid Grade Level.
//    Both languages: average words per sentence, average letters per word, % long words (3+ syllables).
//    Filipino has no standard formula, so its main readability number is average words per sentence.
// 3. Sentences (for the unsupported-information check): the output split into sentences and list items.
// =====================================================================

export const SCORING_VERSION = 'v1';

/* ---------------- Text helpers ---------------- */

/** Markdown → plain text (keeps list items on their own lines). */
export function plainText(md: string): string {
  return String(md || '')
    .replace(/\r/g, '')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')        // headings
    .replace(/^\s*(?:[-*•]|\d{1,2}[.)])\s+/gm, '') // list markers
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/(^|[^*])\*(?!\s)(.+?)\*/g, '$1$2')
    .replace(/`([^`]+)`/g, '$1');
}

/**
 * Splits text into sentences: list items and lines are separate sentences, and lines are split
 * after . ! ? when the next character is a space and then a capital letter, digit or quote.
 * Decimals (2.5), abbreviations like "e.g." and "kg." in the middle of a sentence are kept together.
 */
export function splitSentences(md: string): string[] {
  const out: string[] = [];
  for (const line of plainText(md).split('\n')) {
    const t = line.trim();
    if (!t) continue;
    const parts = t.split(/(?<=[.!?])\s+(?=["“'(]?[A-ZÑ0-9])/);
    for (const p of parts) {
      const s = p.trim();
      if (s.replace(/[^\p{L}\p{N}]/gu, '').length >= 2) out.push(s);
    }
  }
  return out;
}

const words = (text: string) => (text.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []);

/* ---------------- 1. Key-fact recall ---------------- */

const NUMBER_WORDS: Record<string, number> = {
  // English
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, forty: 40, fifty: 50, hundred: 100,
  half: 0.5,
  // Filipino (Tagalog)
  isa: 1, dalawa: 2, tatlo: 3, apat: 4, lima: 5, anim: 6, pito: 7, walo: 8, siyam: 9, sampu: 10,
  labindalawa: 12, labinlima: 15, dalawampu: 20, tatlumpu: 30, apatnapu: 40, limampu: 50, sandaan: 100, isandaan: 100,
  kalahati: 0.5,
};

const num = (s: string) => Number(s.replace(/,/g, ''));
const fmt = (n: number) => String(Number.isInteger(n) ? n : Number(n.toFixed(4)));

/**
 * Finds the numeric facts in a text. Returns normalized keys:
 *  - grades:  "g:14-14-14"
 *  - ranges:  "r:45-50"   (45–50, 45 to 50, 45 hanggang 50)
 *  - numbers: "n:4"
 * Number words are turned into numbers first.
 */
export function numericFacts(text: string): string[] {
  let t = ' ' + plainText(text).toLowerCase() + ' ';
  // words → digits ("four" → 4, "apat na" → 4)
  t = t.replace(/(?<![\p{L}])([\p{L}]+)(?![\p{L}])/gu, w => (w in NUMBER_WORDS ? fmt(NUMBER_WORDS[w]) : w));
  // "1/2" → 0.5
  t = t.replace(/(?<![\d.])(\d+)\s*\/\s*(\d+)(?![\d.])/g, (_, a, b) => (Number(b) ? fmt(Number(a) / Number(b)) : _));

  const facts = new Set<string>();
  const N = String.raw`\d{1,3}(?:,\d{3})+(?:\.\d+)?|\d+(?:\.\d+)?`;
  // Fertilizer grades: 14-14-14, 46-0-0, 0-0-60
  t = t.replace(new RegExp(String.raw`(?<![\d.])(\d{1,2})\s*-\s*(\d{1,2})\s*-\s*(\d{1,2})(?![\d.])`, 'g'), (_, a, b, c) => {
    facts.add(`g:${Number(a)}-${Number(b)}-${Number(c)}`);
    return ' ';
  });
  // Ranges: 45–50, 1-2, 45 to 50, 45 hanggang 50, 45 at 50 (not years like 2020-2021 → still a range, fine)
  t = t.replace(new RegExp(String.raw`(?<![\d.])(${N})\s*(?:%|kg|g|l|ml|cm|mm|m|ha)?\s*(?:-|–|—|to|hanggang|until|hangang)\s*(${N})(?![\d])`, 'g'), (_, a, b) => {
    facts.add(`r:${fmt(num(a))}-${fmt(num(b))}`);
    return ' ';
  });
  // Single numbers
  for (const m of t.matchAll(new RegExp(String.raw`(?<![\d.])(${N})(?![\d])`, 'g'))) facts.add(`n:${fmt(num(m[1]))}`);
  return [...facts];
}

/** Turns a fact key back into readable text. */
export const factLabel = (key: string) => key.slice(2);

export function keyFactRecall(source: string, output: string) {
  const src = numericFacts(source);
  const out = new Set(numericFacts(output));
  // A range in the output also covers its two ends, and vice versa ("1-2" ↔ "1" and "2")
  for (const k of [...out]) if (k.startsWith('r:')) k.slice(2).split('-').forEach(x => out.add(`n:${x}`));
  const found: string[] = [], missing: string[] = [];
  for (const k of src) {
    const ok = out.has(k) || (k.startsWith('r:') && k.slice(2).split('-').every(x => out.has(`n:${x}`)));
    (ok ? found : missing).push(factLabel(k));
  }
  const srcSet = new Set(src.flatMap(k => (k.startsWith('r:') ? [k, ...k.slice(2).split('-').map(x => `n:${x}`)] : [k])));
  const extra = [...new Set(numericFacts(output))].filter(k => !srcSet.has(k) && !(k.startsWith('r:') && k.slice(2).split('-').every(x => srcSet.has(`n:${x}`)))).map(factLabel);
  return {
    score: src.length ? Math.round((found.length / src.length) * 10000) / 100 : null, // null: the source has no numbers
    total: src.length,
    found,
    missing,
    extra_numbers: extra, // numbers in the output that are not in the source (checked again by the fact-check judges)
  };
}

/* ---------------- 2. Readability ---------------- */

/** English syllables: vowel groups, minus a silent final "e", at least 1. */
function syllablesEn(word: string): number {
  const w = word.toLowerCase().replace(/[^a-z]/g, '');
  if (!w) return 0;
  if (w.length <= 3) return 1;
  const s = w.replace(/(?:[^laeiouy]es|ed|[^laeiouy]e)$/, '').replace(/^y/, '');
  return Math.max(1, (s.match(/[aeiouy]{1,2}/g) || []).length);
}

/** Filipino syllables: one per vowel (Tagalog syllables are built around single vowels). */
function syllablesFil(word: string): number {
  const w = word.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  return Math.max(1, (w.match(/[aeiou]/g) || []).length);
}

const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;

export function readability(output: string, language: 'en' | 'fil') {
  const sentences = splitSentences(output);
  const ws = sentences.flatMap(words).filter(w => /\p{L}/u.test(w));
  const syl = language === 'en' ? syllablesEn : syllablesFil;
  const nS = Math.max(1, sentences.length), nW = Math.max(1, ws.length);
  const syllables = ws.reduce((a, w) => a + syl(w), 0);
  const longWords = ws.filter(w => syl(w) >= 3).length;
  const letters = ws.reduce((a, w) => a + w.replace(/[^\p{L}]/gu, '').length, 0);

  const measures: Record<string, number> = {
    sentences: sentences.length,
    words: ws.length,
    avg_words_per_sentence: round(ws.length / nS),
    avg_letters_per_word: round(letters / nW),
    long_word_pct: round((longWords / nW) * 100),
    avg_syllables_per_word: round(syllables / nW),
  };
  if (language === 'en') {
    measures.flesch_reading_ease = round(206.835 - 1.015 * (ws.length / nS) - 84.6 * (syllables / nW));
    measures.flesch_kincaid_grade = round(0.39 * (ws.length / nS) + 11.8 * (syllables / nW) - 15.59);
  }
  return language === 'en'
    ? { value: measures.flesch_reading_ease, method: 'flesch-reading-ease', measures }
    : { value: measures.avg_words_per_sentence, method: 'avg-words-per-sentence', measures };
}
