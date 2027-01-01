// =====================================================================
// AgriExplain Edge Function: simplify  (Farmer app: one model, ChatGPT by default)
// Turns the extracted text of a document into a simple explanation.
//
// Runs on Supabase's servers, so the API key is never sent to phones.
// Request (POST, signed-in user or guest):  { extraction_id, language: "en" | "fil" }
// Response: { explanation: { id, language, title, explanation, key_terms, model }, cached }
//
// Secrets: FARMER_PROVIDER  optional: openai (default, cheapest in testing) | gemini | anthropic
//          the chosen model's API key (OPENAI_API_KEY, GEMINI_API_KEY or ANTHROPIC_API_KEY) — see ../_shared/ai.ts
//   DAILY_LIMIT_GUEST    optional, explanations per guest per day (default 5)
//   DAILY_LIMIT_ACCOUNT  optional, explanations per account per day (default 15)
// =====================================================================
import { createClient } from 'npm:@supabase/supabase-js@2';
import {
  LANGUAGE_NAMES, MAX_OUTPUT_TOKENS, MAX_SOURCE_CHARS, UserError, callGemini, countSince, cors, currentGeminiModel,
  callProvider, costUsd, fillPrompt, listGeminiModels, type Provider, withRetry, parseAnswer, publicView, reply, serviceKey, sha256, startOfPacificDay, type Row,
} from '../_shared/ai.ts';

