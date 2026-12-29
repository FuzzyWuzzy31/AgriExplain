// =====================================================================
// AgriExplain: shared code for the Edge Functions
// - helpers (CORS, errors, hashing, the secret key)
// - one function per AI provider, all with the same prompt and the same JSON answer format:
//   { "title", "explanation", "key_terms": [{ "term", "meaning" }] }
//
// Secrets (Supabase Dashboard → Edge Functions → Secrets):
//   GEMINI_API_KEY      Gemini (paid, $5 credit)            GEMINI_MODEL   optional
//   OPENAI_API_KEY      ChatGPT (researchers only)      OPENAI_MODEL   optional
//   ANTHROPIC_API_KEY   Claude (researchers only)       CLAUDE_MODEL   optional
//   CLAUDE_FALLBACKS    optional, "on" to allow Claude's refusal fallback (off by default, see callClaude)
//   OPENAI_PRICE_IN / OPENAI_PRICE_OUT, CLAUDE_PRICE_IN / CLAUDE_PRICE_OUT, GEMINI_PRICE_IN / GEMINI_PRICE_OUT
//                       optional, USD per 1M tokens, when the model is not in the PRICES table
// =====================================================================
import { type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import Anthropic from 'npm:@anthropic-ai/sdk@1.25.0';

export type Provider = 'gemini' | 'openai' | 'anthropic';
export type Row = Record<string, any>;

export const LANGUAGE_NAMES: Record<string, string> = { en: 'English', fil: 'Filipino (Tagalog)' };
export const MAX_SOURCE_CHARS = 60_000; // about 10 pages of text
export const MAX_OUTPUT_TOKENS = 16_000; // room for the models' thinking plus the answer

// Study models (mid tier for every provider, chosen by the researcher to balance accuracy and cost).
// Research runs use exactly these models: no automatic switching.
export const MODELS: Record<Provider, string> = {
  gemini: Deno.env.get('GEMINI_MODEL') ?? 'gemini-helium',
  openai: Deno.env.get('OPENAI_MODEL') ?? 'gpt-6.1-terra',
  anthropic: Deno.env.get('CLAUDE_MODEL') ?? 'claude-sonnet-5-6',
};
export const KEY_NAMES: Record<Provider, string> = { gemini: 'GEMINI_API_KEY', openai: 'OPENAI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' };
export const hasKey = (p: Provider) => Boolean(Deno.env.get(KEY_NAMES[p]));

/** USD per 1M tokens [input, output]. Check the providers' pricing pages; override with the *_PRICE_* secrets. */
const PRICES: Record<string, [number, number]> = {
  'claude-opus-5-6': [4, 20], 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-6': [2, 10], 'claude-haiku-5-5': [0.1, 0.5],
  'claude-opus-4-8': [5, 25], 'claude-sonnet-5': [2, 10],
  'gemini-helium': [1.5, 7.5],
  'gpt-6.3-astra': [8, 40], 'gpt-6.2-sol': [2, 10], 'gpt-6.1-terra': [1, 5], 'gpt-6-luna': [0.1, 0.5],
};

export function costUsd(provider: Provider, model: string, inputTokens: number, outputTokens: number): number {
  const env = provider === 'openai' ? 'OPENAI' : provider === 'gemini' ? 'GEMINI' : 'CLAUDE';
  const override = [Number(Deno.env.get(`${env}_PRICE_IN`)), Number(Deno.env.get(`${env}_PRICE_OUT`))];
  const known = Object.entries(PRICES).find(([id]) => model === id || model.startsWith(id + '-'))?.[1];
  const [pin, pout] = override[0] && override[1] ? override : known ?? (provider === 'anthropic' ? [4, 20] : [8, 40]); // unknown: assume a high price
  return (inputTokens * pin + outputTokens * pout) / 1_000_000;
}

/* ---------------- Helpers ---------------- */

export const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
export const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

/** An error with a message that is safe and plain enough to show in the app. */
export class UserError extends Error {
  constructor(public userMessage: string, public code: string, public status = 400) { super(userMessage); }
}

/** The project's secret key: legacy service_role, or the new SUPABASE_SECRET_KEYS. */
export function serviceKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  const keys = JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}');
  const key = keys.default ?? Object.values(keys)[0];
  if (!key) throw new Error('No Supabase secret key available to the function');
  return key as string;
}

