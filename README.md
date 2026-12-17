# Agentic QA

QA testers sign in, connect an LLM, and point a project at a **staging** web app. AI agents read the requirements or test cases, explore the app, plan scenarios, generate Playwright tests, run them, analyse failures, heal broken selectors and check design specs. The result is a report with screenshots of every failure, missing requirement and design mismatch.

| Folder | What it is |
|---|---|
| [apps/web](apps/web) | React + Vite + Tailwind + shadcn/ui frontend |
| [supabase](supabase) | Postgres schema, RLS, Vault RPCs, storage buckets (`migrations/`) and the `start-run` Edge Function |
| [worker](worker) | Node test runner executed by GitHub Actions: agents (AI SDK) + Playwright |
| [.github/workflows/qa-run.yml](.github/workflows/qa-run.yml) | One workflow run per test run |
| [docs/prompts](docs/prompts) | The build prompt and the agent prompts (the worker copies `02-qa-agent-prompts.md` into `worker/src/prompts` on build) |
| [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Manual deployment steps |

How a run flows: the **Start** button calls `start-run`. The function queues a `test_runs` row and dispatches `qa-run.yml`. The worker then runs:

1. preflight
2. reading inputs
3. readiness gate
4. exploring
5. planning
6. generating scripts
7. executing
8. analysing
9. healing
10. design check
11. finalizing

Each stage is written to the row, and the run page follows it live through Realtime.

## Environment variables and secrets

| Part | Name | Where it's set | Notes |
|---|---|---|---|
| Web | `VITE_SUPABASE_URL` | `apps/web/.env.local` / Vercel | Project URL |
| Web | `VITE_SUPABASE_ANON_KEY` | `apps/web/.env.local` / Vercel | anon / publishable key (public) |
| Edge Function | `GH_PAT` | `supabase secrets set` | Fine-grained token, **Actions: read & write** on this repo only |
| Edge Function | `GH_OWNER`, `GH_REPO` | `supabase secrets set` | Where `qa-run.yml` lives |
| Edge Function | `GH_REF` | `supabase secrets set` | Branch to run (default `main`) |
| Edge Function | `ALLOWED_ORIGIN` | `supabase secrets set` | Frontend origin for CORS, e.g. `https://app.vercel.app` |
| Edge Function | `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | injected by Supabase | Don't set these |
| GitHub Actions | `SUPABASE_URL` | Repo → Settings → Secrets → Actions | |
| GitHub Actions | `SUPABASE_SERVICE_ROLE_KEY` | Repo → Settings → Secrets → Actions | **Server-only.** Never put it in the frontend |

Per-user secrets (the LLM API key and each project's app password) are stored in **Supabase Vault** through RPCs and are never readable by signed-in users. The worker reads them with `get_run_secrets`, which only `service_role` may call.

## Local development

Prerequisites: Node 22, Docker Desktop (for local Supabase).

```bash
npx supabase start                       # from the repo root; prints the local URL + anon key
npx supabase functions serve start-run   # optional: needs GH_* in supabase/functions/.env to dispatch real runs

cd apps/web
cp .env.example .env.local               # paste the local URL + anon key
npm install
npm run dev                              # http://localhost:5173
```

To run the worker against a queued run without GitHub:

```bash
cd worker
npm install && npx playwright install chromium
npm run build
SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node dist/run.js <run_id>
```

## Checks

| Command | What it covers |
|---|---|
| `cd apps/web && npm test` | Vitest: project form schema (every cross-field rule, file types and sizes), Start enablement |
| `cd apps/web && npx playwright test` | Platform e2e: sign up → LLM settings → form rules. Needs `supabase start` + `.env.local` |
| `cd apps/web && npx tsc -b && npm run lint && npm run build` | Types, lint, production build |
| `cd worker && npm test` | Vitest: `resolveRunMode` (every row of the mode table), masking, path/import/assertion guards, screen signature, locator parsing, JSON report mapping |
| `cd worker && npm run build && npm run lint` | Prompt sync + types + lint |

The scaffold uses **oxlint** (Vite's current default) rather than ESLint.

## Safety rules enforced in code

- The tester confirms the URL is not production before any run starts.
- The Explorer can't leave the app's origin or click elements matching blocked keywords (delete, pay, transfer, send, logout…). Credentials reach the page only through placeholders the worker substitutes, so the LLM never sees them.
- Every string sent to an LLM, stored, or logged is masked: the password, API key, auth headers and cookies.
- Generated test code is restricted:
  - Files may only be written under `pages/`, `tests/` and `data/`.
  - Imports are limited to an allowlist.
  - `fs`, `child_process`, `require`, `eval`, `fetch` and env reads are rejected.
  - Tests run with a clean environment (no Supabase or LLM keys).
- The Self-Healer may only change locators. A fix that touches an `expect(...)` line is rejected. A fix is kept only if the re-run passes, and it's shown in the report for review (no auto-merge or PR).
