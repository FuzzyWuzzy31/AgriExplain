-- =====================================================================
-- AgriExplain: researcher accounts from a list of emails
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- =====================================================================
-- Keep the researchers' emails in public.researcher_emails:
--   • adding an email makes that account a researcher (now, or when it signs up later)
--   • removing an email makes that account a farmer again
-- The list can only be changed here in the SQL Editor: the app cannot read or change it.
--
-- SAFETY: an account gets the researcher role only once its email is confirmed.
-- While "Confirm email" is OFF in Supabase Auth, every sign-up counts as confirmed, so someone
-- could sign up with a listed email before the real person does. Until Confirm email is back on
-- (pre-deployment checklist), add an email only AFTER that researcher has created their account,
-- and check in Authentication → Users that it is really theirs.

create table public.researcher_emails (
  email      text primary key check (email like '%_@_%'),   -- saved in lowercase automatically
  note       text,                                  -- e.g. the person's name
  added_at   timestamptz not null default now()
);
alter table public.researcher_emails enable row level security;
-- No policies on purpose: nobody can read or change the list through the app.
revoke all on public.researcher_emails from anon, authenticated;

-- Emails are saved in lowercase without spaces, however they are typed
create function public.normalize_researcher_email()
returns trigger
language plpgsql set search_path = ''
as $$
begin
  new.email := lower(trim(new.email));
  return new;
end;
$$;
create trigger normalize_email before insert or update on public.researcher_emails
  for each row execute function public.normalize_researcher_email();

-- Researcher if the email is listed and confirmed
create function public.role_for_email(p_email text, p_confirmed timestamptz)
returns public.user_role
language sql stable security definer set search_path = ''
as $$
  select case
    when p_confirmed is not null
     and exists (select 1 from public.researcher_emails r where r.email = lower(trim(p_email)))
    then 'researcher'::public.user_role
    else 'farmer'::public.user_role
  end;
$$;
revoke execute on function public.role_for_email(text, timestamptz) from public, anon, authenticated;

-- 1. New sign-ups: set the role when the profile is created
create or replace function public.handle_new_user()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, full_name, location, preferred_language, role)
  values (
    new.id,
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'location',
    case when new.raw_user_meta_data ->> 'preferred_language' = 'fil' then 'fil' else 'en' end,
    public.role_for_email(new.email, new.email_confirmed_at)
  );
  return new;
end;
$$;

-- 2. When someone confirms their email (or a guest adds an email): check the list again
create function public.sync_role_on_auth_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  update public.profiles
     set role = public.role_for_email(new.email, new.email_confirmed_at)
   where id = new.id;
  return new;
end;
$$;

create trigger on_auth_user_email_changed
  after update of email, email_confirmed_at on auth.users
  for each row execute function public.sync_role_on_auth_change();

-- 3. Adding or removing an email updates that account right away
create function public.sync_role_on_list_change()
returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  affected text := lower(trim(coalesce(new.email, old.email)));
begin
  update public.profiles p
     set role = public.role_for_email(u.email, u.email_confirmed_at)
    from auth.users u
   where u.id = p.id and lower(u.email) = affected;
  if tg_op = 'UPDATE' and old.email is distinct from new.email then
    update public.profiles p
       set role = public.role_for_email(u.email, u.email_confirmed_at)
      from auth.users u
     where u.id = p.id and lower(u.email) = lower(old.email);
  end if;
  return null;
end;
$$;

create trigger on_researcher_emails_change
  after insert or update or delete on public.researcher_emails
  for each row execute function public.sync_role_on_list_change();

-- 4. Keep the researchers you already promoted by hand: put their emails on the list
insert into public.researcher_emails (email, note)
select lower(u.email), 'already a researcher before the list'
  from public.profiles p join auth.users u on u.id = p.id
 where p.role = 'researcher' and u.email is not null
on conflict (email) do nothing;

-- ---------------------------------------------------------------------
-- How to use (run these in the SQL Editor whenever you need them):
--
--   Add researchers:
--     insert into public.researcher_emails (email, note) values
--       ('name1@example.com', 'Name 1'),
--       ('name2@example.com', 'Name 2');
--
--   Remove a researcher (the account becomes a farmer again):
--     delete from public.researcher_emails where email = 'name1@example.com';
--
--   See who is a researcher:
--     select r.email, r.note, p.role, u.email_confirmed_at is not null as confirmed
--       from public.researcher_emails r
--       left join auth.users u on lower(u.email) = r.email
--       left join public.profiles p on p.id = u.id;
-- ---------------------------------------------------------------------
