# Prompt 3 — Solution Presentation (PPT)

> Paste everything below the line into the agent or model that will generate the slides. It is self-contained: the model does not need the codebase.

---

You are a solution architect preparing a **solution presentation** for an AI-powered QA platform called **Agentic QA**. Produce a PowerPoint deck (.pptx), or a slide-by-slide outline if you can't create files, from the facts below.

## Audience and goal

- Audience: engineering leads, QA managers and project stakeholders. They are technical, but not all of them have read the code.
- Goal: explain what the platform does, how it works, why it is safe, and what is needed to run it, so they can approve a pilot.
- Length: 14–16 slides, about 20 minutes. One idea per slide.

## Rules

1. Use **only** the facts in this prompt. Do not invent metrics, customer names, cost savings, accuracy percentages or timelines. Where a number would help but none is given, insert a clearly marked placeholder such as `[ADD: hours saved per release]`.
2. Every slide has a short title (≤ 8 words), at most 5 bullets of ≤ 12 words each, and **speaker notes** of 60–120 words that carry the detail.
3. Prefer diagrams to text: the pipeline, the architecture and the run flow must each be a diagram (boxes and arrows), not bullet lists.
4. Be honest about status (section "Current status"). Don't present untested parts as proven.

## Visual style

- Dark theme: background **Graphite #17181B**, text **Bone #ECE8E1**, accent **Ignition Orange #FF5A1F**.
- Orange is for emphasis only (key numbers, the active step, one highlight per slide). Never put orange text on a Bone background, and use Graphite (not white) text on orange shapes.
- Status colours when needed: passed #3FB950, failed #F85149.
- Clean sans-serif font, generous whitespace, no stock photos, no clip art.

## Slide plan

1. **Title:** "Agentic QA: AI agents that test your web app". Subtitle: from requirements to a tested, explained report.
2. **The problem:** manual test-case writing from BRDs is slow; scripts break when the UI changes; failures need manual triage to tell an app bug from a broken script; design checks against Figma are done by eye.
3. **The solution in one sentence + 3 pillars:** understand requirements, test the live app, explain every failure.
4. **How a tester uses it** (user journey diagram): log in → choose LLM provider, model and API key → create a project → Start → watch live progress → read the report.
5. **Project inputs:** project name and application URL (required); app username and password (optional); requirement document (BRD/PRD) and/or test case file (optional); Figma design specs as text or screenshots (optional); two checkboxes that decide what the AI uses; a mandatory "non-production environment" confirmation.
6. **Three testing modes** (table):
   - No checkbox ticked: exploratory smoke test of the URL.
   - "AI + requirements / test cases" ticked: a BRD generates test cases; uploaded test cases are executed as written; with both, uploaded cases run and the AI adds cases for uncovered requirements.
   - "AI + custom" ticked: additionally compares the live UI with the Figma specs.
   - Uploaded files are used only when their checkbox is ticked.
7. **The agent pipeline** (diagram, 9 AI agents + 1 deterministic executor), in order:
   1. Requirements Reader: BRD → numbered requirements (REQ-01…).
   2. Test Case Reader: tester's file → structured test cases, unchanged in meaning.
   3. Readiness Gate (senior QA reviewer): finds gaps and ambiguities and decides READY / NEEDS CLARIFICATION / BLOCKED.
   4. Explorer: drives a real browser to map screens, forms, locators and API calls.
   5. Scenario Planner: positive, negative, edge and security scenarios, tagged sanity/regression; this is the generated test case document.
   6. Script Generator: TypeScript Playwright tests (Page Object Model).
   7. Executor: runs the tests with the Playwright CLI, with no AI involved.
   8. Root-Cause Analyst: classifies each failure as backend defect, frontend defect, requirement mismatch, script issue, environment issue or test-data issue, with quoted evidence and a confidence score.
   9. Self-Healer: repairs broken selectors and re-runs the test; never changes assertions.
   10. Design Verifier: compares fonts, sizes and colours with the Figma spec.
