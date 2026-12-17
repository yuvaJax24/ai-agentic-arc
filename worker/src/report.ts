/** Minimal shape of Playwright's JSON reporter output that the worker reads. */
export interface PwAttachment {
  name: string
  contentType: string
  path?: string
  body?: string
}
interface PwResult {
  status: string
  retry: number
  error?: { message?: string; stack?: string }
  errors?: { message?: string }[]
  attachments?: PwAttachment[]
}
interface PwTest {
  projectName: string
  status: 'expected' | 'unexpected' | 'flaky' | 'skipped'
  results: PwResult[]
}
interface PwSpec {
  title: string
  file: string
  tests: PwTest[]
}
interface PwSuite {
  title: string
  file?: string
  specs?: PwSpec[]
  suites?: PwSuite[]
}
export interface PwReport {
  suites?: PwSuite[]
  errors?: { message?: string }[]
}

export interface MappedResult {
  scenarioId: string
  status: 'passed' | 'failed' | 'skipped'
  flaky: boolean
  error: string | null
  file: string
  attachments: PwAttachment[]
}

export const SCENARIO_ID = /^((?:S|TC)-[\w.-]+)(?=\s|$)/

/** Maps a Playwright JSON report to one result per scenario id (taken from the test title prefix). */
export function mapReport(report: PwReport): { results: Map<string, MappedResult>; setupError: string | null; globalErrors: string[] } {
  const results = new Map<string, MappedResult>()
  let setupError: string | null = null

  const walk = (suite: PwSuite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests) {
        const last = test.results.at(-1)
        const error = last?.error?.message ?? last?.errors?.[0]?.message ?? null
        if (test.projectName === 'setup') {
          if (test.status === 'unexpected') setupError = error ?? 'Login setup failed'
          continue
        }
        const id = spec.title.match(SCENARIO_ID)?.[1]
        if (!id) continue
        results.set(id, {
          scenarioId: id,
          status: test.status === 'skipped' ? 'skipped' : test.status === 'unexpected' ? 'failed' : 'passed',
          flaky: test.status === 'flaky',
          error: test.status === 'unexpected' ? error : null,
          file: spec.file,
          attachments: last?.attachments ?? [],
        })
      }
    }
    for (const child of suite.suites ?? []) walk(child)
  }
  for (const s of report.suites ?? []) walk(s)
  return { results, setupError, globalErrors: (report.errors ?? []).map((e) => e.message ?? '').filter(Boolean) }
}
