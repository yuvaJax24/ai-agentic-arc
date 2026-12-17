# Prompt 1 — Build the Agentic QA Platform

> Paste everything below this line into your coding agent. Paste `02-qa-agent-prompts.md` alongside it: the worker loads those prompts at runtime.

---

You are building **Agentic QA**, a web platform for QA testers. A tester signs in, connects an LLM (provider + model + their own API key) and creates a project that points at a **staging** web application. AI agents then test that application with Playwright, and the tester reads a report of every scenario tested, with screenshots for every failure, missing requirement and design mismatch.

Read this whole prompt before writing code. If two parts contradict each other, or something is impossible as written, **stop and ask**. Don't guess.

## 1. Fixed stack

| Part                   | Technology                                                                                                                                                                                                                                                                                    |
| ---------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend (`apps/web`)  | React (latest stable) + Vite + TypeScript `strict` + Tailwind CSS + shadcn/ui + React Router + react-hook-form + `@hookform/resolvers/zod` + Zod + `@supabase/supabase-js`                                                                                                                    |
| Backend                | Supabase Cloud: Postgres, Auth (email + password), Storage, Vault, Realtime, one Edge Function                                                                                                                                                                                                |
| Test runner (`worker`) | Node 22 + TypeScript, run by **GitHub Actions** (`workflow_dispatch`, one job per test run). Playwright (library for exploring, CLI for executing), Vercel AI SDK (`ai`, `@ai-sdk/anthropic`, `@ai-sdk/openai`, `@ai-sdk/google`) with `generateText` + `Output.object` + Zod (`generateObject` is deprecated in AI SDK v7), `pdf-parse`, `mammoth`, `xlsx` |
| Validation             | Zod everywhere: forms, Edge Function input, every LLM output, every DB JSON column written by the worker                                                                                                                                                                                      |
| Unit tests             | Vitest. End-to-end tests of the platform itself: Playwright                                                                                                                                                                                                                                   |

Repository layout (no monorepo tool; each folder has its own `package.json`):

```
apps/web/                      React app
worker/                        QA worker run by GitHub Actions
worker/src/prompts/            agent prompts (copied verbatim from 02-qa-agent-prompts.md, one .md per agent)
worker/template/               fixed Playwright project template used for generated tests
supabase/migrations/           SQL migrations
supabase/functions/start-run/  Edge Function that queues a run and dispatches the workflow
.github/workflows/qa-run.yml   the test-run workflow
```

## 2. Theme

Dark UI by default. Map these to the shadcn CSS variables in `index.css` (HSL values given):

| Token           | Hex       | HSL           | Use                                                         |
| --------------- | --------- | ------------- | ----------------------------------------------------------- |
| Graphite        | `#17181B` | `225 8% 10%`  | `--background`; text **on** orange buttons                  |
| Bone            | `#ECE8E1` | `38 22% 90%`  | `--foreground`, headings; card borders at 10–15% opacity    |
| Ignition Orange | `#FF5A1F` | `16 100% 56%` | `--primary`, `--ring`, focus rings, active nav, key numbers |

Rules: primary buttons are orange with **Graphite text** (white on orange fails contrast). Never put orange text on a Bone surface. Cards use a Graphite surface a little lighter than the background (`225 7% 13%`). Status colours: passed `#3FB950`, failed `#F85149`, skipped/blocked Bone at 60% opacity, and "needs review" an outlined orange badge. All interactive elements need visible focus rings and labels (WCAG AA).

## 3. User flow and screens

Route guard: signed out → `/login`. Signed in with no LLM settings saved → `/settings/llm`. Otherwise every route is allowed.

