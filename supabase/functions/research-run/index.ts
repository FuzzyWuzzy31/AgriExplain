// =====================================================================
// AgriExplain Edge Function: research-run  (Researcher Dashboard only)
// Runs the same source text through Gemini, ChatGPT and Claude with the same prompt,
// saves every output with its model version, tokens, time and cost.
//
// Requests (POST, signed-in researcher):
//   { action: "status" }
//       → which models are connected, their model names, credit used, and the current prompt
//   { action: "evaluate", explanation_id, judge?: provider, force?: boolean }
//       → { score: auto_scores row }  one fact-check judge per request (see the evaluate block)
//   { extraction_id, language: "en" | "fil", providers?: ["gemini","openai","anthropic"], force?: boolean }
//       → { run_type, prompt_version, results: [{ provider, status, explanation?, error?, code? }] }
//         status: "ok" (new run) | "cached" (same text, prompt, model and language already run) |
//                 "not_connected" | "error"
//
// Settings are the same for every model: same prompt, same JSON answer format, same output limit,
// and each provider's default temperature (Claude does not allow setting it, so none is set).
// Secrets: see ../_shared/ai.ts
// =====================================================================
import { createClient, type SupabaseClient } from 'npm:@supabase/supabase-js@2';
import {
  LANGUAGE_NAMES, MAX_OUTPUT_TOKENS, MAX_SOURCE_CHARS, MODELS, UserError, callProvider, costUsd, countSince, cors,
  fillPrompt, hasKey, parseAnswer, publicView, reply, serviceKey, sha256, startOfPacificDay,
  type Provider, type Row,
} from '../_shared/ai.ts';
import { SCORING_VERSION, keyFactRecall, readability, splitSentences } from '../_shared/scoring.ts';
import { FLAG_RULE, JUDGE_VERSION, combineVerdicts, judgeSentences, judgeSettings, judgeVersionsFor, type Verdict } from '../_shared/judge.ts';

const PROVIDERS: Provider[] = ['gemini', 'openai', 'anthropic'];
const STOP_AT = 0.95; // stop paid runs when 95% of the credit budget is used

const missingTable = (e: Row | null) => e && /judge_calls|does not exist|schema cache/i.test(e.message ?? ''); // before the Phase 6 SQL is run

/** Credit used by a provider: its explanations plus its fact-check (judge) calls. */
async function spentUsd(admin: SupabaseClient, provider: Provider) {
  const { data, error } = await admin.from('explanations').select('cost_usd').eq('provider', provider);
  if (error) throw error;
  const { data: judged, error: jErr } = await admin.from('judge_calls').select('cost_usd').eq('judge_provider', provider);
  if (jErr && !missingTable(jErr)) throw jErr;
  return [...(data ?? []), ...(judged ?? [])].reduce((sum: number, r: Row) => sum + Number(r.cost_usd ?? 0), 0);
}

/** Requests to a provider since a time: explanations plus fact-check calls. */
async function requestsToday(admin: SupabaseClient, provider: Provider, since: Date) {
  const { count, error } = await admin.from('judge_calls').select('id', { count: 'exact', head: true })
    .eq('judge_provider', provider).gte('created_at', since.toISOString());
  if (error && !missingTable(error)) throw error;
  return (await countSince(admin, { provider }, since)) + (count ?? 0);
}

async function currentPrompt(admin: SupabaseClient) {
  const { data: prompt } = await admin
    .from('prompts').select('id, version, template, is_frozen')
    .order('is_frozen', { ascending: false }).order('created_at', { ascending: false })
    .limit(1).single();
  if (!prompt) throw new UserError('No prompt has been set up yet.', 'not_configured', 503);
  return prompt;
}