export async function sha256(text: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(bytes)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** Gemini's free-tier daily quota resets at midnight Pacific time. */
export function startOfPacificDay(): Date {
  const now = new Date();
  const pacific = new Date(now.toLocaleString('en-US', { timeZone: 'America/Los_Angeles' }));
  const offset = now.getTime() - pacific.getTime();
  pacific.setHours(0, 0, 0, 0);
  return new Date(pacific.getTime() + offset);
}

export async function countSince(admin: SupabaseClient, filters: Record<string, string>, since: Date) {
  let q = admin.from('explanations').select('id', { count: 'exact', head: true }).gte('created_at', since.toISOString());
  for (const [k, v] of Object.entries(filters)) q = q.eq(k, v);
  const { count, error } = await q;
  if (error) throw error;
  return count ?? 0;
}

export const fillPrompt = (template: string, language: string, source: string) =>
  template.replaceAll('{LANGUAGE}', () => LANGUAGE_NAMES[language]).replaceAll('{TEXT}', () => source); // passed as functions so a dollar sign in the text is kept as is

export const publicView = (row: Row) => ({
  id: row.id,
  provider: row.provider,
  language: row.language,
  title: row.output_json?.title ?? '',
  explanation: row.output_text,
  key_terms: row.output_json?.key_terms ?? [],
  model: row.model_name,
  latency_ms: row.latency_ms,
  input_tokens: row.input_tokens,
  output_tokens: row.output_tokens,
  cost_usd: Number(row.cost_usd ?? 0),
  fallback_used: Boolean(row.output_json?.fallback_used),
  created_at: row.created_at,
});

/** Reads the model's JSON answer; falls back to plain text if it isn't valid JSON. */
export function parseAnswer(raw: string) {
  const cleaned = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/, '');
  try {
    const j = JSON.parse(cleaned);
    if (typeof j.explanation !== 'string' || !j.explanation.trim()) throw new Error('no explanation');
    return {
      title: String(j.title ?? '').trim().slice(0, 120),
      explanation: j.explanation.trim(),
      key_terms: (Array.isArray(j.key_terms) ? j.key_terms : [])
        .filter((t: { term?: string; meaning?: string }) => t?.term && t?.meaning)
        .slice(0, 5)
        .map((t: { term: string; meaning: string }) => ({ term: String(t.term).trim(), meaning: String(t.meaning).trim() })),
      parsed: true,
    };
  } catch {
    return { title: '', explanation: raw.trim(), key_terms: [], parsed: false };
  }
}

/* ---------------- The answer format (same for every model) ---------------- */

// Standard JSON Schema (OpenAI and Claude structured outputs)
const JSON_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    explanation: { type: 'string' },
    key_terms: {
      type: 'array',
      items: {
        type: 'object',
        properties: { term: { type: 'string' }, meaning: { type: 'string' } },
        required: ['term', 'meaning'],
        additionalProperties: false,
      },
    },
  },
  required: ['title', 'explanation', 'key_terms'],
  additionalProperties: false,
};

// Gemini's schema dialect
const GEMINI_SCHEMA = {
  type: 'OBJECT',
  properties: {
    title: { type: 'STRING' },
    explanation: { type: 'STRING' },
    key_terms: {
      type: 'ARRAY',
      items: { type: 'OBJECT', properties: { term: { type: 'STRING' }, meaning: { type: 'STRING' } }, required: ['term', 'meaning'] },
    },
  },
  required: ['title', 'explanation', 'key_terms'],
};