1. **`/signup`, `/login`.** Supabase Auth email + password. Zod: email format, password ≥ 8 characters. Show Supabase errors in plain words (wrong password, email not confirmed). Include a "Forgot password" link using `resetPasswordForEmail`.
2. **`/settings/llm`** (shown right after the first login, editable later from the user menu):
   - Provider select: Anthropic, OpenAI, Google.
   - Model select per provider from presets in `apps/web/src/lib/models.ts`, plus a "Custom model ID" text option. Anthropic presets: `claude-opus-5-5` (default), `claude-sonnet-5-5`, `claude-haiku-5-5`. For OpenAI and Google, fill in each provider's current **vision-capable** models (the agents send screenshots).
   - API key (password input, never displayed again after saving; show "Key saved •••• last 4").
   - Save calls the RPC `save_llm_settings` (section 5). The key goes to Vault, never into a plain column.
3. **`/dashboard`**:
   - Tiles: Total projects, Total runs, Scenarios passed, Scenarios failed, Requirements not found, Design mismatches. The scenario counts come from the **latest finished run of each project**, so re-runs don't inflate the numbers. Read them from the `dashboard_stats` view.
   - Projects table: name, URL, latest run status badge, passed/failed of the latest run, last run time, actions (Open, Run again, Edit, Delete).
   - "New project" button. Empty state when there are no projects.
4. **`/projects/new`** and **`/projects/:id/edit`** (same form component), section 4.
5. **`/projects/:id`**: project details (password never shown), files, custom spec, run history (status, counts, date, link to report), Run again, Edit, Delete (confirm dialog; deletes storage objects, then the row; DB cascades the rest).
6. **`/runs/:id`**: live progress while running, the full report when finished (section 8).

## 4. Project form (the core requirement)

| Field                                        | Required                 | Rules                                                                                                                                                                                                                         |
| -------------------------------------------- | ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Project name                                 | **Yes**                  | Trimmed, 3–100 chars, unique per user                                                                                                                                                                                         |
| Application URL                              | **Yes**                  | Must be `http(s)://`                                                                                                                                       |
| App username + App password                  | No                       | Both or neither. Max 200 chars each. Password goes to Vault                                                                                                                                                                   |
| Requirement doc (BRD/PRD) upload             | No                       | One file: `.pdf .docx .md .txt`, ≤ 10 MB                                                                                                                                                                                      |
| Test case file upload                        | No                       | One file: `.xlsx .csv .docx .pdf .md .txt`, ≤ 10 MB                                                                                                                                                                           |
| ☐ **AI testing + requirements / test cases** | No                       | If ticked, at least one of the two files must exist (newly uploaded or already stored on edit)                                                                                                                                |
| ☐ **AI testing + custom (design specs)**     | No                       | If ticked, shows: a textarea for Figma specs (font family, size, weight, colour, spacing; free text, ≤ 5000 chars) **and/or** up to 5 Figma screenshots (`.png .jpg .webp`, ≤ 5 MB each). At least one of the two is required |
| ☐ This is a non-production environment       | Yes, when a URL is given | Tests must never run against production                                                                                                                                                                                       |

Behaviour:

- The **Start** button is **disabled until the project name and the application URL are valid**. All other validation runs on submit, with errors shown inline next to the field.
- While submitting, Start shows a spinner and stays disabled (no double runs).
- Upload slots show a hint: "Used only when _AI testing + requirements / test cases_ is ticked." Files are stored even when the box is unticked, but the run ignores them.
- Implement the form with one Zod schema plus `superRefine` for the cross-field rules: credentials both-or-neither, checkbox ⇒ input present, URL ⇒ non-production confirmation.
- Save order on Start:
  1. Insert or update the `projects` row.
  2. Upload files to `uploads/{userId}/{projectId}/{uuid}-{safeFileName}` and insert the `files` rows.
  3. Upsert the `customs` row.
  4. Update the project FKs.
  5. Call `set_project_app_password` if a password was entered.

  If any step fails, show the error and best-effort delete the objects uploaded in this attempt. The saved project stays, with no run started.

- After saving, call the `start-run` Edge Function and navigate to `/runs/:runId`. If `start-run` fails, show its error and go to `/projects/:id` (the project is saved; the tester can press Run again).
- On a unique-name violation (Postgres `23505`), show "You already have a project with this name."

### Which inputs a run uses (mode resolution, in the worker)

