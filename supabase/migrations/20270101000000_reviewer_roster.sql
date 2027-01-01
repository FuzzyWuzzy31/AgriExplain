-- =====================================================================
-- AgriExplain: reviewer names and review languages
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Safe to run more than once.
--
-- Adds a review language to the researcher list, and a function that gives signed-in researchers
-- each researcher's name and review language (never their email). The app uses it to:
--   • put reviewer_name and reviewer_language columns in the checklists CSV
--   • warn a reviewer who opens a checklist in a language that is not theirs
-- =====================================================================

-- 1. Which language each researcher reviews: 'en', 'fil', or null (not a reviewer, e.g. the leader)
alter table public.researcher_emails
  add column if not exists review_language text check (review_language in ('en', 'fil'));

-- 2. The team list for the app: name, review language, and whether the row is the person asking
create or replace function public.research_team()
returns table (reviewer_id uuid, name text, review_language text, is_me boolean)
language sql stable security definer set search_path = ''
as $$
  select p.id,
         coalesce(nullif(trim(r.note), ''), nullif(trim(p.full_name), ''), 'Researcher'),
         r.review_language,
         p.id = (select auth.uid())
    from public.researcher_emails r
    join auth.users u on lower(u.email) = r.email
    join public.profiles p on p.id = u.id
   where p.role = 'researcher'
     and public.is_researcher();   -- farmers and guests get an empty list
$$;
revoke execute on function public.research_team() from public, anon;
grant execute on function public.research_team() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Assign names and languages (change the emails, then run these lines).
--    The name is what appears in the checklists CSV.
--
--   update public.researcher_emails set note = 'Researcher A', review_language = 'en'  where email = 'a@example.com';
--   update public.researcher_emails set note = 'Researcher B', review_language = 'en'  where email = 'b@example.com';
--   update public.researcher_emails set note = 'Researcher C', review_language = 'fil' where email = 'c@example.com';
--   update public.researcher_emails set note = 'Researcher D', review_language = 'fil' where email = 'd@example.com';
--   update public.researcher_emails set note = 'Leader', review_language = null where email = 'leader@example.com';
--
--   Check:
--   select r.email, r.note, r.review_language, p.role
--     from public.researcher_emails r
--     left join auth.users u on lower(u.email) = r.email
--     left join public.profiles p on p.id = u.id;
-- ---------------------------------------------------------------------