/** Standard JSON Schema → Gemini's schema dialect (upper-case types, no additionalProperties). */
function toGeminiSchema(schema: Row): Row {
  const out: Row = {};
  for (const [k, v] of Object.entries(schema)) {
    if (k === 'additionalProperties') continue;
    if (k === 'type') out.type = String(v).toUpperCase();
    else if (k === 'properties') out.properties = Object.fromEntries(Object.entries(v as Row).map(([pk, pv]) => [pk, toGeminiSchema(pv as Row)]));
    else if (k === 'items') out.items = toGeminiSchema(v as Row);
    else out[k] = v;
  }
  return out;
}

/** Options shared by the provider calls. schema: a different JSON answer format (default: the explanation format). */
export interface CallOptions {
  temperature?: number; strict?: boolean; schema?: Row; schemaName?: string;
  thinkingLevel?: string; // Gemini only: fixed thinking level (used for fact-checking); unset = model default
  retryForMs?: number;    // keep retrying a busy provider this long (see withRetry)
}

/** What every provider returns. */
export interface AiResult {
  text: string;
  model: string;          // the exact model that answered
  inputTokens: number;
  outputTokens: number;   // includes thinking tokens (they are billed as output)
  fallbackUsed?: boolean; // Claude only: another model answered after a refusal
  latencyMs?: number;     // time of the attempt that succeeded (set by withRetry)
  attempts?: number;      // 1 = first try worked; more = retried after "busy" errors
}

/**
 * Retries when the provider's servers are busy (5xx / overloaded), up to 2 more times, a few seconds apart.
 * Rate limits and quota errors are not retried. latencyMs counts only the attempt that succeeded,
 * so retries do not distort the response-time results.
 */
const RETRY_DELAYS_MS = [3000, 8000];
const LONG_RETRY_DELAYS_MS = [3000, 8000, 15000, 20000, 25000, 30000];
/**
 * Retries when the provider is busy (5xx). Default: two retries (3 s, 8 s).
 * retryForMs: keep retrying with longer waits while the waiting stays inside this time (short requests such as fact checks).
 */
export async function withRetry(fn: () => Promise<AiResult>, retryForMs = 0): Promise<AiResult> {
  const begun = Date.now();
  const delays = retryForMs ? LONG_RETRY_DELAYS_MS : RETRY_DELAYS_MS;
  for (let attempt = 0; ; attempt++) {
    const started = Date.now();
    try {
      const result = await fn();
      return { ...result, latencyMs: Date.now() - started, attempts: attempt + 1 };
    } catch (err) {
      const busy = err instanceof UserError && err.code === 'busy' && err.status >= 500;
      const wait = delays[attempt];
      const inTime = !retryForMs || Date.now() - begun + (wait ?? 0) <= retryForMs;
      if (!busy || wait === undefined || !inTime) throw err;
      console.log(`Provider busy; retry ${attempt + 1} in ${wait} ms`);
      await new Promise(r => setTimeout(r, wait));
    }
  }
}

const TOO_LONG = () => new UserError('This part is too long to explain at once. Please choose fewer pages.', 'too_long', 422);
const BLOCKED = () => new UserError('The AI could not explain this text. Please check the text and try again.', 'ai_blocked', 422);

/* ---------------- Gemini ---------------- */

// If the model is not available to the key (Google retires models), the newest stable Flash model is picked automatically.
let geminiModel = MODELS.gemini;
let geminiChecked = false;
// Lowest thinking level the model accepts (tried in order; null = send no thinking setting)
const THINKING_LEVELS = ['minimal', 'low', null];
let thinkingStep = 0;

export const currentGeminiModel = () => geminiModel;