| Checkbox 1 (requirements) | Checkbox 2 (custom) | BRD stored | Test cases stored | What the run does                                                                                                                              |
| ------------------------- | ------------------- | ---------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| off                       | off                 | any        | any               | **Exploratory** smoke test of the URL only                                                                                                     |
| on                        | any                 | yes        | no                | Requirements Reader → Gate → Explore → Planner generates scenarios (= the test case document) → execute                                        |
| on                        | any                 | no         | yes               | Test Case Reader → Gate → Explore → uploaded test cases become the scenarios (Planner only maps them to the app) → execute                     |
| on                        | any                 | yes        | yes               | Both readers → Gate → Explore → uploaded test cases executed as written **plus** Planner scenarios for requirements the test cases don't cover |
| any                       | on                  | any        | any               | Additionally runs the Design Verifier on the explored screens                                                                                  |

Put this in one pure function, `resolveRunMode(project, files)`, with a unit test covering every row.

## 5. Database (Supabase migration `0001_init.sql`)

Enable RLS on **every** table. Policy for every user-facing table: `user_id = auth.uid()` for select/insert/update/delete. The worker uses the service-role key and bypasses RLS.

| Table          | Columns                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `profiles`     | `id uuid pk references auth.users on delete cascade`, `llm_provider text check in ('anthropic','openai','google')`, `llm_model text`, `llm_key_secret_id uuid`, `llm_key_last4 text`, `created_at`, `updated_at`. Create the row with a trigger on `auth.users` insert                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| `files`        | `id uuid pk`, `user_id`, `project_id fk on delete cascade`, `kind text check in ('requirement','testcase','design_image')`, `storage_path text`, `original_name text`, `mime_type text`, `size_bytes int`, `created_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `customs`      | `id uuid pk`, `user_id`, `spec jsonb not null`, i.e. `{ text?: string, imageFileIds: uuid[] }` (validate with Zod before writing), `created_at`, `updated_at`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `projects`     | `id uuid pk`, `user_id`, `name text`, `app_url text null`, `app_username text null`, `app_password_secret_id uuid null`, `use_requirements bool default false`, `use_custom bool default false`, `requirement_file_id uuid null fk files on delete set null`, `testcase_file_id uuid null fk files on delete set null`, `custom_id uuid null fk customs on delete set null`, `non_production_confirmed bool default false`, `created_at`, `updated_at`, **`unique(user_id, name)`**                                                                                                                                                                                                                                            |
| `test_runs`    | `id uuid pk`, `user_id`, `project_id fk on delete cascade`, `status text check in ('queued','running','completed','blocked','failed')`, `stage text`, `mode jsonb` (the resolved mode), `gate jsonb` (Gate output), `totals jsonb` (`passed, failed, skipped, not_found, design_mismatch, healed`), `error text`, `llm_usage jsonb`, `github_run_url text`, `created_at`, `started_at`, `finished_at`                                                                                                                                                                                                                                                                                                                                  |
| `test_results` | `id uuid pk`, `user_id`, `run_id fk on delete cascade`, `scenario_id text`, `req_id text null`, `source text check in ('requirement','testcase','exploratory','design')`, `title text`, `category text`, `tier text`, `steps jsonb`, `expected text`, `actual text null`, `status text check in ('pending','passed','failed','skipped','not_found')`, `failure_type text null check in ('frontend_defect','backend_defect','requirement_mismatch','requirement_missing','design_mismatch','script_issue','environment_issue','test_data_issue')`, `analysis jsonb null` (RCA / design output), `confidence numeric null`, `needs_review bool default false`, `screenshot_path text null`, `trace_path text null`, `created_at` |

Also create:

- **View `dashboard_stats`** (`with (security_invoker = true)`) aggregating per user over the latest finished run of each project.
- **Vault RPCs** (`security definer`, `set search_path = ''`):
  - `save_llm_settings(p_provider, p_model, p_api_key)`: creates or updates a Vault secret for `auth.uid()` and stores its id + last 4 characters on the profile.
  - `set_project_app_password(p_project_id, p_password)`: checks that the project belongs to `auth.uid()`, then creates or updates the secret.
  - `get_run_secrets(p_run_id)`: returns the decrypted LLM key and app password. **Revoke from `public, anon, authenticated`; grant only to `service_role`.**
  - No RPC may ever return a secret to a signed-in user.
- **Trigger:** on project delete, delete its Vault secret.
- **Storage:** private buckets `uploads` and `artifacts`. Storage policies allow a user to read or write only objects whose first path segment equals `auth.uid()`. The frontend shows images through `createSignedUrl` (1 hour).
- **Realtime:** add `test_runs` and `test_results` to the `supabase_realtime` publication.

## 6. Edge Function `start-run` (Deno)

Input (Zod): `{ projectId: uuid }`. Steps:

1. Verify the caller's JWT. Load the project with the **caller's** client, so RLS applies: 404 if it isn't theirs.
2. Return 400 with a clear message if there's no `app_url`, `non_production_confirmed` is false, or the profile has no LLM key.
3. Mark this project's runs `running`/`queued` older than 75 minutes as `failed` ("timed out"). Then, if one is still active, return 409 "A run is already in progress".
4. Insert `test_runs(status='queued', stage='queued')` with the service-role client.
5. `POST https://api.github.com/repos/{GH_OWNER}/{GH_REPO}/actions/workflows/qa-run.yml/dispatches`, body `{ ref: GH_REF, inputs: { run_id } }`, using the secret `GH_PAT`. If this fails, set the run to `failed` with the reason and return 502.
6. Return `{ runId }`.

