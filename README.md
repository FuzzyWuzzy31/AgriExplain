# AgriExplain

A comparative evaluation of large language models (ChatGPT, Gemini and Claude) for simplifying technical agricultural information into plain English and Filipino.

- **Farmer Dashboard** (`index.html`): photograph or upload a document or PDF, check the text read on the device (Tesseract.js / PDF.js), and get a simple explanation from Gemini. Guests can use it without an account.
- **Researcher Dashboard** (`researcher.html`): runs all three models on the same text, scores each output (key-fact recall, readability, fact check by the other two models), checklist reviews, study results and CSV exports.

## Stack
Vanilla JavaScript + Vite (multi-page), Supabase (Auth, Postgres with Row Level Security, Storage, Edge Functions on Deno).

## Run locally
```bash
npm install
cp .env.example .env   # fill in the Supabase URL and publishable key
npm run dev
```
API keys for Gemini, OpenAI and Anthropic are **not** in this repository: they are Supabase Edge Function secrets.

## Database
Run the files in `supabase/migrations/` in order in the Supabase SQL Editor.

## Deploy the Edge Functions
```bash
npx supabase functions deploy simplify research-run --use-api --no-verify-jwt
```

See `PLAN.md` for the project plan and the before-deployment checklist.
