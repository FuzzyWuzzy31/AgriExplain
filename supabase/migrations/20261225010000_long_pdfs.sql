-- =====================================================================
-- AgriExplain: support long PDFs (manuals of 100–200+ pages)
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- =====================================================================

-- 1. Allow files up to 50 MB (the most the Supabase free plan allows per file)
update storage.buckets
set file_size_limit = 52428800
where id = 'documents';

-- 2. Remember which part of a long PDF was explained
alter table public.extractions
  add column page_from     int,     -- first page that was read (1-based)
  add column page_to       int,     -- last page that was read
  add column section_title text;    -- chapter or section name, if chosen from the table of contents

comment on column public.extractions.page_from is 'First page read; null when the whole document was read';
