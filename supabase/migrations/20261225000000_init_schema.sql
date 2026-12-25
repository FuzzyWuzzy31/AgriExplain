-- =====================================================================
-- AgriExplain: initial database schema
-- How to run: Supabase Dashboard → SQL Editor → New query → paste all → Run.
-- Run it ONCE on a fresh project.
-- =====================================================================


-- ---------------------------------------------------------------------
-- 1. Profiles and roles
-- Every sign-up gets a profile automatically. Everyone starts as 'farmer'.
-- Researchers are promoted by hand (see supabase/snippets/make_researcher.sql).
-- ---------------------------------------------------------------------
create type public.user_role as enum ('farmer', 'researcher');

create table public.profiles (
  id                 uuid primary key references auth.users (id) on delete cascade,
  full_name          text,
  location           text,
  preferred_language text not null default 'en' check (preferred_language in ('en', 'fil')),
  text_size          text not null default 'normal' check (text_size in ('normal', 'large', 'xlarge')),
  role               public.user_role not null default 'farmer',
  created_at         timestamptz not null default now()
);

alter table public.profiles enable row level security;

-- True when the signed-in user is a researcher
create function public.is_researcher()
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role = 'researcher'
  );
$$;

create policy "Users read their own profile"
  on public.profiles for select to authenticated
  using (id = (select auth.uid()));

create policy "Users update their own profile"
  on public.profiles for update to authenticated
  using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- Users may only change these columns. They can never change their own role.
revoke update on public.profiles from anon, authenticated;
grant update (full_name, location, preferred_language, text_size) on public.profiles to authenticated;

-- Create a profile when someone signs up
create function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, location, preferred_language)
  values (
    new.id,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'location',
    case when new.raw_user_meta_data ->> 'preferred_language' = 'fil' then 'fil' else 'en' end
  );
  return new;
end;
$$;

create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_user();


-- ---------------------------------------------------------------------
-- 2. Documents (uploaded photos, images and PDFs)
-- Farmer documents are private to their owner.
-- Test documents (the study dataset) are shared among researchers.
-- ---------------------------------------------------------------------
create table public.documents (
  id               uuid primary key default gen_random_uuid(),
  owner_id         uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  title            text not null,
  file_type        text not null check (file_type in ('image', 'pdf')),
  source_kind      text check (source_kind in ('camera', 'image_upload', 'pdf_upload')),
  storage_path     text,
  page_count       int,
  is_test_document boolean not null default false,
  test_code        text unique,          -- e.g. 'D01', test documents only
  topic            text,                 -- e.g. 'Rice', test documents only
  created_at       timestamptz not null default now()
);
create index on public.documents (owner_id);

alter table public.documents enable row level security;

create function public.can_read_document(doc_id uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.documents d
    where d.id = doc_id
      and (d.owner_id = (select auth.uid()) or (d.is_test_document and public.is_researcher()))
  );
$$;

create policy "Read own documents, researchers read test documents"
  on public.documents for select to authenticated
  using (owner_id = (select auth.uid()) or (is_test_document and public.is_researcher()));

create policy "Create own documents; only researchers create test documents"
  on public.documents for insert to authenticated
  with check (owner_id = (select auth.uid()) and (not is_test_document or public.is_researcher()));

create policy "Update own documents"
  on public.documents for update to authenticated
  using (owner_id = (select auth.uid()))
  with check (owner_id = (select auth.uid()) and (not is_test_document or public.is_researcher()));