/** Gemini models this key can call (names without "models/"). */
export async function listGeminiModels(): Promise<string[]> {
  const res = await fetch('https://generativelanguage.googleapis.com/v1beta/models?pageSize=200', {
    headers: { 'x-goog-api-key': Deno.env.get('GEMINI_API_KEY') ?? '' },
  });
  const data = await res.json().catch(() => ({}));
  return (data.models ?? [])
    .filter((m: Row) => m.supportedGenerationMethods?.includes('generateContent'))
    .map((m: Row) => String(m.name).replace('models/', ''));
}

/** Picks the newest stable "gemini-X-flash" model (then Flash-Lite, then any Flash, including previews). */
async function pickGeminiModel() {
  const names = await listGeminiModels();
  const version = (n: string) => parseFloat(n.match(/^gemini-(\d+(?:\.\d+)?)/)?.[1] ?? '0');
  const newest = (list: string[]) => list.sort((a, b) => version(b) - version(a))[0];
  const pick = newest(names.filter(n => /^gemini-\d+(\.\d+)?-flash(-\d{3})?$/.test(n)))
    ?? newest(names.filter(n => /^gemini-\d+(\.\d+)?-flash-lite(-\d{3})?$/.test(n)))
    ?? newest(names.filter(n => /^gemini-[\d.]+-flash/.test(n) && !/(image|tts|audio|live|embedding)/.test(n)));
  console.log('Gemini model', MODELS.gemini, 'not available; picked', pick, 'from', names.length, 'models');
  return pick;
}

/**
 * opts.strict (research runs): always the study model, the model's own default thinking, no automatic switching.
 * Otherwise (farmer app): minimal thinking for speed, and a fallback model if the study model is unavailable.
 */
export async function callGemini(prompt: string, opts: CallOptions = {}): Promise<AiResult> {
  const apiKey = Deno.env.get('GEMINI_API_KEY');
  if (!apiKey) throw new UserError('The AI is not set up yet.', 'not_configured', 503);
  const model = opts.strict ? MODELS.gemini : geminiModel;

  const generationConfig: Record<string, unknown> = {
    maxOutputTokens: MAX_OUTPUT_TOKENS,
    responseMimeType: 'application/json',
    responseSchema: opts.schema ? toGeminiSchema(opts.schema) : GEMINI_SCHEMA,
  };
  if (opts.temperature !== undefined) generationConfig.temperature = opts.temperature;
  // Think as little as possible (faster, fewer tokens). Falls back if a model rejects the setting.
  if (opts.strict && opts.thinkingLevel) generationConfig.thinkingConfig = { thinkingLevel: opts.thinkingLevel }; // e.g. Gemini as fact checker
  else if (opts.strict) { /* research: model default */ }
  else if (/^gemini-2\.5-flash/.test(model)) generationConfig.thinkingConfig = { thinkingBudget: 0 };
  else if (/^gemini-([3-9]|\d{2})/.test(model) && THINKING_LEVELS[thinkingStep]) generationConfig.thinkingConfig = { thinkingLevel: THINKING_LEVELS[thinkingStep] };

  const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': apiKey },
    body: JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }], generationConfig }),
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    console.error('Gemini error', res.status, JSON.stringify(data).slice(0, 500));
    if (res.status === 429 && /per ?day/i.test(JSON.stringify(data))) {
      // Google's free daily request quota for this model is used up (resets at midnight Pacific time)
      throw new UserError("Gemini's free daily limit from Google is used up. It resets at 4 pm Philippine time.", 'daily_limit', 429);
    }
    if (res.status === 429) throw new UserError('AgriExplain is busy right now. Please try again in a little while.', 'busy', 429);
    if (res.status === 503 || res.status === 500) throw new UserError('The AI service is busy. Please try again in a minute.', 'busy', 503);
    if (res.status === 404) {
      if (!opts.strict && !geminiChecked) {
        geminiChecked = true;
        const picked = await pickGeminiModel();
        if (picked) { geminiModel = picked; return callGemini(prompt, opts); }
      }
      throw new UserError(`The AI model "${model}" is not available. Check the GEMINI_MODEL secret.`, 'not_configured', 503);
    }
    if (res.status === 400 && opts.thinkingLevel && /thinking/i.test(JSON.stringify(data))) {
      // Never switch a study setting silently
      throw new UserError(`Gemini does not accept the thinking level "${opts.thinkingLevel}" (set the JUDGE_GEMINI_THINKING secret).`, 'not_configured', 503);
    }
    if (res.status === 400 && generationConfig.thinkingConfig && /thinking/i.test(JSON.stringify(data))) {
      thinkingStep++;
      return callGemini(prompt, opts);
    }
    if (res.status === 400 || res.status === 403) throw new UserError('The AI is not set up correctly (check the API key).', 'not_configured', 503);
    throw new UserError('Could not make the explanation. Please try again.', 'ai_error', 502);
  }

  const candidate = data.candidates?.[0];
  if (!candidate) throw BLOCKED();
  if (candidate.finishReason === 'MAX_TOKENS') throw TOO_LONG();
  if (candidate.finishReason && candidate.finishReason !== 'STOP') throw BLOCKED();
  const usage = data.usageMetadata ?? {};
  return {
    text: (candidate.content?.parts ?? []).filter((p: Row) => !p.thought).map((p: Row) => p.text ?? '').join(''),
    model: data.modelVersion ?? model,
    inputTokens: usage.promptTokenCount ?? 0,
    outputTokens: (usage.candidatesTokenCount ?? 0) + (usage.thoughtsTokenCount ?? 0),
  };
}