Secrets come from `Deno.env`: `GH_PAT`, `GH_OWNER`, `GH_REPO`, `GH_REF` (default `main`). Handle CORS for the frontend origin.

## 7. Worker (`worker/`, run by `.github/workflows/qa-run.yml`)

### Workflow

- `on: workflow_dispatch` with input `run_id`; `timeout-minutes: 60`; `concurrency: qa-run-${{ inputs.run_id }}`.
- Steps: validate `run_id` is a UUID → checkout → setup-node 22 (npm cache) → `npm ci` in `worker` → `npx playwright install --with-deps chromium` → `npm run build` → `node dist/run.js "$RUN_ID"`.
- A final step with `if: failure() || cancelled()` PATCHes the run to `failed` through the Supabase REST API (curl with the service-role key) if it's still `queued`/`running`. It uses plain curl so it works even when `npm ci` or the build failed.
- Repository secrets: `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`. Immediately after decrypting, call `core.setSecret()` (or echo `::add-mask::`) for the LLM key, app username and app password, so they never appear in the Actions logs.

### Pipeline (update `test_runs.stage` at each step so the UI can show progress)

`preflight → reading_inputs → readiness_gate → exploring → planning → generating_scripts → executing → analyzing → healing → design_check → finalizing`

1. **preflight** (no LLM):
   - Load the run, project, files and customs, and the secrets via `get_run_secrets`.
   - Set `status=running`, `started_at`, and `github_run_url` (from `GITHUB_SERVER_URL/GITHUB_REPOSITORY/actions/runs/GITHUB_RUN_ID`).
   - Make one tiny LLM call. If the key is rejected, set `failed` with "LLM API key was rejected by {provider}".
   - `GET app_url` with a 20 s timeout. If there's no response or it returns ≥ 500, end the run as **blocked** with `environment_issue`.
2. **reading_inputs:**
   - Download the files and extract text: pdf → `pdf-parse`, docx → `mammoth`, xlsx/csv → `xlsx` (rows to JSON), md/txt as is.
   - If a document yields < 200 characters, record "no extractable text (scanned PDF?)" for the Gate and treat that input as absent.
   - If the text is > 150k characters, split it by headings, run the Reader per chunk, then merge and renumber the `REQ-xx` ids.
   - Run the Requirements Reader and/or Test Case Reader as the resolved mode says.
3. **readiness_gate:** run the Gate agent (skipped in exploratory mode). Store its output in `test_runs.gate`.
   - `BLOCKED`: finish the run as `blocked`.
   - `NEEDS_CLARIFICATION`: continue, excluding the ACs listed as untestable.
