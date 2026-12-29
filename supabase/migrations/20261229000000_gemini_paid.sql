-- Gemini moved from the free tier to paid billing with $5 of credit (2026-12-29).
-- Removes the 20 requests/day free-tier cap and tracks Gemini spending against a $5 budget,
-- like ChatGPT and Claude (runs stop at 95% of the budget). Safe to run more than once.

update public.api_budgets
set budget_usd = 5,
    daily_request_limit = null,
    updated_at = now()
where provider = 'gemini';

-- Check: should show gemini | 5.00 | (null)
select provider, budget_usd, daily_request_limit from public.api_budgets order by provider;
