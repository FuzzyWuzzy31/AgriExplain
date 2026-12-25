-- =====================================================================
-- AgriExplain: freeze the study prompt (v1.0)
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
--
-- The piloted draft (v0.2-draft) becomes the final study prompt v1.0, unchanged.
-- From now on every researcher run is saved as a "study" run; earlier runs stay "pilot".
-- =====================================================================

-- 1. Freeze the piloted prompt (same text, new version name)
update public.prompts
set version   = 'v1.0',
    is_frozen = true,
    notes     = 'Final study prompt. Piloted as v0.2-draft with Gemini, ChatGPT and Claude, then frozen on 2026-12-25. Do not change.'
where version = 'v0.2-draft' and not is_frozen;

-- 2. Lock it: a frozen prompt's text and version can never be changed or deleted, not even from the SQL Editor.
create or replace function public.protect_frozen_prompts()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'DELETE' then
    if old.is_frozen then raise exception 'Prompt % is frozen and cannot be deleted.', old.version; end if;
    return old;
  end if;
  if old.is_frozen and (new.template is distinct from old.template or new.version is distinct from old.version or not new.is_frozen) then
    raise exception 'Prompt % is frozen and cannot be changed. Add a new prompt version instead.', old.version;
  end if;
  return new;
end;
$$;

create trigger protect_frozen_prompts
  before update or delete on public.prompts
  for each row execute function public.protect_frozen_prompts();

-- 3. Check: this should show v1.0 with is_frozen = true
select version, is_frozen, created_at from public.prompts order by created_at;
