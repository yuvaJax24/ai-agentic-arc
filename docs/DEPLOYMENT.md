# Deployment Guide (manual)

Three parts get deployed. Supabase Cloud **is** the Postgres host: creating a Supabase project gives you a managed Postgres database, so there's no separate database to deploy. You only apply the migrations.

| Part | Where | What you do |
|---|---|---|
| Database, Auth, Storage, Vault, Edge Function | Supabase Cloud | Create a project, push the migrations, deploy `start-run`, set its secrets |
| Test runner | GitHub Actions (your **private** repo) | Add two repository secrets; the workflow file ships with the code |
| Frontend (React SPA) | Vercel (or Netlify) | Import the repo, set two env vars |

Supabase does not host React frontends, which is why the frontend goes on Vercel or Netlify.

Do the steps in order, because later steps need values from earlier ones.

---

## 0. Prerequisites

- Node 20+, Git, and the Supabase CLI (`npm i -g supabase`, or `npx supabase …` for each command).
- Accounts: supabase.com, github.com, vercel.com.
- The code pushed to a **private** GitHub repository. Actions logs in public repos are public.

## 1. Create the Supabase project (this is your Postgres)

1. supabase.com → **New project** → pick an organization, name it (e.g. `agentic-qa`) and choose a region close to your users. Set a strong **database password** and save it in a password manager.
2. Wait for provisioning (~2 min).
3. **Project Settings → API** (or **API Keys**). Copy:
   - **Project URL** → `SUPABASE_URL`
   - **anon / publishable** key → frontend only
   - **service_role / secret** key → GitHub Actions only. **Never** put it in the frontend or commit it.
   - The **project ref**: the id in the URL, `https://<ref>.supabase.co`.

## 2. Apply the database schema

From the repo root:

```bash
supabase login                       # opens the browser
supabase link --project-ref <ref>    # asks for the database password from step 1
supabase db push                     # applies supabase/migrations/*.sql
```

No CLI? Open **SQL Editor** in the dashboard, paste the contents of each file in `supabase/migrations/` in filename order, and run them.

Check:

- **Table Editor** shows `profiles, projects, files, customs, test_runs, test_results`, each with a "RLS enabled" badge.
- **Storage** shows the private buckets `uploads` and `artifacts`.
- **Database → Extensions:** `supabase_vault` is enabled. It is enabled by default; the migration also runs `create extension if not exists supabase_vault`.
- **Database → Publications → supabase_realtime** includes `test_runs` and `test_results`.

## 3. Configure Auth

1. **Authentication → Providers → Email:** enabled. Keep **Confirm email** ON for real users.
2. **Authentication → URL Configuration:**
   - Site URL: your frontend URL (use `http://localhost:5173` for now, and update it in step 6).
   - Redirect URLs: add `http://localhost:5173/**` and later `https://<your-app>.vercel.app/**`.
3. The built-in email sender is rate-limited to a few emails per hour. For real use, configure **Authentication → SMTP Settings** with a provider (Resend, SendGrid, SES…).

## 4. GitHub: test runner secrets and dispatch token

1. In the repo: **Settings → Secrets and variables → Actions → New repository secret**:
   - `SUPABASE_URL` = Project URL
   - `SUPABASE_SERVICE_ROLE_KEY` = service_role / secret key
2. Create a token so Supabase can start the workflow: **GitHub → Settings → Developer settings → Fine-grained personal access tokens → Generate new token**:
   - Repository access: **Only select repositories** → this repo.
   - Permissions: **Actions: Read and write** (nothing else).
   - Expiry: your choice. Note the date, because runs fail to start once it expires.
3. Make sure `.github/workflows/qa-run.yml` is on the **default branch** (`main`). GitHub only dispatches workflows that exist there.
4. Optional smoke check: **Actions → qa-run → Run workflow** with any UUID. It should start and then fail with "run not found". That proves the workflow and secrets load.

## 5. Deploy the Edge Function

```bash
supabase secrets set \
  GH_PAT=<token from step 4.2> \
  GH_OWNER=<your GitHub user or org> \
  GH_REPO=<repo name> \
  GH_REF=main \
  ALLOWED_ORIGIN=http://localhost:5173

supabase functions deploy start-run
```

`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are injected into Edge Functions automatically, so don't set them. Check **Edge Functions → start-run → Logs** after the first run.

## 6. Deploy the frontend (Vercel)

1. vercel.com → **Add New → Project** → import the GitHub repo.
2. **Root Directory:** `apps/web`. Framework preset: **Vite**. Build command `npm run build`, output `dist` (the defaults).
3. **Environment Variables:**
   - `VITE_SUPABASE_URL` = Project URL
   - `VITE_SUPABASE_ANON_KEY` = anon / publishable key
4. Deploy. The repo's `apps/web/vercel.json` must contain the SPA rewrite, so routes like `/runs/123` work on refresh:
   ```json
   { "rewrites": [{ "source": "/(.*)", "destination": "/index.html" }] }
   ```
5. Copy the Vercel URL and update:
   - Supabase **Auth → URL Configuration:** Site URL + Redirect URL `https://<app>.vercel.app/**`
   - The Edge Function origin: `supabase secrets set ALLOWED_ORIGIN=https://<app>.vercel.app` (secrets apply on the next invocation; no redeploy needed)

*(Netlify instead: base directory `apps/web`, build `npm run build`, publish `apps/web/dist`, and an `apps/web/public/_redirects` file with `/* /index.html 200`.)*

## 7. End-to-end check

1. Open the Vercel URL → Sign up → confirm the email → Log in.
2. LLM settings: pick a provider and model, paste your API key, Save. The page should show "Key saved •••• last 4".
3. New project: name `Demo`, URL `https://demo.playwright.dev/todomvc`, tick "non-production", leave both checkboxes off (exploratory), click **Start**.
4. The run page should move through the stages. In GitHub **Actions**, a `qa-run` job appears.
5. When it finishes: the report shows scenarios, and the dashboard counts update.

## Troubleshooting

| Symptom | Likely cause |
|---|---|
| Start → "502 / could not dispatch" | Wrong `GH_OWNER`/`GH_REPO`, the PAT is expired or lacks *Actions: write*, or the workflow isn't on `main` |
| Run stuck on `queued` | The workflow failed before the worker started: open the job in GitHub Actions |
| Run `failed`: "LLM API key was rejected" | Wrong key or model ID for that provider; fix it in LLM settings |
| Run `blocked`: environment_issue | The app URL is down or unreachable from GitHub's runners (e.g. VPN/IP-allowlisted staging). The runners need public access to the URL, or use a self-hosted runner inside your network |
| Run `blocked`: login failed / captcha / MFA | Use a test account without MFA/captcha on staging |
| CORS error calling `start-run` | `ALLOWED_ORIGIN` doesn't exactly match the frontend URL (no trailing slash) |
| Sign-up emails not arriving | Default email rate limit: configure custom SMTP (step 3.3) |

## Costs and limits to know

- **Supabase Free:** 500 MB database, 1 GB storage. **Projects pause after 7 days of inactivity**, and there are no automatic backups. Use Pro for anything you depend on.
- **GitHub Actions:** private repos get 2,000 free minutes/month on Free plans. A run takes roughly 5–30 minutes. Each job is capped at 60 minutes by the workflow.
- **LLM usage** is billed to each tester's own API key. A full run makes roughly 60–150 model calls, and `test_runs.llm_usage` records the tokens.
- **Rotate** the service_role key and the GitHub PAT if they ever leak. Both give broad access.
