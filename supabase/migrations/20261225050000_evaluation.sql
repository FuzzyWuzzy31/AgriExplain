-- =====================================================================
-- AgriExplain: Phase 6 (evaluation)
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
--
-- judge_calls: one row per fact-check call (a model checking another model's output).
-- Their cost counts toward the $5 budgets, and Gemini judge calls count toward the free daily limit.
-- =====================================================================

create table public.judge_calls (
  id              uuid primary key default gen_random_uuid(),
  explanation_id  uuid not null references public.explanations (id) on delete cascade,
  judge_provider  text not null check (judge_provider in ('gemini', 'openai', 'anthropic')),
  model_name      text not null,
  judge_version   text not null,           -- e.g. 'judge-v1' (the fact-check prompt version)
  verdicts        jsonb not null,          -- { "1": { "label": "supported", "reason": "..." }, ... }
  input_tokens    int,
  output_tokens   int,
  latency_ms      int,
  attempts        int,
  cost_usd        numeric(10, 6) not null default 0,
  created_at      timestamptz not null default now()
);
create index on public.judge_calls (explanation_id);
create index on public.judge_calls (judge_provider, created_at);

alter table public.judge_calls enable row level security;
create policy "Researchers read judge calls"
  on public.judge_calls for select to authenticated
  using (public.is_researcher());
-- Written only by the research-run Edge Function (service role).

-- Researchers may edit their checklist answers; the checklist now uses Yes / No / Not applicable.
comment on column public.checklist_reviews.answers is
  'Checklist v1 answers, e.g. {"f1":"yes","f2":"no","r4":"na"}. Values: yes | no | na.';