8. **Readiness gate behaviour:** NEEDS CLARIFICATION does not stop the run; clear items are tested, ambiguous ones are excluded and the questions are listed at the top of the report. BLOCKED stops the run with the reason (e.g. unreachable URL, captcha, failed login).
9. **The report:**
   - summary tiles: passed, failed, skipped, healed, requirements not found, design mismatches;
   - the readiness gate's questions;
   - a requirement coverage matrix;
   - a filterable scenario table where each failure shows steps, expected vs actual, root cause, evidence, confidence and a screenshot;
   - requirements missing from the app (with a screenshot of where they were expected);
   - design check results with element screenshots.
   - Downloads: the test case document (CSV) and the report (print to PDF).
10. **Self-healing, safely:** the fix is applied only if it passes code guards and keeps every assertion, and is kept only if the re-run passes. It is shown in the report as an old → new locator with a diff for human review. Nothing is merged automatically.
11. **Architecture** (diagram):
    - React + Vite + Tailwind + shadcn/ui frontend (hosted on Vercel or Netlify) →
    - Supabase Cloud: Postgres, Auth, Storage, Vault, Realtime, and the `start-run` Edge Function →
    - GitHub Actions workflow (one job per test run) →
    - Node worker: AI SDK (Anthropic / OpenAI / Google) + Playwright Chromium → results, screenshots and traces written back to Supabase.
    - The frontend shows progress live through Realtime.
12. **Run flow** (sequence diagram): Start → Edge Function checks ownership and preconditions and queues the run → dispatches the GitHub workflow → the worker runs the stages and updates progress → the report is ready. Runs that crash, time out or are cancelled are marked failed automatically, never left "running".
13. **Security and safety by design:**
    - Passwords are hashed by Supabase Auth.
    - The LLM API key and the target-app password are stored encrypted in Supabase Vault, never readable from the browser.
    - Row-level security: users see only their own data.
    - Secrets are masked before anything is sent to an LLM, stored or logged.
    - The Explorer cannot leave the app's domain or click destructive buttons (delete, pay, transfer, send, logout).
    - AI-generated test code is checked (only allowed folders and imports; no file system, network or shell access) and runs without any platform secrets, which protects against prompt injection from the tested app.
    - Staging only: the tester must confirm the URL is not production.
14. **Technology stack** (logo-free table): React, Vite, TypeScript, Tailwind CSS, shadcn/ui, React Router, react-hook-form, Zod (validation everywhere, including every AI output), Supabase, Playwright, Vercel AI SDK, GitHub Actions, Vitest.
15. **Deployment and running cost drivers:**
    - Steps: create a Supabase project; apply the migration; deploy the Edge Function and set its secrets; add two GitHub Actions secrets; deploy the frontend to Vercel.
    - Cost drivers, with no amounts: LLM tokens are billed to each tester's own API key; GitHub Actions minutes (a run is capped at 60 minutes); Supabase plan (the free tier pauses after 7 days of inactivity).
    - Placeholder: `[ADD: expected runs per month]`.
16. **Current status, limits and next steps:**
    - Built: all screens, the database, the Edge Function, the worker pipeline and the 10 agent prompts.
    - Unit tests pass (form rules, run-mode logic, masking, code guards, report mapping, the AI output validation).
    - A smoke test against a public demo site passed for exploring, running, self-healing and the design check, using scripted AI responses.
    - Not yet verified: a full run with a real LLM key, and the end-to-end deployment.
    - Limits: one login role per project; apps behind captcha/MFA or a private network need a test account or a self-hosted runner.
    - Next steps: pilot on one staging app → `[ADD: success criteria]` → add more model presets; optional Jira integration.

## Output

- A .pptx file with the slides above, speaker notes on every slide, and the diagrams drawn as native shapes so they can be edited.
- If you can't produce a file, return the outline as Markdown: one `## Slide N — Title` section per slide, then bullets, a `Diagram:` description where needed, and `Speaker notes:`.