Deno.serve(async req => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (req.method !== 'POST') return reply({ error: 'Use POST.' }, 405);

  try {
    const admin = createClient(Deno.env.get('SUPABASE_URL')!, serviceKey(), { auth: { persistSession: false } });

    // 1. Researchers only
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    const { data: { user }, error: authError } = await admin.auth.getUser(jwt);
    if (authError || !user) throw new UserError('Please sign in again.', 'unauthorized', 401);
    const { data: profile } = await admin.from('profiles').select('role').eq('id', user.id).single();
    if (profile?.role !== 'researcher') throw new UserError('Researchers only.', 'forbidden', 403);

    const body = await req.json().catch(() => ({}));
    const { data: budgets } = await admin.from('api_budgets').select('*');
    const budgetOf = (p: Provider) => (budgets ?? []).find((b: Row) => b.provider === p) ?? {};

    // 2. Status: what is connected, which models, how much credit is used
    if (body.action === 'status') {
      const prompt = await currentPrompt(admin);
      const dayStart = startOfPacificDay();
      const providers: Row = {};
      for (const p of PROVIDERS) {
        const connected = hasKey(p);
        // Keep api_budgets in step with the secrets (a key present = connected)
        if (p !== 'gemini' && budgetOf(p).is_connected !== connected) {
          await admin.from('api_budgets').update({ is_connected: connected, updated_at: new Date().toISOString() }).eq('provider', p);
        }
        providers[p] = {
          connected,
          model: MODELS[p],
          budget_usd: budgetOf(p).budget_usd ?? null,
          spent_usd: await spentUsd(admin, p),
          daily_limit: budgetOf(p).daily_request_limit ?? null,
          requests_today: await requestsToday(admin, p, dayStart),
        };
      }
      return reply({ providers, prompt: { version: prompt.version, is_frozen: prompt.is_frozen, template: prompt.template }, max_output_tokens: MAX_OUTPUT_TOKENS });
    }

    // Evaluate one output. Each fact-check judge runs as its own request (keeps every request short):
    //   { action: "evaluate", explanation_id, judge: "openai" }  → runs that judge, saves its verdicts, updates the scores
    //   { action: "evaluate", explanation_id }                   → only (re)combines what is saved: fast, no AI call
    if (body.action === 'evaluate') {
      const { data: exp } = await admin
        .from('explanations')
        .select('id, provider, language, output_text, run_type, extractions!inner(raw_text, edited_text, documents!inner(owner_id, is_test_document))')
        .eq('id', body.explanation_id)
        .maybeSingle();
      const exDoc = (exp?.extractions as Row | undefined)?.documents as Row | undefined;
      if (!exp || exp.run_type === 'farmer' || !(exDoc?.owner_id === user.id || exDoc?.is_test_document)) throw new UserError('Output not found.', 'not_found', 404);

      const ex = exp.extractions as Row;
      const source = (ex.edited_text ?? ex.raw_text ?? '').trim();
      const sentences = splitSentences(exp.output_text);
      const judges = PROVIDERS.filter(p => p !== exp.provider); // never the model that wrote it
      const { data: previous } = await admin.from('auto_scores').select('details').eq('explanation_id', exp.id).maybeSingle();
      const errors: Partial<Record<Provider, string>> = {};
      for (const j of (previous?.details?.judges ?? []) as Row[]) if (j.status === 'error') errors[j.provider as Provider] = j.error;

      // Run one judge (unless it already has saved verdicts for this output and force is not set)
      const j = body.judge as Provider | undefined;
      if (j) {
        if (!judges.includes(j)) throw new UserError('This model cannot judge its own output.', 'bad_request', 400);
        const { data: done } = await admin.from('judge_calls').select('id')
          .eq('explanation_id', exp.id).eq('judge_provider', j).in('judge_version', judgeVersionsFor(j)).limit(1);
        if (body.force || !done?.length) {
          try {
            if (!hasKey(j)) throw new UserError(`${j} is not connected.`, 'not_connected', 503);
            const b = budgetOf(j);
            if (j === 'gemini' && b.daily_request_limit && await requestsToday(admin, 'gemini', startOfPacificDay()) >= b.daily_request_limit) {
              throw new UserError(`Gemini's free daily limit (${b.daily_request_limit}) is used up. It resets at 4 pm Philippine time.`, 'daily_limit', 429);
            }
            if (j !== 'gemini' && b.budget_usd && await spentUsd(admin, j) >= Number(b.budget_usd) * STOP_AT) {
              throw new UserError(`95% of the $${b.budget_usd} credit budget is used.`, 'budget', 402);
            }
            if (!sentences.length) throw new UserError('The output has no sentences.', 'bad_request', 400);
            const { verdicts, result } = await judgeSentences(j, source, sentences);
            const { error } = await admin.from('judge_calls').insert({
              explanation_id: exp.id, judge_provider: j, model_name: result.model, judge_version: JUDGE_VERSION,
              verdicts, input_tokens: result.inputTokens, output_tokens: result.outputTokens,
              latency_ms: result.latencyMs ?? null, attempts: result.attempts ?? 1,
              cost_usd: costUsd(j, result.model, result.inputTokens, result.outputTokens),
            });
            if (error) throw error;
            delete errors[j];
          } catch (err) {
            console.error('judge', j, err);
            errors[j] = err instanceof UserError ? err.userMessage : 'The fact check failed. Try again.';
          }
        }
      }

      // Combine: automatic scores + the newest saved verdicts of each judge
      const { data: calls } = await admin.from('judge_calls').select('*')
        .eq('explanation_id', exp.id).in('judge_version', ['judge-v1', JUDGE_VERSION]).order('created_at', { ascending: false });
      const byJudge: Partial<Record<Provider, Record<number, Verdict>>> = {};
      const judgeInfo: Row[] = judges.map(p => {
        const call = (calls ?? []).find((c: Row) => c.judge_provider === p && judgeVersionsFor(p).includes(c.judge_version));
        if (call) {
          byJudge[p] = call.verdicts;
          const complete = Object.keys(call.verdicts ?? {}).length === sentences.length;
          return { provider: p, model: call.model_name, ...judgeSettings(p), judge_version: call.judge_version, status: complete ? 'ok' : 'partial', cost_usd: Number(call.cost_usd ?? 0), latency_ms: call.latency_ms };
        }
        return errors[p] ? { provider: p, model: MODELS[p], status: 'error', error: errors[p] } : { provider: p, model: MODELS[p], status: 'pending' };
      });
      const combined = combineVerdicts(sentences, byJudge);
      const allJudged = judges.every(p => byJudge[p]); // the rate needs both judges (flag rule: at least one says unsupported)
      const fidelity = keyFactRecall(source, exp.output_text);
      const read = readability(exp.output_text, exp.language);
      const row = {
        explanation_id: exp.id,
        fidelity: fidelity.score,
        readability: read.value,
        readability_method: read.method,
        unsupported_rate: allJudged ? combined.rate : null,
        sentence_count: sentences.length,
        flagged_sentences: allJudged ? combined.flagged : [],
        details: {
          fidelity: { method: 'numeric key-fact recall', ...fidelity },
          readability: read.measures,
          sentences: combined.rows,
          judges: judgeInfo,
          judges_used: Object.keys(byJudge).length,
          judge_version: JUDGE_VERSION,
          flag_rule: FLAG_RULE,
          judge_agreement_pct: allJudged ? combined.agreement : null,
        },
        method_version: `${SCORING_VERSION}+${JUDGE_VERSION}`,
        created_at: new Date().toISOString(),
      };
      const { data: saved, error: saveErr } = await admin.from('auto_scores').upsert(row, { onConflict: 'explanation_id' }).select().single();
      if (saveErr) throw saveErr;
      return reply({ score: saved, judges });
    }

    // 3. Check the request
    const { extraction_id, language, force } = body;
    const wanted: Provider[] = (Array.isArray(body.providers) ? body.providers : PROVIDERS).filter((p: string) => PROVIDERS.includes(p as Provider));
    if (!extraction_id || !LANGUAGE_NAMES[language] || !wanted.length) throw new UserError('Missing document, language or models.', 'bad_request', 400);

    // 4. The source text: the researcher's own documents or study test documents
    const { data: ex } = await admin
      .from('extractions')
      .select('id, raw_text, edited_text, documents!inner(owner_id, is_test_document)')
      .eq('id', extraction_id)
      .maybeSingle();
    const doc = ex?.documents as Row | undefined;
    if (!ex || !(doc?.owner_id === user.id || doc?.is_test_document)) throw new UserError('Document not found.', 'not_found', 404);
    const source = (ex.edited_text ?? ex.raw_text ?? '').trim();
    if (!source) throw new UserError('This document has no text.', 'bad_request', 400);
    if (source.length > MAX_SOURCE_CHARS) throw new UserError('This text is too long. Choose fewer pages.', 'too_long', 413);
    const sourceHash = await sha256(source);

    const prompt = await currentPrompt(admin);
    const runType = prompt.is_frozen ? 'study' : 'pilot'; // draft prompts are pilot runs, never study data
    const filled = fillPrompt(prompt.template, language, source);
    const dayStart = startOfPacificDay();

    // 5. Run the models at the same time; one failing does not stop the others
    const runOne = async (p: Provider) => {
      if (!hasKey(p)) return { provider: p, status: 'not_connected', error: `${p === 'openai' ? 'ChatGPT' : p === 'anthropic' ? 'Claude' : 'Gemini'} is not connected yet.` };

      // Same text, prompt, language and model already run? Reuse it (saves credit)
      if (!force) {
        const { data: cached } = await admin
          .from('explanations').select('*')
          .eq('extraction_id', ex.id).eq('provider', p).eq('language', language)
          .eq('prompt_id', prompt.id).eq('source_hash', sourceHash).eq('run_type', runType)
          .order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (cached) return { provider: p, status: 'cached', explanation: publicView(cached) };
      }

      // Limits: Gemini free-tier requests per day; paid credit budgets
      const b = budgetOf(p);
      if (p === 'gemini' && b.daily_request_limit && await requestsToday(admin, 'gemini', dayStart) >= b.daily_request_limit) {
        throw new UserError(`Gemini's free daily limit (${b.daily_request_limit}) is used up. It resets at midnight Pacific time (4 pm Philippine time).`, 'daily_limit', 429);
      }
      if (p !== 'gemini' && b.budget_usd && await spentUsd(admin, p) >= Number(b.budget_usd) * STOP_AT) {
        throw new UserError(`95% of the $${b.budget_usd} credit budget is used. Raise the budget to keep running.`, 'budget', 402);
      }

      const result = await callProvider(p, filled);
      const latency = result.latencyMs ?? 0;
      const answer = { ...parseAnswer(result.text), fallback_used: Boolean(result.fallbackUsed), attempts: result.attempts ?? 1 };

      const { data: row, error } = await admin.from('explanations').insert({
        extraction_id: ex.id,
        prompt_id: prompt.id,
        provider: p,
        model_name: result.model,
        language,
        output_text: answer.explanation,
        output_json: answer,
        run_type: runType,
        temperature: null, // provider default
        max_output_tokens: MAX_OUTPUT_TOKENS,
        input_tokens: result.inputTokens,
        output_tokens: result.outputTokens,
        latency_ms: latency,
        cost_usd: costUsd(p, result.model, result.inputTokens, result.outputTokens),
        created_by: user.id,
        source_hash: sourceHash,
      }).select().single();
      if (error) throw error;
      return { provider: p, status: 'ok', explanation: publicView(row) };
    };

    const settled = await Promise.allSettled(wanted.map(runOne));
    const results = settled.map((s, i) => {
      if (s.status === 'fulfilled') return s.value;
      const err = s.reason;
      if (!(err instanceof UserError)) console.error(wanted[i], err);
      return {
        provider: wanted[i],
        status: 'error',
        error: err instanceof UserError ? err.userMessage : 'Something went wrong with this model. Try again.',
        code: err instanceof UserError ? err.code : 'server_error',
      };
    });

    return reply({ run_type: runType, prompt_version: prompt.version, source_hash: sourceHash, results });
  } catch (err) {
    if (err instanceof UserError) return reply({ error: err.userMessage, code: err.code }, err.status);
    console.error(err);
    return reply({ error: 'Something went wrong. Please try again.', code: 'server_error' }, 500);
  }
});