create policy "Delete own documents"
  on public.documents for delete to authenticated
  using (owner_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 3. Extractions (text read from a document by OCR or PDF text reading)
-- ---------------------------------------------------------------------
create table public.extractions (
  id          uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents (id) on delete cascade,
  method      text not null check (method in ('ocr', 'pdf_text')),
  ocr_engine  text,                      -- e.g. 'google-vision', 'tesseract'
  raw_text    text not null,             -- exactly what OCR returned
  edited_text text,                      -- after the user fixed mistakes
  confidence  numeric(5, 2),             -- 0–100
  created_at  timestamptz not null default now()
);
create index on public.extractions (document_id);

alter table public.extractions enable row level security;

create policy "Read extractions of readable documents"
  on public.extractions for select to authenticated
  using (public.can_read_document(document_id));

create policy "Add extractions to readable documents"
  on public.extractions for insert to authenticated
  with check (public.can_read_document(document_id));

create policy "Edit extractions of readable documents"
  on public.extractions for update to authenticated
  using (public.can_read_document(document_id))
  with check (public.can_read_document(document_id));


-- ---------------------------------------------------------------------
-- 4. Prompts (the standardized prompt, versioned and frozen for the study)
-- ---------------------------------------------------------------------
create table public.prompts (
  id         uuid primary key default gen_random_uuid(),
  version    text not null unique,       -- e.g. 'v1.0'
  template   text not null,              -- uses {LANGUAGE} and {TEXT}
  is_frozen  boolean not null default false,
  notes      text,
  created_at timestamptz not null default now()
);

alter table public.prompts enable row level security;

create policy "Researchers read prompts"
  on public.prompts for select to authenticated
  using (public.is_researcher());

create policy "Researchers add prompts"
  on public.prompts for insert to authenticated
  with check (public.is_researcher());

create policy "Researchers edit prompts that are not frozen"
  on public.prompts for update to authenticated
  using (public.is_researcher() and not is_frozen)
  with check (public.is_researcher());


-- ---------------------------------------------------------------------
-- 5. Explanations (one row per model output)
-- Written ONLY by Edge Functions (service role), so clients cannot fake outputs.
-- run_type: 'farmer' = Farmer Dashboard, 'pilot' = testing, 'study' = final comparison
-- ---------------------------------------------------------------------
create table public.explanations (
  id                uuid primary key default gen_random_uuid(),
  extraction_id     uuid not null references public.extractions (id) on delete cascade,
  prompt_id         uuid references public.prompts (id),
  provider          text not null check (provider in ('gemini', 'openai', 'anthropic')),
  model_name        text not null,       -- exact model version returned by the API
  language          text not null check (language in ('en', 'fil')),
  output_text       text not null,
  run_type          text not null default 'farmer' check (run_type in ('farmer', 'pilot', 'study')),
  temperature       numeric(3, 2),
  max_output_tokens int,
  input_tokens      int,
  output_tokens     int,
  latency_ms        int,
  cost_usd          numeric(10, 6) not null default 0,
  created_by        uuid references public.profiles (id) on delete set null,
  created_at        timestamptz not null default now()
);
create index on public.explanations (extraction_id);
create index on public.explanations (provider, created_at);

alter table public.explanations enable row level security;

create policy "Farmers read their own explanations; researchers read pilot and study runs"
  on public.explanations for select to authenticated
  using (
    (run_type = 'farmer' and exists (
      select 1 from public.extractions e
      join public.documents d on d.id = e.document_id
      where e.id = extraction_id and d.owner_id = (select auth.uid())
    ))
    or (run_type in ('pilot', 'study') and public.is_researcher())
  );


-- ---------------------------------------------------------------------
-- 6. Automatic scores (written by the evaluate Edge Function)
-- ---------------------------------------------------------------------
create table public.auto_scores (
  id                 uuid primary key default gen_random_uuid(),
  explanation_id     uuid not null unique references public.explanations (id) on delete cascade,
  fidelity           numeric(5, 2),     -- 0–100, higher is better
  readability        numeric(6, 2),     -- depends on readability_method
  readability_method text,              -- e.g. 'flesch-reading-ease'
  unsupported_rate   numeric(5, 2),     -- 0–100 (% of sentences), lower is better
  sentence_count     int,
  flagged_sentences  jsonb not null default '[]',
  details            jsonb not null default '{}',
  method_version     text,              -- so you know which scoring version made it
  created_at         timestamptz not null default now()
);

alter table public.auto_scores enable row level security;

create policy "Researchers read automatic scores"
  on public.auto_scores for select to authenticated
  using (public.is_researcher());


-- ---------------------------------------------------------------------
-- 7. Checklist reviews (researcher verification against the source)
-- answers example: {"f1":"yes","f2":"partly","u1":"no"}
-- ---------------------------------------------------------------------
create table public.checklist_reviews (
  id                uuid primary key default gen_random_uuid(),
  explanation_id    uuid not null references public.explanations (id) on delete cascade,
  reviewer_id       uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  checklist_version text not null default 'v1',
  answers           jsonb not null,
  notes             text,
  created_at        timestamptz not null default now(),
  unique (explanation_id, reviewer_id)
);
create index on public.checklist_reviews (explanation_id);

alter table public.checklist_reviews enable row level security;

create policy "Researchers read all reviews"
  on public.checklist_reviews for select to authenticated
  using (public.is_researcher());

create policy "Researchers submit their own reviews"
  on public.checklist_reviews for insert to authenticated
  with check (public.is_researcher() and reviewer_id = (select auth.uid()));

create policy "Researchers edit their own reviews"
  on public.checklist_reviews for update to authenticated
  using (reviewer_id = (select auth.uid()))
  with check (public.is_researcher() and reviewer_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 8. Farmer survey responses
-- answers example: {"q1":4,"q2":5,"q3":4}
-- ---------------------------------------------------------------------
create table public.survey_responses (
  id             uuid primary key default gen_random_uuid(),
  user_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  explanation_id uuid references public.explanations (id) on delete set null,
  survey_version text not null default 'v1',
  answers        jsonb not null,
  comment        text,
  created_at     timestamptz not null default now(),
  unique (user_id, explanation_id)
);
create index on public.survey_responses (explanation_id);

alter table public.survey_responses enable row level security;

create policy "Users read their own answers; researchers read all"
  on public.survey_responses for select to authenticated
  using (user_id = (select auth.uid()) or public.is_researcher());

create policy "Users submit their own answers"
  on public.survey_responses for insert to authenticated
  with check (user_id = (select auth.uid()));


-- ---------------------------------------------------------------------
-- 9. API budgets and usage (for the credit meters)
-- ---------------------------------------------------------------------
create table public.api_budgets (
  provider            text primary key check (provider in ('gemini', 'openai', 'anthropic')),
  is_connected        boolean not null default false,
  budget_usd          numeric(10, 2),   -- prepaid credit; null for free tier
  daily_request_limit int,              -- free-tier limit; null for paid
  updated_at          timestamptz not null default now()
);

alter table public.api_budgets enable row level security;

create policy "Researchers read budgets"
  on public.api_budgets for select to authenticated
  using (public.is_researcher());

create policy "Researchers update budgets"
  on public.api_budgets for update to authenticated
  using (public.is_researcher())
  with check (public.is_researcher());

-- Gemini first (free tier). OpenAI and Anthropic are added later when billing is set up.
insert into public.api_budgets (provider, is_connected, budget_usd, daily_request_limit) values
  ('gemini',    true,  null, null),
  ('openai',    false, 10,   null),
  ('anthropic', false, 10,   null);

-- Usage totals per provider, counting ALL runs (farmer + researcher). Researchers only.
create function public.api_usage_summary()
returns table (
  provider       text,
  requests       bigint,
  requests_today bigint,
  input_tokens   bigint,
  output_tokens  bigint,
  cost_usd       numeric
)
language sql stable security definer set search_path = ''
as $$
  select e.provider,
         count(*),
         count(*) filter (where e.created_at >= date_trunc('day', now())),
         coalesce(sum(e.input_tokens), 0),
         coalesce(sum(e.output_tokens), 0),
         coalesce(sum(e.cost_usd), 0)
  from public.explanations e
  where public.is_researcher()
  group by e.provider;
$$;


-- ---------------------------------------------------------------------
-- 10. File storage: private 'documents' bucket
-- Farmers:     documents/<their user id>/<file>
-- Researchers: documents/test/<file>  (shared among researchers)
-- ---------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760,
        array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
on conflict (id) do nothing;

create policy "Upload to own folder; researchers upload test files"
  on storage.objects for insert to authenticated
  with check (
    bucket_id = 'documents' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'test' and public.is_researcher())
    )
  );

create policy "Read own files; researchers read test files"
  on storage.objects for select to authenticated
  using (
    bucket_id = 'documents' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'test' and public.is_researcher())
    )
  );

create policy "Delete own files; researchers delete test files"
  on storage.objects for delete to authenticated
  using (
    bucket_id = 'documents' and (
      (storage.foldername(name))[1] = (select auth.uid())::text
      or ((storage.foldername(name))[1] = 'test' and public.is_researcher())
    )
  );


-- ---------------------------------------------------------------------
-- 11. Draft prompt (NOT frozen: finalize it after the pilot, Phase 2.2)
-- ---------------------------------------------------------------------
insert into public.prompts (version, template, notes) values (
  'v0.1-draft',
  'You are helping Filipino farmers understand agricultural documents.
Rewrite the SOURCE TEXT below in simple {LANGUAGE} that a farmer with basic schooling can understand.

Rules:
- Keep every fact, number, unit, timing and step from the source.
- Do not add any information, advice or claims that are not in the source.
- Use short sentences. Explain or replace technical terms.
- Keep steps in the same order, as a numbered list when there are steps.

SOURCE TEXT:
{TEXT}',
  'Draft for piloting with Gemini. Freeze a final version before the study runs.'
);