/* ---------------- ChatGPT (OpenAI) ---------------- */

export async function callOpenAI(prompt: string, opts: CallOptions = {}): Promise<AiResult> {
  const apiKey = Deno.env.get('OPENAI_API_KEY');
  if (!apiKey) throw new UserError('ChatGPT is not connected yet.', 'not_connected', 503);
  const model = MODELS.openai;

  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      max_completion_tokens: MAX_OUTPUT_TOKENS,
      response_format: { type: 'json_schema', json_schema: { name: opts.schemaName ?? 'explanation', strict: true, schema: opts.schema ?? JSON_SCHEMA } },
    }),
  });
  const data = await res.json().catch(() => ({}));

  if (!res.ok) {
    const detail = data.error?.message ?? `HTTP ${res.status}`;
    console.error('OpenAI error', res.status, detail);
    if (res.status === 401) throw new UserError('The ChatGPT key was not accepted. Check OPENAI_API_KEY.', 'not_configured', 503);
    if (res.status === 429 && data.error?.code === 'insufficient_quota') throw new UserError('The OpenAI credit has run out. Add credit on platform.openai.com.', 'budget', 402);
    if (res.status === 429) throw new UserError('ChatGPT is busy (rate limit). Try again in a minute.', 'busy', 429);
    if (res.status === 404) throw new UserError(`The model "${model}" is not available to this key. Check the OPENAI_MODEL secret.`, 'not_configured', 503);
    if (res.status >= 500) throw new UserError('The ChatGPT service is busy. Try again in a minute.', 'busy', 503);
    throw new UserError(`ChatGPT refused the request: ${detail}`, 'ai_error', 502);
  }

  const choice = data.choices?.[0];
  if (choice?.message?.refusal) throw BLOCKED();
  if (choice?.finish_reason === 'length') throw TOO_LONG();
  if (!choice?.message?.content) throw BLOCKED();
  return {
    text: choice.message.content,
    model: data.model ?? model,
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0, // includes reasoning tokens
  };
}

/* ---------------- Claude (Anthropic) ---------------- */

let claudeClient: Anthropic | null = null;

// Server-side refusal fallback: if Claude's safety checks decline a request, the API can re-run it on
// another Claude model in the same call. OFF by default because the study must use exactly CLAUDE_MODEL;
// a refusal is then recorded as a failed run. Turn on with CLAUDE_FALLBACKS=on (such runs are marked fallback_used).
const CLAUDE_FALLBACKS = (Deno.env.get('CLAUDE_FALLBACKS') ?? 'off') === 'on';

