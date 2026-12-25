-- Give an account access to the Researcher Dashboard.
-- 1. Sign up in the app first with the researcher's email.
-- 2. Change the email below, then run this in Supabase: SQL Editor → New query → Run.

update public.profiles
set role = 'researcher'
where id = (select id from auth.users where email = 'researcher@example.com');

-- Check who the researchers are:
-- select p.full_name, u.email, p.role from public.profiles p join auth.users u on u.id = p.id where p.role = 'researcher';
