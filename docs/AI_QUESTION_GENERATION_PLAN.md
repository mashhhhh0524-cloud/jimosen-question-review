# JIMOSEN AI Question Generation — Implementation Plan

## Current baseline (2026-12-16)

- Static PWA: `index.html`, `styles.css`, `questions.js`, `app.js`.
- 50 curated seed candidates across five subjects.
- Reviews (judgement, reason, note, revisedQuestion, timestamp) and ordering are stored in browser `localStorage`.
- JSON/CSV export and JSON import exist.
- No server runtime, database, authentication, AI provider, or cross-device synchronization is configured.
- Keep the existing PWA and its local data format working during migration.

## Selected AI provider: Google Gemini API

- Provider: Google Gemini API via Google AI Studio API key.
- Initial implementation: call Gemini REST `generateContent` from a Vercel Node.js Function using native `fetch`; no browser SDK or client-side key.
- Server environment variable: `GEMINI_API_KEY`.
- Model ID is configurable via `GEMINI_MODEL`; initial default is `gemini-2.5-flash`. Verify model availability and pricing before production use.
- Keep all Gemini calls server-side. Never put the key in browser code, public environment variables, Git history, or client responses.
- Use schema-constrained JSON output (or validate the returned JSON server-side) for candidate records.
- Check current rate limits, pricing, and data-use terms before enabling production usage.

## Product principles

1. Generate candidate questions; never publish them directly into the approved question bank.
2. Require a tutor/admin to approve, edit, or reject every AI-generated candidate.
3. Treat learner understanding as topic-specific. Unknown means unknown; do not infer explanation or transfer ability from successful procedural work.
4. Prefer prompts that elicit reasoning, self-verification, student agency, and transfer. Avoid questions that merely restate an operation or give away the answer.
5. Preserve all existing localStorage reviews and JSON exports. Add versioned import/migration rather than replacing the current store.
6. Do not send student-identifying information to an AI provider. Use anonymized learning context only.

## Recommended phases

### Phase 0 — Safe foundation
- Work on a feature branch and use Preview deployments.
- Document the current data contract and add regression checks for JSON import/export and localStorage.
- Do not change the production branch until review.

### Phase 1 — AI candidate generation
- Add a server-side Vercel Function (never expose provider keys in browser JavaScript).
- Inputs: subject, grade, unit/topic, difficulty, learner understanding, teaching objective, question style, count, optional anonymized problem context.
- Output: structured candidate records with question, rationale, target thinking, expected evidence of understanding, and metadata.
- Validate input and output; handle rate limits and provider errors.
- Generated candidates remain pending until human review.
- Read `GEMINI_API_KEY` and optional `GEMINI_MODEL` only in the server runtime.

### Phase 2 — Review and approval
- Add a candidate inbox with approve / edit / reject actions.
- Add similarity checks against approved questions and pending candidates.
- Approved questions receive stable IDs and enter the formal question bank.
- Rejected and revised examples remain available as quality feedback.

### Phase 3 — Cloud persistence and accounts
- Add Supabase Auth and PostgreSQL only after credentials/project are configured.
- Migrate local reviews with explicit user action; do not silently overwrite local data.
- Keep JSON export available as a user-owned backup.
- Use role-based access and audit trails for approval actions.

### Phase 4 — Improve generation from evaluations
- Retrieve approved examples, rejected examples, and revision pairs as prompt context.
- Evaluate generation against a rubric and a held-out test set.
- Do not claim that storing evaluations automatically trains or fine-tunes a model.

## First implementation acceptance criteria

- Existing review, history, undo, filters, import, export, and offline PWA behavior remain intact.
- Gemini API key is server-only.
- Invalid generation requests are rejected with actionable messages.
- Generated items are visibly marked as AI candidates and cannot enter the approved bank without approval.
- No student personal data is required.
- Changes are delivered through a feature branch and Preview deployment; production remains unchanged until approval.

## Configuration required before live AI generation

- Google AI Studio Gemini API key, stored in Vercel Environment Variables as `GEMINI_API_KEY`.
- A valid model ID stored as `GEMINI_MODEL` (or a documented safe default).
- Usage limits and billing/usage monitoring appropriate to the selected Gemini tier.
- For cloud persistence: Supabase project URL and anon key, plus server-side service role key only if a trusted server function requires it. Never expose the service role key to the browser.
