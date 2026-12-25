-- =====================================================================
-- AgriExplain: before deployment, part 2: security review fixes
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once,
-- AFTER 20261225080000_guest_cleanup.sql. Safe to run again if it stopped halfway.
-- =====================================================================

-- 1. Farmer survey: only for your own explanation, and only real answers (1–5 for q1–q3)
drop policy if exists "Users submit their own answers" on public.survey_responses;
drop policy if exists "Users rate their own farmer explanations" on public.survey_responses;
create policy "Users rate their own farmer explanations"
  on public.survey_responses for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and exists (
      select 1 from public.explanations x
      join public.extractions e on e.id = x.extraction_id
      join public.documents d on d.id = e.document_id
      where x.id = explanation_id and x.run_type = 'farmer' and d.owner_id = (select auth.uid())
    )
  );

alter table public.survey_responses
  drop constraint if exists survey_answers_valid,
  drop constraint if exists survey_comment_length,
  add constraint survey_answers_valid check (
    survey_version <> 'v1' or (
      jsonb_typeof(answers) = 'object'
      and answers ?& array['q1', 'q2', 'q3']
      and answers - array['q1', 'q2', 'q3'] = '{}'::jsonb -- no other keys
      and (answers ->> 'q1') ~ '^[1-5]$'
      and (answers ->> 'q2') ~ '^[1-5]$'
      and (answers ->> 'q3') ~ '^[1-5]$'
    )
  ) not valid, -- checks new answers; run the line below to also check the old ones
  add constraint survey_comment_length check (char_length(comment) <= 2000) not valid;
-- alter table public.survey_responses validate constraint survey_answers_valid;

-- 2. Credit budgets: change them only here in the SQL Editor (the app never needs to)
drop policy if exists "Researchers update budgets" on public.api_budgets;

-- 3. Text sent for explanation: no more than the AI step accepts (60,000 characters)
alter table public.extractions
  drop constraint if exists extraction_text_length,
  add constraint extraction_text_length check (
    char_length(raw_text) <= 200000 and char_length(coalesce(edited_text, '')) <= 200000
  ) not valid;

-- ---------------------------------------------------------------------
-- Check (run any time): every table should show rls_on = true
--   select tablename, rowsecurity as rls_on from pg_tables where schemaname = 'public' order by 1;
-- Then open Supabase → Advisors → Security Advisor and fix anything marked ERROR.
-- ---------------------------------------------------------------------
