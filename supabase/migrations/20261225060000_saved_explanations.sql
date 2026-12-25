-- =====================================================================
-- AgriExplain: Phase 7 (farmer Save button + Saved screen)
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- =====================================================================
-- A farmer with an account can save an explanation (one language version) to read it again later.
-- Guests (anonymous sign-ins) cannot save: their data is not kept.

create table public.saved_explanations (
  user_id        uuid not null default auth.uid() references public.profiles (id) on delete cascade,
  explanation_id uuid not null references public.explanations (id) on delete cascade,
  created_at     timestamptz not null default now(),
  primary key (user_id, explanation_id)
);
create index on public.saved_explanations (user_id, created_at desc);

alter table public.saved_explanations enable row level security;

create policy "Users read their own saved explanations"
  on public.saved_explanations for select to authenticated
  using (user_id = (select auth.uid()));

create policy "Account holders save their own farmer explanations"
  on public.saved_explanations for insert to authenticated
  with check (
    user_id = (select auth.uid())
    and coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false) = false
    and exists (
      select 1 from public.explanations x
      join public.extractions e on e.id = x.extraction_id
      join public.documents d on d.id = e.document_id
      where x.id = explanation_id and x.run_type = 'farmer' and d.owner_id = (select auth.uid())
    )
  );

create policy "Users remove their own saved explanations"
  on public.saved_explanations for delete to authenticated
  using (user_id = (select auth.uid()));

grant select, insert, delete on public.saved_explanations to authenticated;
