// Queues a test run for a project and dispatches the GitHub Actions workflow that executes it.
import { createClient } from 'npm:@supabase/supabase-js@2'
import { z } from 'npm:zod@4'

const ALLOWED_ORIGIN = Deno.env.get('ALLOWED_ORIGIN') ?? '*'
const STALE_MINUTES = 75

const cors = {
  'Access-Control-Allow-Origin': ALLOWED_ORIGIN,
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  Vary: 'Origin',
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } })

const Body = z.object({ projectId: z.uuid() })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: cors })
  if (req.method !== 'POST') return json(405, { error: 'Method not allowed' })

  const supabaseUrl = Deno.env.get('SUPABASE_URL')!
  const authHeader = req.headers.get('Authorization') ?? ''
  const userClient = createClient(supabaseUrl, Deno.env.get('SUPABASE_ANON_KEY')!, { global: { headers: { Authorization: authHeader } } })
  const admin = createClient(supabaseUrl, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!)

  // 1. caller + ownership (RLS on the caller's client)
  const { data: userData, error: userErr } = await userClient.auth.getUser()
  if (userErr || !userData.user) return json(401, { error: 'Please log in again.' })
  const userId = userData.user.id

  const parsed = Body.safeParse(await req.json().catch(() => null))
  if (!parsed.success) return json(400, { error: 'projectId must be a UUID.' })

  const { data: project } = await userClient
    .from('projects')
    .select('id, app_url, non_production_confirmed')
    .eq('id', parsed.data.projectId)
    .maybeSingle()
  if (!project) return json(404, { error: 'Project not found.' })

  // 2. preconditions
  if (!project.app_url) return json(400, { error: 'Add an application URL before starting a test run.' })
  if (!project.non_production_confirmed) return json(400, { error: 'Confirm the URL is a non-production environment first.' })
  const { data: profile } = await userClient.from('profiles').select('llm_key_last4, llm_model').eq('id', userId).maybeSingle()
  if (!profile?.llm_key_last4 || !profile.llm_model) return json(400, { error: 'Save your LLM model and API key in LLM settings first.' })

  // 3. expire stale runs, then refuse if one is still active
  const staleBefore = new Date(Date.now() - STALE_MINUTES * 60_000).toISOString()
  await admin
    .from('test_runs')
    .update({ status: 'failed', error: 'Timed out (no progress for 75 minutes).', finished_at: new Date().toISOString() })
    .eq('project_id', project.id)
    .in('status', ['queued', 'running'])
    .lt('created_at', staleBefore)
  const { count } = await admin
    .from('test_runs')
    .select('id', { count: 'exact', head: true })
    .eq('project_id', project.id)
    .in('status', ['queued', 'running'])
  if ((count ?? 0) > 0) return json(409, { error: 'A run is already in progress for this project.' })

  // 4. queue
  const { data: run, error: insertErr } = await admin
    .from('test_runs')
    .insert({ user_id: userId, project_id: project.id, status: 'queued', stage: 'queued' })
    .select('id')
    .single()
  if (insertErr || !run) return json(500, { error: 'Could not create the run.' })

  // 5. dispatch the workflow
  const owner = Deno.env.get('GH_OWNER')
  const repo = Deno.env.get('GH_REPO')
  const token = Deno.env.get('GH_PAT')
  const ref = Deno.env.get('GH_REF') ?? 'main'
  let dispatchError: string | null = null
  if (!owner || !repo || !token) {
    dispatchError = 'The test runner is not configured (GH_OWNER / GH_REPO / GH_PAT missing).'
  } else {
    const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/actions/workflows/qa-run.yml/dispatches`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'agentic-qa' },
      body: JSON.stringify({ ref, inputs: { run_id: run.id } }),
    }).catch((e: Error) => e)
    if (res instanceof Error) dispatchError = `Could not reach GitHub: ${res.message}`
    else if (!res.ok) {
      // GitHub's message names the missing permission or resource; it contains no secrets.
      const detail = ((await res.json().catch(() => null)) as { message?: string } | null)?.message
      dispatchError = `GitHub refused to start the test runner (HTTP ${res.status}${detail ? `: ${detail}` : ''}). Check GH_PAT (Actions: read & write on this repo), GH_OWNER and GH_REPO.`
    }
  }
  if (dispatchError) {
    await admin.from('test_runs').update({ status: 'failed', error: dispatchError, finished_at: new Date().toISOString() }).eq('id', run.id)
    return json(502, { error: dispatchError })
  }

  return json(200, { runId: run.id })
})
