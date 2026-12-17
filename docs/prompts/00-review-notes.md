# Review of the Original Prompts: What Changed and Why

This file explains the changes made to the prompts you supplied. It is not a prompt itself, so don't paste it into the app.

## Decisions taken (by you)

| Topic | Decision |
|---|---|
| Where Playwright runs | **GitHub Actions** (a `workflow_dispatch` job per test run). Supabase Edge Functions and the browser cannot launch Chromium. |
| Login | **Supabase Auth** (email + password, bcrypt hashing handled by Supabase). The custom `User(email, password hash)` table is replaced by `auth.users` + a `profiles` table. |
| Readiness gate returns NEEDS CLARIFICATION | **Continue.** Test what is clear, skip ambiguous ACs, and list the questions at the top of the report. |
| Application URL | **Mandatory** (your edit). Start is disabled until the name and the URL are valid, so there are no draft projects. |
| Start clicked with both checkboxes unticked | **Exploratory smoke test** of the URL (login, navigation, console errors, broken links, form validation). |

## Agent prompts: kept / changed / removed / added

| Agent | Verdict | Reason |
|---|---|---|
| Pre-Test Readiness Gate (Senior QA) | **Kept, trimmed** | Step 3 (branch deployed, feature flags, migrations) can't be verified when testing only a URL, so it became worker-run smoke checks. Step 5 (traceability) duplicated the Scenario Planner and moved there. The output is now JSON, so the pipeline can act on it. |
| 1 Requirements Reader | **Kept** | Matches "upload BRD → create test cases". |
| 1b Test Case Reader | **Added** | Needed for "if only test cases are uploaded, test from the test cases". |
| 2 Explorer | **Kept, hardened** | Credentials are now placeholders, so the LLM never sees the real password. Captcha/MFA → BLOCKED. Step and screen limits added. |
| 3 Scenario Planner | **Changed** | Roles reduced to `authenticated` / `anonymous`, because only one login is collected. Added EXPLORATORY mode and the `requirement_missing` flag for requirements not found in the app. |
| 4 Script Generator | **Changed** | Standalone API spec files removed: they need tokens the platform doesn't have. API checks now run inside UI tests via `page.waitForResponse`. Example path `school-onboarding` (a leftover from another project) removed. |
| 5 Executor | **Kept (no prompt)** | Deterministic `npx playwright test`. |
| 6 Root-Cause Analyst | **Changed** | The app's server logs aren't available, so that input is gone. Added the `requirement_mismatch` category the report needs. `recommendedAction` (Jira / self-heal) removed. |
| 7a Reporter (Jira) | **Removed** | Jira isn't in the requirements. The report is shown in the platform. |
| 7b Self-Healer | **Kept (your call), adapted** | Repairs locators for `script_issue` failures and re-runs the test. The generated tests have no Git repository, so instead of opening a PR, the fix (old → new locator, diff, PR-style title and description) is shown in the report for human review, and the healed suite can be downloaded. It may never touch assertions. |
| Design Verifier | **Added** | Nothing in the original set checked the "AI testing + custom" Figma specs (font, size, colour, screenshot). |

## Schema changes vs. your proposal

| You proposed | Now | Why |
|---|---|---|
| `User(email, password hash)` | `auth.users` (Supabase) + `profiles(llm_provider, llm_model, llm_key_secret_id)` | Supabase already hashes and stores passwords securely. |
| `project(name, requirement doc FK, custom FK)` | Same, plus `testcase_file_id` FK, `app_url`, credentials and the checkbox flags | A project can have both a BRD and a test case file. |
| `Files` | Same, plus `kind` (requirement / testcase / design_image) | So the worker knows what each file is. |
| `Custom: jsonBlob` | `customs(spec jsonb)` | As proposed. |
| (none) | `test_runs`, `test_results` + private storage buckets | Needed for the dashboard counts, the report and the failure screenshots. |
| (none) | Secrets in **Supabase Vault** | The LLM API key and the target-app password must not sit in plain-text columns. |

## Edge cases now covered in the build prompt

- Start is disabled until the project name and the application URL are both valid.
- Checkbox 1 ticked with no file uploaded, or checkbox 2 ticked with no custom text or image → inline error, nothing saved.
- Files uploaded with the checkbox off → stored, but ignored by the run, and the form says so.
- Both a BRD and a test case file → the uploaded test cases are executed as written, and the AI adds scenarios for requirements they don't cover.
- Username without password (or the reverse) → error.
- Duplicate project name for the same user → friendly error.
- Double-click on Start, or a run already in progress for the project → only one run.
- A GitHub job killed by timeout or cancelled → the run is marked failed, never left "running" forever.
- An invalid LLM API key → the run fails fast with a clear message.
- An unreachable URL, captcha or MFA, or a failed login → **BLOCKED** with the reason.
- A scanned PDF with no text → flagged in the gate, and testing falls back to exploratory for that input.
- Destructive buttons (Delete, Pay, Transfer…) are never clicked.
- Text on the app under test that tries to manipulate the AI (prompt injection) → generated scripts run with a clean environment and an import allowlist, so they can't read the platform's secrets.
- Production URLs → the tester must tick "This is a non-production environment" before a run can start.
