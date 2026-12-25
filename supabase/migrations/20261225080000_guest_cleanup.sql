-- =====================================================================
-- AgriExplain: before deployment, part 1: automatic clean-up of old guest accounts
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- =====================================================================
-- Guests (anonymous sign-ins) are deleted after 30 days without new documents, together with
-- their documents, text and explanations (guests never store files, so Storage is not affected).
-- Farmer survey answers are STUDY DATA, so they are kept: the link to the guest is removed
-- (anonymous) and the language and model of the explanation are copied onto the answer first.

-- 1. Survey answers survive when their user or explanation is deleted
alter table public.survey_responses
  alter column user_id drop not null,
  drop constraint survey_responses_user_id_fkey,
  add constraint survey_responses_user_id_fkey
    foreign key (user_id) references public.profiles (id) on delete set null,
  add column if not exists language   text,   -- 'en' / 'fil' of the explanation that was rated
  add column if not exists model_name text,   -- exact model that wrote it
  add column if not exists was_guest  boolean; -- answered in guest mode

comment on column public.survey_responses.user_id is
  'Null once the account is deleted (guest clean-up): the answer stays, anonymous.';

-- Copy the explanation's language and model onto each new answer
create function public.fill_survey_details()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  select x.language, x.model_name into new.language, new.model_name
    from public.explanations x where x.id = new.explanation_id;
  new.was_guest := coalesce(((select auth.jwt()) ->> 'is_anonymous')::boolean, false);
  return new;
end;
$$;

create trigger fill_survey_details
  before insert on public.survey_responses
  for each row execute function public.fill_survey_details();

-- Fill the answers already given
update public.survey_responses s
   set language = x.language, model_name = x.model_name
  from public.explanations x
 where x.id = s.explanation_id and s.language is null;
update public.survey_responses s
   set was_guest = coalesce(u.is_anonymous, false)
  from auth.users u
 where u.id = s.user_id and s.was_guest is null;

-- 2. The clean-up itself (can also be run by hand: select public.delete_old_guests();)
create function public.delete_old_guests(days int default 30)
returns int
language plpgsql security definer set search_path = ''
as $$
declare
  removed int;
begin
  delete from auth.users u
   where u.is_anonymous is true
     and u.created_at < now() - make_interval(days => days)
     and not exists (
       select 1 from public.documents d
        where d.owner_id = u.id and d.created_at > now() - make_interval(days => days)
     );
  get diagnostics removed = row_count;
  return removed;
end;
$$;
revoke execute on function public.delete_old_guests(int) from public, anon, authenticated;

-- 3. Run it every day at 3:15 am Philippine time (19:15 UTC)
create extension if not exists pg_cron with schema pg_catalog;
grant usage on schema cron to postgres;
select cron.schedule('delete-old-guests', '15 19 * * *', $$ select public.delete_old_guests(30); $$);

-- Check it later:
--   select * from cron.job;                                                   -- the schedule
--   select * from cron.job_run_details order by start_time desc limit 10;     -- past runs
-- Stop it:
--   select cron.unschedule('delete-old-guests');
