// =====================================================================
// AgriExplain: unsupported-information check (method version below)
// Each output is checked sentence by sentence by the two models that did NOT write it,
// so no model judges its own output. Rule: a sentence is flagged as unsupported if
// at least one judge says it is unsupported.
// Unsupported information rate = flagged sentences ÷ all sentences × 100.
// =====================================================================
import { type AiResult, type Provider, type Row, callProvider } from './ai.ts';

// judge-v2: Gemini fact-checks at a fixed low thinking level (it was too slow for the server's time limit at its default).
// ChatGPT and Claude judge exactly as in judge-v1, so their judge-v1 verdicts still count.
export const JUDGE_VERSION = 'judge-v2';
export const GEMINI_JUDGE_THINKING = Deno.env.get('JUDGE_GEMINI_THINKING') ?? 'low';
/** Judge versions whose verdicts count for this judge. */
export const judgeVersionsFor = (judge: Provider) => judge === 'gemini' ? [JUDGE_VERSION] : ['judge-v1', JUDGE_VERSION];
/** The judge's settings, as recorded with its scores. */
export const judgeSettings = (judge: Provider) => judge === 'gemini' ? { thinking: GEMINI_JUDGE_THINKING } : { thinking: 'model default' };
export const FLAG_RULE = 'flagged if at least one judge labels the sentence unsupported';

export const JUDGE_PROMPT = `You are checking a simplified explanation against its SOURCE TEXT for a research study.
The explanation may be written in a different language than the source (for example Filipino); a correct translation counts as supported.

For each numbered SENTENCE, choose one label:
- "supported": everything the sentence states (facts, numbers, units, timings, steps, advice) is in the source or follows directly from it. Simpler wording, explaining a term, or translating is fine.
- "unsupported": the sentence adds information that is not in the source (a claim, number, result, advice, warning or recommendation), or changes or reverses a number or meaning from the source.
- "not_a_claim": the sentence states no information, for example a heading or "Here are the steps:".

Give one verdict for every sentence, with a short reason in English (at most 20 words).
Answer with JSON only: {"verdicts": [{"n": 1, "label": "supported", "reason": "..."}]}

SOURCE TEXT:
{SOURCE}

SENTENCES:
{SENTENCES}`;

const JUDGE_SCHEMA = {
  type: 'object',
  properties: {
    verdicts: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          label: { type: 'string', enum: ['supported', 'unsupported', 'not_a_claim'] },
          reason: { type: 'string' },
        },
        required: ['n', 'label', 'reason'],
        additionalProperties: false,
      },
    },
  },
  required: ['verdicts'],
  additionalProperties: false,
};

export interface Verdict { label: 'supported' | 'unsupported' | 'not_a_claim'; reason: string }

/** Asks one judge model to label every sentence. Missing verdicts are counted as "no verdict". */
export async function judgeSentences(judge: Provider, source: string, sentences: string[]) {
  const prompt = JUDGE_PROMPT
    .replace('{SOURCE}', () => source)
    .replace('{SENTENCES}', () => sentences.map((s, i) => `${i + 1}. ${s}`).join('\n'));
  const result: AiResult = await callProvider(judge, prompt, {
    schema: JUDGE_SCHEMA, schemaName: 'fact_check',
    retryForMs: 75_000, // one judge per request, so there is time to wait out a busy provider (server limit ~150 s)
    ...(judge === 'gemini' ? { thinkingLevel: GEMINI_JUDGE_THINKING } : {}),
  });
  let parsed: Row = {};
  try { parsed = JSON.parse(result.text.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '')); } catch { /* handled below */ }
  const verdicts: Record<number, Verdict> = {};
  for (const v of Array.isArray(parsed.verdicts) ? parsed.verdicts : []) {
    const n = Number(v?.n);
    if (n >= 1 && n <= sentences.length && ['supported', 'unsupported', 'not_a_claim'].includes(v.label)) {
      verdicts[n] = { label: v.label, reason: String(v.reason ?? '').slice(0, 300) };
    }
  }
  return { verdicts, result, complete: Object.keys(verdicts).length === sentences.length };
}

/** Combines the judges' verdicts into flagged sentences, the rate, and agreement between judges. */
export function combineVerdicts(sentences: string[], byJudge: Partial<Record<Provider, Record<number, Verdict>>>) {
  const judges = Object.keys(byJudge) as Provider[];
  const rows = sentences.map((text, i) => {
    const n = i + 1;
    const verdicts: Row = {};
    for (const j of judges) if (byJudge[j]?.[n]) verdicts[j] = byJudge[j]![n];
    const labels = Object.values(verdicts).map((v: Row) => v.label);
    return { n, text, verdicts, flagged: labels.includes('unsupported') };
  });
  const flagged = rows.filter(r => r.flagged);
  // Agreement: sentences where both judges gave a verdict and the labels match
  const both = rows.filter(r => Object.keys(r.verdicts).length === 2);
  const agree = both.filter(r => { const [a, b] = Object.values(r.verdicts) as Row[]; return a.label === b.label; }).length;
  return {
    rows,
    flagged: flagged.map(r => ({ n: r.n, text: r.text, reasons: Object.entries(r.verdicts).filter(([, v]) => (v as Row).label === 'unsupported').map(([j, v]) => ({ judge: j, reason: (v as Row).reason })) })),
    rate: sentences.length ? Math.round((flagged.length / sentences.length) * 10000) / 100 : null,
    agreement: both.length ? Math.round((agree / both.length) * 10000) / 100 : null,
  };
}
