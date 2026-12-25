-- =====================================================================
-- AgriExplain: Phase 5 (Gemini explanations)
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- =====================================================================

-- 1. Extra details on each model output
alter table public.explanations
  add column source_hash text,     -- SHA-256 of the exact source text sent to the model
  add column output_json jsonb;    -- full structured answer: { title, explanation, key_terms[] }

comment on column public.explanations.source_hash is
  'SHA-256 of the source text. Same hash = the models received exactly the same text (fair comparison), and lets the app reuse an answer instead of calling the API again.';

create index on public.explanations (extraction_id, provider, language, source_hash);
create index on public.explanations (created_by, created_at);

-- 2. Prompt v0.2 (draft): same rules as v0.1, plus a fixed JSON answer format
--    so every model returns a title, the explanation, and key terms the same way.
insert into public.prompts (version, template, notes) values (
  'v0.2-draft',
  'You are helping Filipino farmers understand agricultural documents.
Rewrite the SOURCE TEXT below in simple {LANGUAGE} that a farmer with basic schooling can understand.

Rules:
- Keep every fact, number, unit, timing and step from the source. Do not change any number.
- Do not add any information, advice, warnings or claims that are not in the source.
- Use short sentences and everyday words. If you must keep a technical term, explain it briefly.
- Keep the steps in the same order. Use a numbered list when there are steps.
- Use **bold** only for the most important words, numbers and timings.
- If the language is Filipino, write natural everyday Tagalog. You may keep common English farm words that farmers use (for example "urea", "hectare").

Answer with JSON only, in this format:
{"title": "short title, at most 10 words", "explanation": "the simplified text, using Markdown for lists and bold", "key_terms": [{"term": "technical word from the source", "meaning": "its simple meaning"}]}
Give at most 5 key_terms, only for technical words that appear in the source. Write the title, explanation and meanings in {LANGUAGE}.

SOURCE TEXT:
{TEXT}',
  'Draft. Adds a JSON answer format to v0.1. Pilot with Gemini, then freeze a final version before the study runs.'
);

-- 3. Gemini free-tier safety net: stop calling Gemini after this many requests per day (all users together).
--    Check your real limit in Google AI Studio and change this number to match.
update public.api_budgets set daily_request_limit = 20 where provider = 'gemini';
