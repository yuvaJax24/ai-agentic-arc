import { spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { Ctx } from './context.js'
import { findForbiddenCode, isAllowedGeneratedPath } from './guards.js'
import type { PwAttachment, PwReport } from './report.js'

export const WORKER_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const TEMPLATE = path.join(WORKER_ROOT, 'template')
const TSC = path.join(WORKER_ROOT, 'node_modules', 'typescript', 'bin', 'tsc')
const PLAYWRIGHT = path.join(WORKER_ROOT, 'node_modules', '@playwright', 'test', 'cli.js')

/** Fresh copy of worker/template in worker/.runs/<runId> (inside worker so node_modules resolve). */
export function createWorkspace(runId: string): string {
  const dir = path.join(WORKER_ROOT, '.runs', runId)
  rmSync(dir, { recursive: true, force: true })
  cpSync(TEMPLATE, dir, { recursive: true })
  for (const d of ['pages', 'tests', 'data']) mkdirSync(path.join(dir, d), { recursive: true })
  return dir
}

export function removeWorkspace(dir: string) {
  rmSync(dir, { recursive: true, force: true })
}

/**
 * Environment for generated code: only what tests need. Never the service-role key or the LLM key,
 * because generated code is shaped by text from the app under test (prompt injection).
 */
function cleanEnv(ctx: Ctx, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const keep = ['PATH', 'Path', 'HOME', 'USERPROFILE', 'SYSTEMROOT', 'SystemRoot', 'TEMP', 'TMP', 'LOCALAPPDATA', 'PLAYWRIGHT_BROWSERS_PATH', 'CI']
  const env: NodeJS.ProcessEnv = {}
  for (const k of keep) if (process.env[k]) env[k] = process.env[k]
  env.BASE_URL = ctx.baseUrl
  if (ctx.credentials) {
    env.TEST_USERNAME = ctx.credentials.username
    env.TEST_PASSWORD = ctx.credentials.password
  }
  return { ...env, ...extra }
}

function run(args: string[], cwd: string, env: NodeJS.ProcessEnv, timeoutMs: number, signal?: AbortSignal): Promise<{ code: number | null; output: string }> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] })
    // SIGINT, not SIGKILL: Playwright stops gracefully and still writes the report for finished tests.
    if (signal?.aborted) child.kill('SIGINT')
    else signal?.addEventListener('abort', () => child.kill('SIGINT'), { once: true })
    let output = ''
    const onData = (d: Buffer) => {
      output += d.toString()
      if (output.length > 200_000) output = output.slice(-100_000)
    }
    child.stdout.on('data', onData)
    child.stderr.on('data', onData)
    const timer = setTimeout(() => child.kill('SIGKILL'), timeoutMs)
    child.on('close', (code) => {
      clearTimeout(timer)
      resolve({ code, output })
    })
  })
}

export interface WriteResult {
  written: string[]
  rejected: { path: string; reasons: string[] }[]
}

/** Writes generated files after the path and code guards; rejected files are never written. */
export function writeGenerated(dir: string, files: { path: string; content: string }[]): WriteResult {
  const result: WriteResult = { written: [], rejected: [] }
  for (const f of files) {
    if (!isAllowedGeneratedPath(f.path)) {
      result.rejected.push({ path: f.path, reasons: ['path not allowed'] })
      continue
    }
    const reasons = f.path.endsWith('.ts') ? findForbiddenCode(f.path, f.content) : []
    if (f.path.endsWith('.json')) {
      try {
        JSON.parse(f.content)
      } catch {
        reasons.push('invalid JSON')
      }
    }
    if (reasons.length) {
      result.rejected.push({ path: f.path, reasons })
      continue
    }
    const target = path.join(dir, f.path)
    mkdirSync(path.dirname(target), { recursive: true })
    writeFileSync(target, f.content)
    result.written.push(f.path)
  }
  return result
}

/** Runs tsc --noEmit; returns errors grouped by workspace-relative file. */
export async function typecheck(ctx: Ctx, dir: string): Promise<Map<string, string[]>> {
  const { output } = await run([TSC, '-p', 'tsconfig.json', '--noEmit', '--pretty', 'false'], dir, cleanEnv(ctx), 120_000)
  const errors = new Map<string, string[]>()
  for (const line of output.split('\n')) {
    const m = line.match(/^([^\s(:]+\.ts)[(:]\d+/)
    if (!m) continue
    const file = m[1].replace(/\\/g, '/')
    errors.set(file, [...(errors.get(file) ?? []), line.trim()])
  }
  return errors
}

export const readWs = (dir: string, rel: string) => readFileSync(path.join(dir, rel), 'utf8')
export const writeWs = (dir: string, rel: string, content: string) => writeFileSync(path.join(dir, rel), content)
export const existsWs = (dir: string, rel: string) => existsSync(path.join(dir, rel))

/** Files under pages/, tests/, data/ (workspace-relative, forward slashes). */
export function listSuite(dir: string): string[] {
  const out: string[] = []
  const walk = (rel: string) => {
    const abs = path.join(dir, rel)
    if (!existsSync(abs)) return
    for (const name of readdirSync(abs)) {
      const r = `${rel}/${name}`
      if (statSync(path.join(dir, r)).isDirectory()) walk(r)
      else out.push(r)
    }
  }
  for (const d of ['pages', 'tests', 'data']) walk(d)
  return out
}

/** Spec files that import a given page/data file. */
export function specsImporting(dir: string, target: string): string[] {
  return listSuite(dir).filter((spec) => {
    if (!spec.startsWith('tests/')) return false
    const content = readWs(dir, spec)
    return [...content.matchAll(/from\s+['"](\.\.?\/[^'"]+)['"]/g)].some((m) => {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(spec), m[1]))
      return resolved === target || `${resolved}.ts` === target
    })
  })
}

/** Runs the generated suite with the Playwright CLI; returns the parsed JSON report. */
export async function runTests(ctx: Ctx, dir: string, opts: { grep?: string; resultsFile?: string } = {}): Promise<PwReport> {
  const resultsFile = opts.resultsFile ?? 'results.json'
  rmSync(path.join(dir, resultsFile), { force: true })
  const args = [PLAYWRIGHT, 'test', '--config', 'playwright.config.ts']
  if (opts.grep) args.push('--grep', opts.grep)
  const { output } = await run(args, dir, cleanEnv(ctx, { RESULTS_FILE: resultsFile }), 32 * 60_000, ctx.signal)
  const file = path.join(dir, resultsFile)
  if (!existsSync(file)) throw new Error(`Playwright produced no report: ${ctx.mask(output).slice(-1500)}`)
  return JSON.parse(readFileSync(file, 'utf8')) as PwReport
}

/** Reads a Playwright attachment (file path or inline base64 body). */
export function readAttachment(a: PwAttachment | undefined): Buffer | null {
  if (!a) return null
  if (a.path && existsSync(a.path)) return readFileSync(a.path)
  if (a.body) return Buffer.from(a.body, 'base64')
  return null
}

/** Uploads the generated suite so the tester can download and review it. */
export async function uploadSuite(ctx: Ctx, dir: string) {
  for (const rel of listSuite(dir)) await ctx.upload(`suite/${rel}`, readWs(dir, rel), 'text/plain')
}