export async function callClaude(prompt: string, opts: CallOptions = {}, attempt = 1): Promise<AiResult> {
  const apiKey = Deno.env.get('ANTHROPIC_API_KEY');
  if (!apiKey) throw new UserError('Claude is not connected yet.', 'not_connected', 503);
  claudeClient ??= new Anthropic({ apiKey, maxRetries: 0 }); // retries are done by withRetry, so timing stays accurate
  const model = MODELS.anthropic;

  const params = {
    model,
    max_tokens: MAX_OUTPUT_TOKENS,
    messages: [{ role: 'user' as const, content: prompt }],
    // Thinking is always on for Claude Sonnet 5.6; effort sets how much. Medium is its default, set explicitly.
    output_config: { effort: 'medium', format: { type: 'json_schema', schema: opts.schema ?? JSON_SCHEMA } },
  };

  let response: Row;
  try {
    response = CLAUDE_FALLBACKS
      ? await claudeClient.beta.messages.create({ ...params, betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' } as any)
      : await claudeClient.messages.create(params as any);
  } catch (err) {
    console.error('Claude error', err instanceof Anthropic.APIError ? `${err.status} ${err.message}` : err);
    if (err instanceof Anthropic.AuthenticationError) throw new UserError('The Claude key was not accepted. Check ANTHROPIC_API_KEY.', 'not_configured', 503);
    if (err instanceof Anthropic.PermissionDeniedError) throw new UserError('This Claude key cannot use this model.', 'not_configured', 503);
    if (err instanceof Anthropic.NotFoundError) throw new UserError(`The model "${model}" is not available to this key. Check the CLAUDE_MODEL secret.`, 'not_configured', 503);
    if (err instanceof Anthropic.RateLimitError) throw new UserError('Claude is busy (rate limit). Try again in a minute.', 'busy', 429);
    if (err instanceof Anthropic.BadRequestError) {
      if (/credit balance/i.test(err.message)) throw new UserError('The Anthropic credit has run out. Add credit on platform.claude.com.', 'budget', 402);
      throw new UserError(`Claude refused the request: ${err.message}`, 'ai_error', 502);
    }
    if (err instanceof Anthropic.APIError) throw new UserError('The Claude service is busy. Try again in a minute.', 'busy', 503);
    throw new UserError('Could not reach Claude. Try again.', 'ai_error', 502);
  }

  if (response.stop_reason === 'schema_enforcement_failed') {
    if (attempt < 2) return callClaude(prompt, opts, attempt + 1); // discard and resend once
    throw BLOCKED();
  }
  if (response.stop_reason === 'refusal') {
    console.error('Claude refusal', JSON.stringify(response.stop_details ?? {}));
    throw BLOCKED();
  }
  if (response.stop_reason === 'max_tokens') throw TOO_LONG();

  const text = (response.content ?? []).filter((b: Row) => b.type === 'text').map((b: Row) => b.text).join('');
  if (!text) throw BLOCKED();
  return {
    text,
    model: response.model ?? model,
    inputTokens: response.usage?.input_tokens ?? 0,
    outputTokens: response.usage?.output_tokens ?? 0,
    fallbackUsed: (response.usage?.iterations ?? []).some((i: Row) => i.type === 'fallback_message'),
  };
}

/** Research runs: exactly the study model for each provider. */
export function callProvider(provider: Provider, prompt: string, opts: CallOptions = {}) {
  if (provider === 'gemini') return withRetry(() => callGemini(prompt, { ...opts, strict: true }), opts.retryForMs);
  if (provider === 'openai') return withRetry(() => callOpenAI(prompt, opts), opts.retryForMs);
  return withRetry(() => callClaude(prompt, opts), opts.retryForMs);
}
