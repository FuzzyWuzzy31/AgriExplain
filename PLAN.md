# AgriExplain — Project Blueprint

**AgriExplain: A Comparative Evaluation of Large Language Models for Simplifying Technical Agricultural Information**

A step-by-step checklist for building the app and running the study, based on the proposal's scope and limitations.
Tick a box by changing `- [ ]` to `- [x]`.

**Legend:** 🔴 do first · 🟡 do next · 🟢 later or nice to have

---

## Scope at a glance

| | Farmer Dashboard | Researcher Dashboard |
|---|---|---|
| Who | Any farmer: **no sign-in needed** (guest), optional free account for history and saves | Authorized researchers only |
| Input | Photo, image or PDF → OCR | Same, plus a fixed set of test documents |
| AI model | **Gemini only** | **ChatGPT, Gemini and Claude** |
| Output | One simplified explanation, English or Filipino | All three outputs side by side, same text and same prompt |
| Evaluation | Short user survey (comprehension, usefulness) | Automatic scores + assessment checklist + researcher verification against the source |

**Three criteria:** source fidelity and information preservation · readability and understandability · unsupported information rate

**Out of scope (from the limitations):** handwriting, complex diagrams, an agricultural knowledge base, checking advice against field conditions, diagnosing diseases, identifying pests, professional farming advice.

---

## Next up (do these first)

1. Phase 0: set up the tools and accounts.
2. Phase 1: split the UI into the Farmer and Researcher Dashboards.
3. Phase 2: finalize the evaluation instruments (scores, checklist, survey) before building the back end.
4. Phase 3: connect Supabase, including roles for farmers and researchers.

---

## Phase 0 — Setup 🔴

