// Script generation, root-cause analysis and self-healing stages.
import path from 'node:path'
import type { Ctx } from './context.js'
import { assertionsUnchanged, findForbiddenCode, isAllowedGeneratedPath, lineDiff } from './guards.js'
import type { Image } from './llm.js'
import { mapReport, type MappedResult } from './report.js'
import { clamp01, healerSchema, rcaSchema, scriptsSchema, type Rca, type Scenario } from './schemas.js'
import { existsWs, listSuite, readAttachment, readWs, runTests, specsImporting, typecheck, writeGenerated, writeWs } from './workspace.js'
import { rmSync } from 'node:fs'

const FIX_ROUNDS = 2

/**
 * Generates the suite, then up to 2 compile-fix rounds. Specs that still don't compile (or import a page
 * object that doesn't) are deleted; their scenarios end up "skipped" with the returned reason.
 */
export async function generateScripts(ctx: Ctx, dir: string, scenarios: Scenario[], applicationMap: unknown): Promise<Map<string, string>> {
  const skipped = new Map<string, string>()
  const base = { scenarios, applicationMap, credentialsProvided: !!ctx.credentials }
  const out = await ctx.llm.call('script-generator', scriptsSchema, { ...base, compilerErrors: [], previousFiles: [] })
  for (const s of out.skippedScenarios) skipped.set(s.scenarioId, s.reason)
  const first = writeGenerated(dir, out.files)
  for (const r of first.rejected) ctx.log(`rejected ${r.path}: ${r.reasons.join(', ')}`)
  const rejectedNote = first.rejected.map((r) => `${r.path} was rejected (${r.reasons.join(', ')}); rewrite it without that.`)

  let errors = await typecheck(ctx, dir)
  for (let round = 0; round < FIX_ROUNDS && (errors.size > 0 || (round === 0 && rejectedNote.length > 0)); round++) {
    const compilerErrors = [...rejectedNote.splice(0), ...[...errors.values()].flat()].slice(0, 80)
    const previousFiles = [...errors.keys()].filter((f) => existsWs(dir, f)).map((f) => ({ path: f, content: readWs(dir, f) }))
    const fix = await ctx.llm.call('script-generator', scriptsSchema, { ...base, compilerErrors, previousFiles })
    const res = writeGenerated(dir, fix.files)
    for (const r of res.rejected) ctx.log(`rejected ${r.path}: ${r.reasons.join(', ')}`)
    errors = await typecheck(ctx, dir)
  }

  // Drop whatever still fails to compile so the rest of the suite can run.
  for (const file of errors.keys()) {
    const specs = file.startsWith('tests/') ? [file] : specsImporting(dir, file)
    for (const spec of specs) {
      if (!existsWs(dir, spec)) continue
      for (const m of readWs(dir, spec).matchAll(/\btest\(\s*['"`]((?:S|TC)-[\w.-]+)/g)) skipped.set(m[1], `Script did not compile: ${errors.get(file)?.[0] ?? file}`)
      rmSync(path.join(dir, spec), { force: true })
    }
  }
  ctx.log(`suite: ${listSuite(dir).length} files, ${skipped.size} scenarios skipped`)
  return skipped
}

const attachment = (r: MappedResult, name: string) => r.attachments.find((a) => a.name === name)
const textAttachment = (r: MappedResult, name: string) => readAttachment(attachment(r, name))?.toString('utf8') ?? ''

/** Root-Cause Analyst for one failed test. */
export async function analyzeFailure(ctx: Ctx, scenario: Scenario, requirementText: string[], r: MappedResult): Promise<Rca> {
  const screenshot = readAttachment(attachment(r, 'screenshot'))
  const images: Image[] = screenshot ? [{ data: screenshot, mediaType: 'image/png' }] : []
  const parse = (s: string) => {
    try {
      return JSON.parse(s) as unknown
    } catch {
      return []
    }
  }
  const out = await ctx.llm.call(
    'root-cause-analyst',
    rcaSchema,
    {
      scenario: { id: scenario.scenarioId, reqId: scenario.reqId, title: scenario.title, steps: scenario.steps, expectedUiResult: scenario.expectedUiResult, expectedApi: scenario.expectedApi, tier: scenario.tier },
      requirementText,
      failure: { error: (r.error ?? '').slice(0, 4000), retryOutcome: r.flaky ? 'passed on retry' : 'failed twice' },
      consoleErrors: parse(textAttachment(r, 'console-errors')),
      failedResponses: parse(textAttachment(r, 'failed-responses')),
    },
    images,
  )
  return { ...out, confidence: clamp01(out.confidence), needsReview: out.needsReview || clamp01(out.confidence) < 0.7 }
}

export interface Healing {
  healed: boolean
  filePath?: string
  oldLocator?: string
  newLocator?: string
  prTitle?: string
  prDescription?: string
  diff?: string
  reason?: string
}

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** Locates the spec file of a mapped result (report paths are relative to testDir). */
function specPath(dir: string, file: string): string | null {
  const f = file.replace(/\\/g, '/')
  for (const c of [f, `tests/${f}`]) if (existsWs(dir, c)) return c
  return null
}

/**
 * Self-Healer for one script_issue failure: apply the fix only if it passes the guards and keeps every
 * assertion, then re-run just that test. A fix that doesn't make the re-run pass is reverted.
 */
export async function healFailure(ctx: Ctx, dir: string, scenarioId: string, r: MappedResult, rca: Rca): Promise<Healing> {
  const spec = specPath(dir, r.file)
  if (!spec) return { healed: false, reason: 'Spec file not found in the workspace.' }
  const specContent = readWs(dir, spec)
  const pageObjects = [...specContent.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)]
    .map((m) => path.posix.normalize(path.posix.join(path.posix.dirname(spec), m[1])))
    .map((p) => (p.endsWith('.ts') ? p : `${p}.ts`))
    .filter((p) => p.startsWith('pages/') && existsWs(dir, p))

  const out = await ctx.llm.call('self-healer', healerSchema, {
    failingSpec: { path: spec, content: specContent },
    pageObjects: pageObjects.map((p) => ({ path: p, content: readWs(dir, p) })),
    error: (r.error ?? '').slice(0, 4000),
    ariaSnapshot: textAttachment(r, 'aria-snapshot'),
    rcaSummary: rca.summary,
  })
  const record = { filePath: out.filePath, oldLocator: out.oldLocator, newLocator: out.newLocator, prTitle: out.prTitle, prDescription: out.prDescription }
  if (!out.healed) return { healed: false, reason: out.reason }

  if (![spec, ...pageObjects].includes(out.filePath) || !isAllowedGeneratedPath(out.filePath)) {
    return { ...record, healed: false, reason: `Rejected: ${out.filePath} is not the failing spec or one of its page objects.` }
  }
  const problems = findForbiddenCode(out.filePath, out.updatedFileContent)
  if (problems.length) return { ...record, healed: false, reason: `Rejected: ${problems.join(', ')}.` }
  const before = readWs(dir, out.filePath)
  if (!assertionsUnchanged(before, out.updatedFileContent)) return { ...record, healed: false, reason: 'Rejected: the fix changed an assertion.' }

  const diff = lineDiff(before, out.updatedFileContent)
  writeWs(dir, out.filePath, out.updatedFileContent)
  const errors = await typecheck(ctx, dir)
  if (errors.size > 0) {
    writeWs(dir, out.filePath, before)
    return { ...record, diff, healed: false, reason: `Rejected: the fix does not compile (${[...errors.values()].flat()[0]}).` }
  }

  const report = await runTests(ctx, dir, { grep: `${escapeRegex(scenarioId)}(\\s|$)`, resultsFile: `results-heal-${scenarioId.replace(/[^\w-]/g, '_')}.json` })
  const rerun = mapReport(report).results.get(scenarioId)
  if (rerun?.status === 'passed') return { ...record, diff, healed: true }
  writeWs(dir, out.filePath, before)
  return { ...record, diff, healed: false, reason: `Re-run still failed: ${ctx.mask(rerun?.error ?? 'no result').split('\n')[0].slice(0, 300)}` }
}