const TEMPERATURE = 0.2; // Gemini only: low = consistent, faithful wording (the others use their default)
const FARMER_PROVIDERS: Provider[] = ['openai', 'gemini', 'anthropic'];
const env = (Deno.env.get('FARMER_PROVIDER') ?? 'openai').trim().toLowerCase() as Provider;
const PROVIDER: Provider = FARMER_PROVIDERS.includes(env) ? env : 'openai';
const LIMIT_GUEST = Number(Deno.env.get('DAILY_LIMIT_GUEST') ?? 5);
const LIMIT_ACCOUNT = Number(Deno.env.get('DAILY_LIMIT_ACCOUNT') ?? 15);

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Use POST.' }, 405);

  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: { persistSession: false } });

    // 1. Who is calling? (guests have an anonymous account, so they pass too)
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !user) throw new UserError('Please open the app again.', 'unauthorized', 401);

    const body = await req.json().catch(() => ({}));

    // Setup helper for researchers: which Gemini models can this key use?
    if (body.action === 'list_models') {
      const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single();
      if (profile?.role !== 'researcher') throw new UserError('Researchers only.', 'forbidden', 403);
      return reply({ current: currentGeminiModel(), models: await listGeminiModels() });
    }

    // 2. Check the request
    const { extraction_id, language } = body;
    if (!extraction_id || !LANGUAGE_NAMES[language]) throw new UserError('Missing document or language.', 'bad_request', 400);

    // 3. Load the text; only the document's owner may explain it
    const { data: ex } = await admin
      .from('extractions')
      .select('id, raw_text, edited_text, documents!inner(owner_id)')
      .eq('id', extraction_id)
      .maybeSingle();
    if (!ex || (ex.documents as Row).owner_id !== user.id) throw new UserError('Document not found.', 'not_found', 404);
    const source = (ex.edited_text ?? ex.raw_text ?? '').trim();
    if (!source) throw new UserError('There is no text to explain.', 'bad_request', 400);
    if (source.length > MAX_SOURCE_CHARS) throw new UserError('This part is too long. Please choose fewer pages.', 'too_long', 413);
    const sourceHash = await sha256(source);

    // 4. The prompt: the newest frozen one, otherwise the newest draft
    const { data: prompt } = await admin
      .from('prompts').select('id, version, template')
      .order('is_frozen', { ascending: false }).order('created_at', { ascending: false })
      .limit(1).single();
    if (!prompt) throw new UserError('The AI is not set up yet.', 'not_configured', 503);

    // 5. Already explained (same text, language and prompt)? Reuse it: no API call, no quota used
    const { data: cached } = await admin
      .from('explanations').select('*')
      .eq('extraction_id', ex.id).eq('provider', PROVIDER).eq('language', language)
      .eq('prompt_id', prompt.id).eq('source_hash', sourceHash).eq('run_type', 'farmer')
      .order('created_at', { ascending: false }).limit(1).maybeSingle();
    if (cached) return reply({ explanation: publicView(cached), cached: true });

    // 6. Limits: per person per day, the model's optional requests-per-day cap, and its credit budget
    const dayStart = startOfPacificDay();
    const limit = user.is_anonymous ? LIMIT_GUEST : LIMIT_ACCOUNT;
    if (await countSince(admin, { created_by: user.id, run_type: 'farmer' }, dayStart) >= limit) {
      throw new UserError(
        user.is_anonymous
          ? `You've reached today's limit of ${limit} explanations for guests. Create a free account for more, or come back tomorrow.`
          : `You've reached today's limit of ${limit} explanations. Please come back tomorrow.`,
        'daily_limit', 429);
    }
    const { data: budget } = await admin.from('api_budgets').select('is_connected, daily_request_limit, budget_usd').eq('provider', PROVIDER).single();
    if (budget && !budget.is_connected) throw new UserError('The AI is turned off right now.', 'not_configured', 503);
    // Requests today: explanations plus researcher fact-check calls (same key, same quota)
    const { count: judgeCount } = await admin.from('judge_calls').select('id', { count: 'exact', head: true })
      .eq('judge_provider', PROVIDER).gte('created_at', dayStart.toISOString());
    if (budget?.daily_request_limit && (await countSince(admin, { provider: PROVIDER }, dayStart)) + (judgeCount ?? 0) >= budget.daily_request_limit) {
      throw new UserError('AgriExplain has reached its daily limit. Please try again tomorrow.', 'busy', 429);
    }
    if (budget?.budget_usd) {
      const [{ data: spent }, { data: judged }] = await Promise.all([
        admin.from('explanations').select('cost_usd').eq('provider', PROVIDER),
        admin.from('judge_calls').select('cost_usd').eq('judge_provider', PROVIDER),
      ]);
      const total = [...(spent ?? []), ...(judged ?? [])].reduce((sum: number, r: Row) => sum + Number(r.cost_usd ?? 0), 0);
      if (total >= Number(budget.budget_usd) * 0.95) {
        throw new UserError('AgriExplain has used up its AI credit for now. Please try again later.', 'busy', 429);
      }
    }

    // 7. Ask the farmer model
    const filled = fillPrompt(prompt.template, language, source);
    const result = PROVIDER === 'gemini'
      ? await withRetry(() => callGemini(filled, { temperature: TEMPERATURE }))
      : await callProvider(PROVIDER, filled);
    const latency = result.latencyMs ?? 0;
    const answer = parseAnswer(result.text);

    // 8. Save (only the Edge Functions can write explanations)
    const { data: row, error: saveError } = await admin.from('explanations').insert({
      extraction_id: ex.id,
      prompt_id: prompt.id,
      provider: PROVIDER,
      model_name: result.model,
      language,
      output_text: answer.explanation,
      output_json: answer,
      run_type: 'farmer',
      temperature: PROVIDER === 'gemini' ? TEMPERATURE : null,
      max_output_tokens: MAX_OUTPUT_TOKENS,
      input_tokens: result.inputTokens,
      output_tokens: result.outputTokens,
      latency_ms: latency,
      cost_usd: costUsd(PROVIDER, result.model, result.inputTokens ?? 0, result.outputTokens ?? 0),
      created_by: user.id,
      source_hash: sourceHash,
    }).select().single();
    if (saveError) throw saveError;

    return reply({ explanation: publicView(row), cached: false });
  } catch (err) {
    if (err instanceof UserError) return reply({ error: err.userMessage, code: err.code }, err.status);
    console.error(err);
    return reply({ error: 'Something went wrong. Please try again.', code: 'server_error' }, 500);
  }
});