- [ ] Turn the project folder into a git repository (`git init`) and make a first commit
- [ ] Create a private GitHub repository and push to it
- [x] Add a `.gitignore` that keeps `.env` and secret keys out of git
- [x] Set up Vite (`npm install`, then `npm run dev`)
- [x] Install the Supabase VS Code extension
- [ ] Create a Supabase project and note its Project URL and anon key
- [ ] Gemini API key from Google AI Studio (free tier); write down its rate limits
- [ ] Prepaid credits: OpenAI (ChatGPT) and Anthropic (Claude); set a spending limit on each
- [ ] Choose an OCR service (Google Cloud Vision, or Tesseract as a free option)
- [ ] Read the terms of each API on how they use submitted data (especially Gemini's free tier), and note it in the methodology/ethics section

**Done when:** the code is on GitHub, and all accounts and keys are ready but kept out of the code.

---

## Phase 1 — Front-end UI 🔴

### 1.1 Already built (UI preview)
- [x] Home, Scan, Check the text, Explanation, Compare, History, Profile screens
- [x] Bottom tab navigation, forest green theme, EN/FIL switching

### 1.2 Restructure to match the scope
- [x] Welcome and sign-in screens
- [x] **Farmer Dashboard:**
  - [x] Remove the model choice and the model tabs (Gemini only, and the model's name doesn't need to show)
  - [x] Explanation screen: one explanation, EN/FIL, listen, save, show original, words to know
  - [x] Remove the Compare tab from the farmer's bottom bar
  - [x] Short feedback survey after an explanation ("Was this easy to understand?", etc.)
  - [x] Disclaimer: "AgriExplain simplifies your document. It is not professional farming advice."
- [x] **Researcher Dashboard** (opens only for the researcher role):
  - [x] Overview: documents tested, runs done, API credits used vs remaining
  - [x] Test documents list (the study dataset), with upload and OCR text
  - [x] Run comparison: one source text → ChatGPT, Gemini and Claude with the standardized prompt
  - [x] Side-by-side view of the source and the three outputs
  - [x] Automatic scores for each output
  - [x] Assessment checklist and researcher verification form (mark each output against the source)
  - [x] Results summary: averages per model, per criterion, export to CSV
  - [x] Survey results summary
- [x] Loading screen while OCR and the AI are working
- [ ] Error screens (blurry photo, no text found, network failure, API limit reached)
- [ ] Empty states (no history yet)
- [x] Researcher Dashboard layout that also works well on a laptop

**Done when:** both dashboards have every screen, including loading, error and empty screens.

---

## Phase 2 — Research design and instruments 🔴

Write each decision in the methodology chapter.

### 2.1 Materials
- [ ] Collect agricultural documents (for example from DA, PhilRice, ATI and BPI bulletins and leaflets)
- [ ] Decide the number (keep it within your API credits) and the topics
- [ ] Include a mix: PDFs with text, scanned PDFs, uploaded images, phone photos
- [ ] Record each document's source, topic, type and word count in a spreadsheet

### 2.2 Standardized prompt and settings
- [ ] One prompt template for all three models (one English version, one Filipino version)
- [ ] Fix the settings: temperature, maximum length, exact model versions
- [ ] Decide how many runs per document per model (watch the credits and the free-tier limits)
- [ ] Pilot on 3–5 documents, adjust, then **freeze** the prompt
- [ ] Decide whether the farmer side uses the same prompt as the researcher side (recommended)

### 2.3 Automatic scores (calculated by the system)
- [x] **Source fidelity and information preservation:** chosen 2026-12-25 → numeric key-fact recall (numbers, doses, ranges, timings, grades; number words in English/Filipino count) — `supabase/functions/_shared/scoring.ts`
  - Options: meaning similarity (BERTScore or embedding similarity), key-fact recall (are the numbers, dosages, timings and steps kept?)
- [x] **Readability and understandability:** chosen → English: Flesch Reading Ease + Flesch-Kincaid Grade; both languages: avg words/sentence, avg letters/word, % long words (3+ syllables); Filipino main value = avg words/sentence
  - English: for example Flesch Reading Ease or Flesch-Kincaid Grade
  - Filipino: research available Filipino readability measures, or adapt one, and justify it
- [x] **Unsupported information rate:** chosen → each output fact-checked sentence by sentence by the two other models (never itself); flagged if at least one judge says unsupported; rate = flagged ÷ all sentences; judge prompt `judge-v1` in `_shared/judge.ts`; agreement between judges recorded
  - Split the output into sentences, then check each one against the source (an NLI model or an AI judge)
  - Rate = unsupported sentences ÷ total sentences
  - Avoid having ChatGPT, Gemini or Claude judge its own output
- [ ] Overall score, or report the three separately (decide and justify)
- [ ] Find references (citations) for each method

### 2.4 Assessment checklist (researcher verification)
- [ ] Write a predefined checklist for each criterion, for example:
  - Fidelity: all key facts present? numbers and units correct? steps in the right order? any meaning changed?
  - Readability: short sentences? technical terms explained? suitable for farmers?
  - Unsupported info: any claim, number or advice not in the source?
- [x] Choose the rating scale → Yes / No / N/A per item (checklist v1, 10 items)
- [ ] Decide who verifies (researchers, an agriculturist) and how disagreements are settled
- [ ] Have the checklist checked by your adviser or an expert

### 2.5 User survey
- [ ] Write the farmer survey (comprehension, ease of reading, usefulness, trust)
- [ ] Optional: comprehension questions about the document (tests understanding, not just opinion)
- [ ] Add a usability scale if needed (for example SUS)
- [ ] Translate the survey into Filipino
- [ ] Decide the number of respondents and how to find them
- [ ] Consent form and ethics approval, if your school requires it

### 2.6 Analysis plan
- [ ] Choose statistical tests (for example a Friedman test to compare three models on the same documents)
- [ ] Plan how to compare automatic scores with checklist ratings (correlation)
- [ ] Get your adviser to approve the method

**Done when:** every criterion has an automatic method, a checklist item and a survey question, all approved and frozen.

---

## Phase 3 — Supabase foundation 🔴 (done, except the researcher test)

- [x] `@supabase/supabase-js` installed; `.env` has `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` (never the secret / `service_role` key)
- [x] Email + password accounts (optional for farmers, required for researchers)
- [x] Guest mode for farmers: Supabase anonymous sign-ins ("Start now", no account)
- [x] "Allow anonymous sign-ins" on, "Confirm email" off (testing only) in Supabase Authentication settings
- (CAPTCHA and guest clean-up moved to **Before deployment** in Phase 9)
- [x] Database created from `supabase/migrations/20261225000000_init_schema.sql`:
  - [x] `profiles`: name, location, preferred language, text size, **role (`farmer` / `researcher`)**, created automatically on sign-up
  - [x] `documents`: owner, title, file type, source, storage path, page count, `is_test_document`, test code, topic
  - [x] `extractions`: document, method (OCR / PDF text), engine, raw text, edited text, confidence
  - [x] `prompts`: version, template, frozen (yes/no); draft `v0.1-draft` added
  - [x] `explanations`: extraction, prompt, provider, exact model version, language, output, run type (farmer / pilot / study), settings, tokens, time, cost
  - [x] `auto_scores`: explanation, fidelity, readability (+ method), unsupported rate, flagged sentences
  - [x] `checklist_reviews`: explanation, reviewer, answers, notes (one review per researcher per output)
  - [x] `survey_responses`: user, explanation, answers, comment
  - [x] `api_budgets` + `api_usage_summary()`: credits and requests per provider
- [x] Row Level Security:
  - [x] Farmers (and guests) see only their own documents, files and explanations
  - [x] Only researchers see test documents, pilot/study outputs, scores and checklists
  - [x] Users can't change their own role; model outputs and scores can only be written by Edge Functions
- [x] Private `documents` storage bucket (10 MB, JPG/PNG/WebP/PDF)
- [x] Researchers are promoted by hand: `supabase/snippets/make_researcher.sql`
- [x] Test: promote your own account, then sign in to the Researcher Dashboard

**Done when:** a farmer and a researcher can both sign in, and each sees only their own dashboard and data.

---

## Phase 4 — Upload and text extraction (OCR) 🔴 (done)

- [x] "Take photo" opens the phone camera (file input with `capture="environment"`)
- [x] "Upload image", "Upload PDF" and the drop box work (Home and Scan)
- [x] Shrink large photos (max 2000 px JPEG) before reading and uploading
- [x] Account holders: file uploaded to Supabase Storage + `documents` row; guests: text only, file not stored
- [x] PDFs that contain text: read directly with pdf.js, no OCR needed
- [x] **Long PDFs (manuals, up to 500 pages / 50 MB):** "Choose what to explain" screen — pick a chapter from the PDF's table of contents, or a page range (max 10 pages at a time), with a page preview; only those pages are read; "Choose another part" adds to the same document
- [ ] Run `supabase/migrations/20261225010000_long_pdfs.sql` (50 MB file limit + page range columns)
- [x] Images and scanned PDF pages: OCR with **Tesseract.js on the device** (English + Filipino), free and no API key
- [x] Save the text and confidence; save the user's corrections as `edited_text`
- [x] Confidence badge: clear (80%+), "some words may be wrong" (60–79%), "hard to read" (below 60%)
- [x] History lists real documents for account holders; opening one reloads its text and picture
- [x] Tested in a browser: photo (94% confidence, ~2 s), text PDF (~2 s), account history after reload
- [ ] Test with real phone photos of printed guides (different light, angles, Filipino text)
- [x] Researcher Dashboard: "Add document" for test documents (do together with Phase 7)
- [ ] For the methodology: note the OCR engine and version (Tesseract.js 7, `eng` + `fil` models)
- [ ] Phase 2.1: choose test **sections** (e.g. 300–800 words) from long manuals, and record source, pages and topic for each

**Done when:** a phone photo of a real guide shows its text, which you can edit and save. ✅

---

## Phase 5 — AI simplification 🟡 (working; finish: pilot + freeze prompt)

- [x] Store the API keys as Supabase secrets (never in front-end files) — `GEMINI_API_KEY` added
- [x] Edge Function `simplify` with one shared prompt (`v0.2-draft`, JSON answer: title, explanation, key terms) — deployed; model `gemini-3.6-flash` (picks the newest Flash automatically if Google retires it), minimal thinking
- [x] Connect Gemini (free tier): friendly messages for "busy" / "daily limit" / blocked answers, plus a Try again button
- [x] Daily limits per person (guest 5, account 15) and per project (`api_budgets`, Gemini 20/day)
- [x] Farmer app: loading → result with real explanation, key terms, EN/FIL switch (makes the other language on demand)
- [x] Survey answers saved to `survey_responses`
- [x] Run migration `20261225020000_explanations_v2.sql`
- [x] Deploy and test end to end (guest: PDF → English → Filipino → survey saved). About 12–30 s per explanation on the free tier
- [ ] Test on a real phone with real farm documents
- [x] Freeze the final prompt: run `20261225040000_freeze_prompt_v1.sql` (v0.2-draft → v1.0, locked by a trigger)
- [x] Code for ChatGPT (OpenAI API) and Claude (Anthropic API) — **researcher only**, shared code in `supabase/functions/_shared/ai.ts`
- [x] Add `OPENAI_API_KEY` and `ANTHROPIC_API_KEY` as Supabase secrets
- [x] Study models (mid tier each, fixed — no automatic switching in research runs): `gemini-helium`, `gpt-6.1-terra`, `claude-sonnet-5-6`
- [ ] Run `20261225030000_study_budgets.sql` ($5 credit each for ChatGPT and Claude; runs stop at $4.75)
- [x] The function checks ownership; only Gemini is reachable from the farmer app
- [x] Edge Function `research-run`: the three models at the same time on the same text (draft prompt = pilot runs, frozen prompt = study runs)
- [x] Researcher Run screen: real documents, Add document (photo/PDF), model status and credit, side-by-side outputs
- [x] Deploy `research-run` (and the updated `simplify`), promote a researcher account, test a real 3-model run (worked 2026-12-25)
- [x] Run screen: one output card at a time (Claude first), tabs + swipe, optional side by side
- [x] Automatic retry when a provider is busy (timing counts only the successful attempt)
- [x] Save each output with model version, prompt version, time, tokens and cost
- [x] Record cost per run; stop paid runs at 95% of the credit budget (`api_budgets`)
- [x] Don't re-run a document/model/prompt/language that already has a result (cache by text hash)
- [x] Handle one model failing without breaking the other two (per-model Try again)

**Done when:** a farmer gets a Gemini explanation, and a researcher gets all three outputs for the same text.

---

## Phase 6 — Evaluation features 🟡 (built; deploy + test)

- [x] Fact checks run one judge per request (Supabase 150 s limit); Gemini judges at low thinking = judge-v2 (its explanations keep default thinking). Older Gemini fact checks are left out of Results until re-scored.
- [x] `evaluate` action in `research-run`: automatic scores + fact check, saved to `auto_scores` and `judge_calls` (judge cost counts toward the $5 budgets)
- [x] Run `20261225050000_evaluation.sql`, deploy, and test scoring on real runs (works; Gemini fact checks limited by its free daily quota)
- [x] Flagged sentences: count on the card + "Show fact check" view with each judge's label and reason; missing facts and extra numbers listed
- [x] Assessment checklist form in the Researcher Dashboard (Phase 2.4): real outputs, Yes/No/N/A, saved to `checklist_reviews`, editable
- [x] Survey form for farmers (Phase 2.5), saved to `survey_responses` (3 questions, from Phase 5)
- [ ] Test the automatic scores on 5 documents by hand: do they make sense?

**Done when:** every researcher run gets automatic scores, a researcher can fill in the checklist, and farmers can answer the survey.

---

## Phase 7 — Connect the screens to real data 🟡 (researcher side done; farmer Save left)

- [x] Farmer: Home, Explanation and History use real data (Phases 4–5)
- [x] Farmer: Save button + Saved screen (real data, table saved_explanations); reopening a History item shows its earlier explanation (no new AI request)
- [x] Farmer: Listen (reads aloud with the phone's voice, English/Filipino) and Share (phone share menu, or copy)
- [ ] Run supabase/migrations/20261225060000_saved_explanations.sql, then test Save / Saved / History on a phone
- [x] Researcher: Overview, Test documents, Run, Checklist and Results use real data (study runs on test documents only)
- [x] Test documents: "Add to study" with code (D01…) and topic; edit / remove; practice uploads stay out of the Results
- [x] Results: per-model means (fidelity, readability, unsupported, checklist pass, time, cost), English / Filipino / both, checklist ↔ automatic score correlations, farmer survey
- [x] Export to CSV: outputs (one row per document × language × model) and checklist reviews (one row per review)
- [ ] Remove all sample data from `js/app.js`

**Done when:** both dashboards work from start to finish with no sample data.

---

## Phase 8 — Run the study 🟡

- [ ] Run every test document through all three models (Researcher Dashboard)
- [ ] Researchers complete the checklist for every output
- [ ] Farmers use the app and answer the survey
- [ ] Compare automatic scores with checklist ratings
- [ ] Run the statistical tests (Phase 2.6)
- [ ] Make the tables and charts for the results chapter

**Done when:** you can say which model simplifies best, with scores, checklist ratings and survey results to support it.

---

## Phase 9 — Polish and deploy 🟢

### ⚠️ Before deployment (do after testing is done, before anyone outside the team uses it)
Code is ready; these are the steps left for you, in order:
- [x] CAPTCHA code (Cloudflare Turnstile) on Start now, sign-up, sign-in, sign-out → guest, researcher sign-in (`src/lib/captcha.js`; off until a site key is set)
- [ ] Cloudflare: create a Turnstile widget (Managed) for your site's address(es) + localhost; put the SITE key in `.env` as `VITE_TURNSTILE_SITE_KEY` (and in the host's settings)
- [ ] Deploy the front end with the site key FIRST, then turn on Supabase → Authentication → Attack Protection → CAPTCHA (Turnstile) with the SECRET key (the other order locks everyone out)
- [x] Guest clean-up code: `20261225080000_guest_cleanup.sql` (daily, guests inactive 30 days; survey answers kept, anonymous)
- [ ] Run `20261225080000_guest_cleanup.sql`, then `20261225090000_security_review.sql`
- [x] Security review of every policy (all tables have RLS); fixes in `20261225090000_security_review.sql` (surveys only for own explanations + valid 1–5 answers, budgets only via SQL, text size limit)
- [ ] Supabase → Advisors → Security Advisor: fix anything marked ERROR
- [ ] Custom SMTP (Supabase → Authentication → Emails → SMTP settings; e.g. Resend or Brevo free tier), then turn **Confirm email** back on
- [ ] Supabase → Authentication → URL Configuration: Site URL = deployed address; add it (and http://localhost:5173) to Redirect URLs
- [ ] Test with a farmer, a guest and a researcher account on the deployed site (sign-up email, guest, save, survey, researcher run)
- [ ] Researchers: from now on add them with `researcher_emails` (safe once Confirm email is on)

### Polish

- [x] Read aloud (browser text-to-speech), English and Filipino if available
- [ ] Text size setting works
- [ ] Installable on phones (PWA: icon, manifest)
- [ ] Accessibility check: contrast, button sizes, labels
- [ ] Test on a low-end Android phone and on slow mobile data
- [ ] Deploy the front end: `npm run build`, then host the `dist/` folder (Vercel, Netlify or GitHub Pages)

---

## Phase 10 — Documentation and defense 🟢

- [ ] System architecture diagram (app → Supabase → OCR / Gemini / ChatGPT / Claude → scoring)
- [ ] Database diagram (ERD)
- [ ] Screenshots of both dashboards
- [ ] User manual (farmer) and researcher guide
- [ ] Record every model version, prompt version and setting used
- [ ] Practise explaining the code, scoring methods and checklist
- [ ] Live demo, with a recorded backup video

---

## Points to prepare for the panel

- **Why does the Farmer Dashboard use Gemini?** The proposal ties it to the free tier. Expect the question "What if Gemini doesn't score best?". Have an answer ready, for example cost and sustainability, or making the farmer model easy to switch after the results are in.
- **Are the automatic scores trustworthy?** Show how they compare with the researcher checklist.
- **Is the comparison fair?** Same text, same prompt, same settings, recorded model versions.
- **Filipino readability:** be ready to defend the measure used.
- **Privacy:** what happens to farmers' uploaded documents, and what the API providers can do with them.

---

## Notes and decisions log

| Date | Decision | Reason |
|---|---|---|
| 2026-12-17 | Front end: plain HTML/CSS/JS, mobile first, forest green #14532d | Simple to build and explain; can move to React later |
| 2026-12-25 | Farmers can use the app without signing in (guest mode, anonymous sign-ins); an account is optional and only adds History and Saved | Convenience for farmers; guests still get an ID so uploads, Gemini and survey answers work securely |
| 2026-12-25 | Build tool: Vite, two pages (index.html = Farmer, researcher.html = Researcher) | Fast dev server, `.env` support, optimized build for deployment |
| 2026-12-17 | Back end: Supabase (Auth, Postgres, Storage, Edge Functions) | Free tier, keeps API keys secret, supports roles |
| 2026-12-17 | Two dashboards: Farmer (Gemini only) and Researcher (all three models) | From the proposal's scope and limitations |
| 2026-12-17 | OpenAI and Anthropic on prepaid credits; Gemini on the free tier | From the proposal's limitations |
| | | |