4. **exploring:** a Playwright library loop driven by the Explorer agent (limits and rules are in the agent prompt):
   - Before each step, give the agent the current URL, `page.locator('body').ariaSnapshot()` (truncate to ~15k characters) and the last 20 XHR/fetch calls (method, path, status; never bodies or headers).
   - Execute the returned `nextAction`. Values `{{APP_USERNAME}}` / `{{APP_PASSWORD}}` are replaced by the worker, so the LLM never sees the real ones.
   - Screen signature = URL path + hash of the sorted role/name pairs. Don't revisit a signature.
   - Save one screenshot per new screen to `artifacts/{userId}/{runId}/screens/{screenId}.png`.
   - Hard limits: 60 steps, 25 screens, 15 s per action. The worker enforces the allowed URL prefix (same origin as `app_url`) and the blocked-keyword list **in code**, even if the LLM asks otherwise.
   - If the login fails twice, or a captcha or MFA is detected, finish the run as **blocked** with the reason.
5. **planning:** run the Scenario Planner.
   - Insert every scenario into `test_results` with `status='pending'`. This set **is the generated test case document**.
   - Insert requirements not found in the app as `status='not_found'`, `failure_type='requirement_missing'`, with the screenshot of the screen where each was expected.
6. **generating_scripts:**
   - Copy `worker/template/` to a temp directory: `playwright.config.ts` (baseURL from env, `retries: 1`, `workers: 2`, 60 s test timeout, `screenshot: 'only-on-failure'`, `trace: 'retain-on-failure'`, JSON reporter), `fixtures.ts` (extends `test` to collect console errors and ≥ 400 responses as attachments) and `tsconfig.json`.
   - Run the Script Generator. Write only paths under `pages/`, `tests/`, `data/`; reject `..` and absolute paths.
   - **Reject generated code** that imports anything other than `@playwright/test`, `../fixtures` or relative files, or that contains `child_process`, `require(`, `eval(`, `new Function` or `fs`.
   - Run `npx tsc --noEmit`. On errors, send them (plus the failing files as `previousFiles`) back to the Script Generator, at most 2 rounds. Scenarios whose spec still doesn't compile become `skipped` with the reason.
7. **executing:**
   - Run `npx playwright test --reporter=json` in the temp directory with a **clean environment** containing only `PATH`, `HOME`, `BASE_URL`, `TEST_USERNAME`, `TEST_PASSWORD`. Never pass the service-role key or the LLM key.
   - Global timeout: 30 minutes.
   - Map results back by the `S-xx` / `TC-xx` prefix in each test title.
   - Upload failure screenshots and traces to `artifacts/{userId}/{runId}/results/…` and update `test_results`.
8. **analyzing:**
   - For each failed test (at most 30; beyond that, set `needs_review=true` without analysis), run the Root-Cause Analyst with the error, the attachments (console errors, failed responses, masked) and the screenshot.
   - Store `failure_type`, `analysis`, `confidence` and `needs_review`.
9. **healing** (Self-Healer agent):
   - For each result classified `script_issue` (at most 10), give the Self-Healer the failing spec file, the page object files it imports, the Playwright error, and the ARIA snapshot of the page at failure (`fixtures.ts` attaches it in an `afterEach` when a test fails).
   - Apply the returned file only if it passes the same path and import guards. Run `npx tsc --noEmit`, then re-run only that test (`npx playwright test --grep "<scenarioId> "`) with the same clean environment.
   - Passes: set `status='passed'` and store `analysis.healing = { healed: true, filePath, oldLocator, newLocator, prTitle, prDescription, diff }`. Still fails: keep the failure and store `healed: false` with the new error.
   - Healing never edits assertions. A diff that changes an `expect(` line is rejected without re-running.
   - No Git or pull requests: the healing record is shown in the report for a human to review, and the healed suite is uploaded to `artifacts/{userId}/{runId}/suite/` so the tester can download it.
