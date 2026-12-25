-- =====================================================================
-- AgriExplain: credit budgets for the paid models
-- How to run: Supabase Dashboard → SQL Editor → New query → paste → Run. Run it once.
-- ChatGPT (gpt-6.1-terra) and Claude (claude-sonnet-5-6) have $5 of prepaid credit each.
-- The research-run function stops a provider at 95% of its budget ($4.75).
-- =====================================================================
update public.api_budgets set budget_usd = 5, updated_at = now() where provider in ('openai', 'anthropic');
