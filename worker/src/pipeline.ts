import { chromium, type Browser } from '@playwright/test'
import type { SupabaseClient } from '@supabase/supabase-js'
import { BlockedError, type Ctx } from './context.js'
import { must } from './db.js'
import { designCheck } from './design.js'
import { explore, type AppScreen } from './explore.js'
import { chunkByHeadings, extractText, MIN_TEXT_CHARS } from './extract.js'
import { createModel, Llm, type Image, type Provider } from './llm.js'
import { createMasker, type Mask } from './mask.js'
import { resolveRunMode } from './mode.js'
import { mapReport, type MappedResult } from './report.js'
import { customSpecSchema, gateSchema, plannerSchema, requirementsSchema, testCasesSchema, type Feature, type Gate, type Rca, type Scenario, type TestCase } from './schemas.js'
import { analyzeFailure, generateScripts, healFailure, type Healing } from './stages.js'
import { createWorkspace, readAttachment, removeWorkspace, runTests, uploadSuite } from './workspace.js'

const MAX_RCA = 30
const MAX_HEAL = 10

interface FileRow {
  id: string
  kind: string
  storage_path: string
  original_name: string
  mime_type: string
}

/** Fails the run with a message meant for the tester (no stack trace). */
class UserError extends Error {}

export async function runPipeline(db: SupabaseClient, runId: string): Promise<void> {
  const run = must(await db.from('test_runs').select('*').eq('id', runId).maybeSingle(), 'load run') as { id: string; user_id: string; project_id: string; status: string } | null
  if (!run) throw new Error(`Run ${runId} not found`)
  if (run.status !== 'queued') {
    console.log(`Run ${runId} is ${run.status}; nothing to do.`)
    return
  }

  let mask: Mask = (s) => s
  let llm: Llm | null = null
  let browser: Browser | null = null
  let workDir: string | null = null
  const update = async (fields: Record<string, unknown>) => must(await db.from('test_runs').update(fields).eq('id', runId), 'update run')
  let liveState: Record<string, unknown> = {}
  const live = async (fields: Record<string, unknown>) => {
    liveState = { ...liveState, ...fields, at: new Date().toISOString() }
    // Progress display only: a failed write must not fail the run.
    await db.from('test_runs').update({ live: liveState }).eq('id', runId).then(() => {}, () => {})
  }
  // Tester cancel: poll the flag set by cancel_run(); aborting stops LLM calls and Playwright.
  const cancel = new AbortController()
  const cancelPoll = setInterval(() => {
    db.from('test_runs').select('cancel_requested').eq('id', runId).maybeSingle().then(
      ({ data }) => data?.cancel_requested && cancel.abort(new Error('Cancelled by the tester.')),
      () => {}, // a missed poll is retried in 5 s
    )
  }, 5_000)
  const stage = async (name: string, fields: Record<string, unknown> = {}) => {
    cancel.signal.throwIfAborted()
    console.log(`== ${name}`)
    await update({ stage: name, ...fields })
    liveState = {}
    await live({ message: `Started ${name.replace(/_/g, ' ')}` })
  }
  const finish = async (status: 'completed' | 'blocked' | 'failed' | 'cancelled', fields: Record<string, unknown> = {}) => {
    clearInterval(cancelPoll)
    const notRun = status === 'cancelled' ? 'Not run: the run was cancelled.' : 'The run ended before this scenario was executed.'
    await db.from('test_results').update({ status: 'skipped', actual: notRun }).eq('run_id', runId).eq('status', 'pending')
    await update({ status, stage: 'finalizing', finished_at: new Date().toISOString(), totals: await computeTotals(db, runId), llm_usage: llm?.usage ?? null, ...fields })
  }

  try {
    // ------------------------------------------------------------ preflight
    const ghUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null
    await stage('preflight', { status: 'running', started_at: new Date().toISOString(), github_run_url: ghUrl })
    const project = must(await db.from('projects').select('*').eq('id', run.project_id).single(), 'load project') as {
      id: string
      app_url: string
      app_username: string | null
      use_requirements: boolean
      use_custom: boolean
      requirement_file_id: string | null
      testcase_file_id: string | null
      custom_id: string | null
    }
    const profile = must(await db.from('profiles').select('llm_provider, llm_model').eq('id', run.user_id).single(), 'load profile') as { llm_provider: Provider; llm_model: string }
    const secrets = must(await db.rpc('get_run_secrets', { p_run_id: runId }).single(), 'load secrets') as { llm_api_key: string | null; app_password: string | null }
    if (process.env.GITHUB_ACTIONS === 'true') {
      for (const s of [secrets.llm_api_key, secrets.app_password, project.app_username]) if (s) for (const line of s.split('\n')) if (line) console.log(`::add-mask::${line}`)
    }
    mask = createMasker({ password: secrets.app_password, apiKey: secrets.llm_api_key, username: project.app_username })
    if (!secrets.llm_api_key || !profile.llm_model || !profile.llm_provider) throw new UserError('No LLM settings found. Save your model and API key in LLM settings.')
    const credentials = project.app_username && secrets.app_password ? { username: project.app_username, password: secrets.app_password } : null

    llm = new Llm(createModel(profile.llm_provider, profile.llm_model, secrets.llm_api_key), mask, profile.llm_provider === 'anthropic' ? 32_000 : 16_000)
    llm.signal = cancel.signal
    try {
      await llm.ping()
    } catch (e) {
      throw new UserError(`LLM API key was rejected by ${profile.llm_provider} (model ${profile.llm_model}): ${mask((e as Error).message)}. Check LLM settings.`)
    }

    const reach = await fetch(project.app_url, { redirect: 'follow', signal: AbortSignal.timeout(20_000) }).catch((e: Error) => e)
    if (reach instanceof Error || reach.status >= 500) {
      const why = reach instanceof Error ? reach.message : `HTTP ${reach.status}`
      return await finish('blocked', { error: `environment_issue: the application URL could not be reached from the test runner (${why}).` })
    }

    const ctx: Ctx = {
      db,
      llm,
      mask,
      runId,
      userId: run.user_id,
      baseUrl: project.app_url,
      credentials,
      signal: cancel.signal,
      log: (m) => {
        const s = mask(m)
        console.log(s)
        void live({ message: s })
      },
      live: (f) => live({ ...f, ...(f.message && { message: mask(f.message) }), ...(f.url && { url: mask(f.url) }) }),
      upload: async (rel, body, contentType) => {
        const p = `${run.user_id}/${runId}/${rel}`
        must(await db.storage.from('artifacts').upload(p, body, { contentType, upsert: true }), `upload ${rel}`)
        return p
      },
    }

    // ------------------------------------------------------------ reading inputs
    await stage('reading_inputs')
    const files = must(await db.from('files').select('id, kind, storage_path, original_name, mime_type').eq('project_id', project.id).eq('user_id', run.user_id), 'load files') as FileRow[]
    const notes: string[] = []
    const download = async (f: FileRow): Promise<Buffer> => {
      if (!f.storage_path.startsWith(`${run.user_id}/`)) throw new Error('File outside the owner folder')
      const blob = must(await db.storage.from('uploads').download(f.storage_path), `download ${f.original_name}`)
      if (!blob) throw new Error(`Empty download: ${f.original_name}`)
      return Buffer.from(await blob.arrayBuffer())
    }
    const readDoc = async (id: string | null): Promise<string | null> => {
      const f = files.find((x) => x.id === id)
      if (!f || !project.use_requirements) return null
      try {
        const text = (await extractText(f.original_name, await download(f))).trim()
        if (text.length < MIN_TEXT_CHARS) {
          notes.push(`${f.original_name}: no extractable text (scanned PDF?). It was ignored.`)
          return null
        }
        return text
      } catch (e) {
        notes.push(`${f.original_name}: could not be read (${(e as Error).message}). It was ignored.`)
        return null
      }
    }
    const reqText = await readDoc(project.requirement_file_id)
    const tcText = await readDoc(project.testcase_file_id)
    const mode = resolveRunMode(project, { hasRequirement: !!reqText, hasTestCases: !!tcText })
    await update({ mode: { ...mode, provider: profile.llm_provider, model: profile.llm_model, notes } })

    let features: Feature[] = []
    let testCases: TestCase[] = []
    if (reqText && mode.readRequirements) {
      const chunks = chunkByHeadings(reqText)
      for (const [i, text] of chunks.entries()) {
        const out = await llm.call('requirements-reader', requirementsSchema, { chunkIndex: i + 1, totalChunks: chunks.length, text })
        features.push(...out.features)
      }
      if (chunks.length > 1) features = features.map((f, i) => ({ ...f, reqId: `REQ-${String(i + 1).padStart(2, '0')}` }))
    }
    if (tcText && mode.readTestCases) {
      for (const text of chunkByHeadings(tcText)) testCases.push(...(await llm.call('testcase-reader', testCasesSchema, { text })).testCases)
      testCases = testCases.map((t) => ({ ...t, scenarioId: t.scenarioId.startsWith('TC-') ? t.scenarioId : `TC-${t.scenarioId}` }))
    }

    // ------------------------------------------------------------ readiness gate
    let gate: Gate | null = null
    if (mode.gate) {
      await stage('readiness_gate')
      gate = await llm.call('readiness-gate', gateSchema, { features, testCases, inputNotes: notes, credentialsProvided: !!credentials })
      await update({ gate })
      if (gate.decision === 'BLOCKED') return await finish('blocked', { error: gate.blockingReasons.join('; ') || gate.summary })
      const untestable = new Set(gate.untestableItems.map((u) => u.itemId))
      features = features.filter((f) => !untestable.has(f.reqId))
      testCases = testCases.filter((t) => !untestable.has(t.scenarioId))
    }

    // ------------------------------------------------------------ exploring
    await stage('exploring')
    browser = await chromium.launch()
    workDir = createWorkspace(runId)
    const map = await explore(ctx, browser, workDir, features.map((f) => ({ reqId: f.reqId, featureName: f.featureName })))
    if (map.blockedReason) return await finish('blocked', { error: map.blockedReason })
    if (map.screens.length === 0) return await finish('blocked', { error: 'environment_issue: no screen of the application could be mapped.' })
    const applicationMap = map.screens.map((s) => ({ screenId: s.screenId, name: s.name, urlPath: s.urlPath, requiresAuth: s.requiresAuth, elements: s.elements.slice(0, 60), forms: s.forms, observedApis: s.observedApis, matchedReqIds: s.matchedReqIds }))

    // ------------------------------------------------------------ planning
    await stage('planning')
    const plan = await llm.call('scenario-planner', plannerSchema, { mode: mode.planner, features, testCases, gateTestData: gate?.testData ?? null, applicationMap, credentialsProvided: !!credentials })
    const scenarios = uniqueIds(plan.scenarios)
    const featureById = new Map(features.map((f) => [f.reqId, f]))
    const screenById = new Map<string, AppScreen>(map.screens.map((s) => [s.screenId, s]))
    if (scenarios.length) {
      must(
        await db.from('test_results').insert(
          scenarios.map((s) => ({
            user_id: run.user_id,
            run_id: runId,
            scenario_id: s.scenarioId,
            req_id: s.reqId,
            source: s.source,
            title: s.title,
            category: s.category,
            tier: s.tier,
            preconditions: s.preconditions,
            steps: s.steps,
            test_data: s.testData,
            expected: s.expectedUiResult,
            status: 'pending',
          })),
        ),
        'insert scenarios',
      )
    }
    const notFound = plan.notFound.filter((n, i, all) => all.findIndex((x) => x.reqId === n.reqId) === i)
    if (notFound.length) {
      must(
        await db.from('test_results').insert(
          notFound.map((n) => ({
            user_id: run.user_id,
            run_id: runId,
            scenario_id: `NF-${n.reqId}`,
            req_id: n.reqId,
            source: 'requirement',
            title: featureById.get(n.reqId)?.featureName ?? n.reqId,
            expected: n.expected,
            status: 'not_found',
            failure_type: 'requirement_missing',
            screenshot_path: (n.likelyScreenId && screenById.get(n.likelyScreenId)?.screenshotPath) || map.screens[0]?.screenshotPath || null,
          })),
        ),
        'insert not-found requirements',
      )
    }

    const updateResult = async (scenarioId: string, fields: Record<string, unknown>) =>
      must(await db.from('test_results').update(fields).eq('run_id', runId).eq('scenario_id', scenarioId), `update ${scenarioId}`)

    if (scenarios.length) {
      // ------------------------------------------------------------ generating scripts
      await stage('generating_scripts')
      const skipped = await generateScripts(ctx, workDir, scenarios, applicationMap)
      await uploadSuite(ctx, workDir)

      // ------------------------------------------------------------ executing
      await stage('executing')
      const { results, setupError, globalErrors } = mapReport(await runTests(ctx, workDir))
      if (globalErrors.length) ctx.log(`playwright errors: ${globalErrors.join(' | ')}`)
      const failures: { scenario: Scenario; result: MappedResult }[] = []
      for (const s of scenarios) {
        const r = results.get(s.scenarioId)
        if (!r || r.status === 'skipped') {
          if (setupError && s.role === 'authenticated') {
            await updateResult(s.scenarioId, { status: 'failed', failure_type: 'test_data_issue', actual: `Login setup failed: ${mask(setupError).slice(0, 1000)}` })
          } else {
            await updateResult(s.scenarioId, { status: 'skipped', actual: cancel.signal.aborted ? 'Not run: the run was cancelled.' : skipped.get(s.scenarioId) ?? (globalErrors[0] ? mask(globalErrors[0]).slice(0, 500) : 'No test was generated for this scenario.') })
          }
          continue
        }
        if (r.status === 'passed') {
          await updateResult(s.scenarioId, { status: 'passed', analysis: r.flaky ? { flaky: true, summary: 'Passed on retry (flaky).' } : null })
          continue
        }
        const shot = readAttachment(r.attachments.find((a) => a.name === 'screenshot'))
        const trace = readAttachment(r.attachments.find((a) => a.name === 'trace'))
        await updateResult(s.scenarioId, {
          status: 'failed',
          actual: mask(r.error ?? 'Failed').slice(0, 2000),
          screenshot_path: shot ? await ctx.upload(`results/${s.scenarioId}.png`, shot, 'image/png') : null,
          trace_path: trace ? await ctx.upload(`results/${s.scenarioId}-trace.zip`, trace, 'application/zip') : null,
        })
        failures.push({ scenario: s, result: r })
      }

      // ------------------------------------------------------------ analyzing
      await stage('analyzing')
      const analyzed: { scenario: Scenario; result: MappedResult; rca: Rca }[] = []
      for (const [i, f] of failures.entries()) {
        if (i >= MAX_RCA) {
          await updateResult(f.scenario.scenarioId, { needs_review: true })
          continue
        }
        const reqText = f.scenario.reqId ? (featureById.get(f.scenario.reqId)?.expectedBehaviours ?? []) : []
        try {
          const rca = await analyzeFailure(ctx, f.scenario, reqText, f.result)
          analyzed.push({ ...f, rca })
          await updateResult(f.scenario.scenarioId, {
            failure_type: rca.category,
            analysis: { summary: rca.summary, expected: rca.expected, actual: rca.actual, evidence: rca.evidence, category: rca.category },
            confidence: rca.confidence,
            needs_review: rca.needsReview,
          })
        } catch (e) {
          ctx.log(`RCA failed for ${f.scenario.scenarioId}: ${(e as Error).message}`)
          await updateResult(f.scenario.scenarioId, { needs_review: true })
        }
      }

      // ------------------------------------------------------------ healing
      const toHeal = analyzed.filter((a) => a.rca.category === 'script_issue').slice(0, MAX_HEAL)
      if (toHeal.length) {
        await stage('healing')
        let anyHealed = false
        for (const a of toHeal) {
          let healing: Healing
          try {
            healing = await healFailure(ctx, workDir, a.scenario.scenarioId, a.result, a.rca)
          } catch (e) {
            healing = { healed: false, reason: `Self-Healer error: ${mask((e as Error).message).slice(0, 300)}` }
          }
          anyHealed ||= healing.healed
          const analysis = { summary: a.rca.summary, expected: a.rca.expected, actual: a.rca.actual, evidence: a.rca.evidence, category: a.rca.category, healing }
          await updateResult(a.scenario.scenarioId, healing.healed ? { status: 'passed', analysis, needs_review: false } : { analysis })
        }
        if (anyHealed) await uploadSuite(ctx, workDir)
      }
    }

    // ------------------------------------------------------------ design check
    if (mode.design && project.custom_id) {
      await stage('design_check')
      const custom = must(await db.from('customs').select('spec').eq('id', project.custom_id).eq('user_id', run.user_id).single(), 'load custom spec') as { spec: unknown }
      const spec = customSpecSchema.parse(custom.spec)
      const figma: Image[] = []
      for (const id of spec.imageFileIds) {
        const f = files.find((x) => x.id === id && x.kind === 'design_image')
        if (f) figma.push({ data: await download(f), mediaType: f.mime_type.startsWith('image/') ? f.mime_type : 'image/png' })
      }
      const rows = await designCheck(ctx, browser, map.screens, map.storageStatePath, spec.text ?? '', figma)
      if (rows.length) {
        must(
          await db.from('test_results').insert(
            rows.map((r) => ({
              user_id: run.user_id,
              run_id: runId,
              scenario_id: r.scenarioId,
              source: 'design',
              title: r.title,
              expected: r.expected,
              actual: r.actual,
              status: r.status,
              failure_type: r.status === 'failed' ? 'design_mismatch' : null,
              confidence: r.confidence,
              analysis: { property: r.property, screenId: r.screenId ?? undefined },
              screenshot_path: r.screenshotPath,
            })),
          ),
          'insert design results',
        )
      }
    }

    // ------------------------------------------------------------ finalizing
    await stage('finalizing')
    await finish('completed')
  } catch (e) {
    // Any error after a cancel (aborted LLM call, interrupted Playwright, checkpoint) is the cancel itself.
    if (cancel.signal.aborted) {
      await finish('cancelled', { error: 'Cancelled by the tester. Results finished before the cancel are kept.' })
      return
    }
    const message = mask(e instanceof Error ? e.message : String(e)).slice(0, 2000)
    console.error(mask(e instanceof Error ? (e.stack ?? e.message) : String(e)))
    if (e instanceof BlockedError) await finish('blocked', { error: message })
    else await finish('failed', { error: e instanceof UserError ? message : `Run failed: ${message}` })
    if (!(e instanceof UserError) && !(e instanceof BlockedError)) throw e
  } finally {
    clearInterval(cancelPoll)
    await browser?.close().catch(() => {})
    if (workDir) removeWorkspace(workDir) // holds the login session state
  }
}