10. **design_check** (only if the custom checkbox is on):
   - For up to 10 screens, extract the computed styles of visible text and buttons (font-family, size, weight, line-height, letter-spacing, color, background-color; max 150 elements per screen, each with a locator).
   - Run the Design Verifier with the custom text, the Figma images and the screen screenshot.
   - Insert each spec item as a `test_results` row with `source='design'`. For mismatches, save `locator.screenshot()` as the evidence.
11. **finalizing:** compute `totals` (including `healed`), set `status=completed` (or `blocked`) and `finished_at`, and store `llm_usage` (summed input/output tokens).

### Rules for the LLM layer

- One helper, `callAgent(name, zodSchema, input, images?)`. It loads `src/prompts/{name}.md` as the system prompt, calls `generateText` with `output: Output.object({ schema })` for the user's provider and model, and returns validated data. If schema validation fails, retry once with the validation error appended, then fail that stage with a clear error.
- **Don't send `temperature`/`top_p`.** Current Claude models reject sampling parameters.
- `mask(text)` replaces the app password, app username, LLM key, and any `Authorization`/`Cookie`/`Set-Cookie` header values with `***`. Apply it to everything sent to the LLM, stored in the DB, or logged.
- Wrap the whole run in `try/finally`. On an exception, set `status=failed` with the masked error message.

## 8. Run page and report (`/runs/:id`)

- **While running:** a stage stepper (section 7 order) with the current stage highlighted, live through Realtime on the `test_runs` row, and scenario counts updating through Realtime on `test_results`.
- **When finished,** the report:
  1. **Header:** project, URL, provider/model, start/end time, duration, final status badge.
  2. **Summary tiles:** total scenarios, passed, failed, skipped, requirements not found, design mismatches.
  3. **Readiness gate:** decision, clarification questions, assumptions, and the ACs excluded as untestable.
  4. **Requirement coverage:** each `REQ-xx`, its scenarios, and their statuses (traceability matrix).
  5. **Scenario table:**
     - Filters: status, category, source, tier.
     - Each row: id, REQ, title, category, tier, status.
     - A failed row expands to show steps, expected vs actual, failure type, RCA summary, quoted evidence, confidence, a "Needs review" badge, the Self-Healer record (old → new locator and diff, with a "Healed" badge when the re-run passed), the **screenshot** (signed URL, click to enlarge), and a trace download.
  6. **Requirements not found in the app:** REQ, what was expected, and a screenshot of the screen where it should have been.
  7. **Design check:** spec item, expected vs actual values, and an element screenshot.
- **Downloads:**
  - "Test case document (CSV)": all scenarios with id, REQ, title, preconditions, steps, expected result, category, tier and final status.
  - "Print / Save as PDF": `window.print()` with a print stylesheet.
- If the run failed or was blocked: show the reason prominently and a "Run again" button.

## 9. Tests the build must include

- **Vitest:**
  - The project form schema: every `superRefine` rule, file type and size limits.
  - `resolveRunMode`: every row of the table in section 4.
  - `mask`.
  - The generated-file path guard and import guard.
  - The screen-signature function.
  - Mapping a sample Playwright JSON report to `test_results` rows.
- **Platform e2e (Playwright),** against a local Supabase (`supabase start`): sign up → save LLM settings → open New project → Start is disabled until both the name and the URL are valid → submitting with the AI + requirements box ticked and no file shows the inline error.
- **Clean checks:** `tsc --noEmit` and ESLint clean in `apps/web` and `worker`.

## 10. Out of scope (don't build)

Jira tickets, Git pull requests (the Self-Healer reports its fixes in the platform instead), multiple user roles of the target app, sharing projects between users, scheduled runs, cancelling a running test, video recording, standalone API test files, testing production URLs.

## 11. Definition of done

- All the tests in section 9 pass.
- A README section lists every environment variable and secret per part (web, Edge Function, GitHub Actions).
- `docs/DEPLOYMENT.md` steps work end to end: a run against a public demo site (e.g. `https://demo.playwright.dev/todomvc`) completes and shows a report with at least one scenario.