/** Scenario ids must be unique per run (DB constraint + result mapping). */
function uniqueIds(scenarios: Scenario[]): Scenario[] {
  const seen = new Set<string>()
  return scenarios.map((s) => {
    let base = s.scenarioId.trim().replace(/\s+/g, '-') || 'S-00'
    if (!/^(S|TC)-/.test(base)) base = `S-${base}`
    let id = base
    for (let n = 2; seen.has(id); n++) id = `${base}-${n}`
    seen.add(id)
    return { ...s, scenarioId: id }
  })
}

async function computeTotals(db: SupabaseClient, runId: string) {
  const { data } = await db.from('test_results').select('status, source, failure_type, analysis').eq('run_id', runId)
  const rows = (data ?? []) as { status: string; source: string; failure_type: string | null; analysis: { healing?: { healed?: boolean } } | null }[]
  const app = rows.filter((r) => r.source !== 'design')
  return {
    passed: app.filter((r) => r.status === 'passed').length,
    failed: app.filter((r) => r.status === 'failed').length,
    skipped: app.filter((r) => r.status === 'skipped').length,
    not_found: app.filter((r) => r.status === 'not_found').length,
    design_mismatch: rows.filter((r) => r.source === 'design' && r.failure_type === 'design_mismatch').length,
    healed: rows.filter((r) => r.analysis?.healing?.healed).length,
  }
}
