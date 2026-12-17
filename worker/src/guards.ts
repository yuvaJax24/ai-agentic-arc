import path from 'node:path'

const ALLOWED_DIRS = ['pages/', 'tests/', 'data/']

/** Generated files may only live under pages/, tests/ or data/ as .ts or .json, with safe names. */
export function isAllowedGeneratedPath(p: string): boolean {
  if (!p || p.includes('\\') || p.includes('\0') || path.posix.isAbsolute(p) || /^[a-zA-Z]:/.test(p)) return false
  const norm = path.posix.normalize(p)
  if (norm !== p || norm.split('/').includes('..')) return false
  if (!ALLOWED_DIRS.some((d) => norm.startsWith(d))) return false
  if (!/\.(ts|json)$/.test(norm)) return false
  return norm.split('/').every((seg) => /^[\w.-]+$/.test(seg) && seg !== '.')
}

const ALLOWED_ENV = new Set(['TEST_USERNAME', 'TEST_PASSWORD', 'BASE_URL'])
const FORBIDDEN: [RegExp, string][] = [
  [/child_process/, 'child_process'],
  [/\brequire\s*\(/, 'require('],
  [/\beval\s*\(/, 'eval('],
  [/\bnew\s+Function\b/, 'new Function'],
  [/\bimport\s*\(/, 'dynamic import()'],
  [/\bfetch\s*\(/, 'fetch('],
  [/XMLHttpRequest|WebSocket/, 'raw network access'],
  [/\bglobalThis\b|\bprocess\s*\[/, 'global access'],
]

/**
 * Returns the reasons a generated file must be rejected (empty = allowed). Imports are limited to
 * @playwright/test and relative files that stay inside the generated workspace.
 */
export function findForbiddenCode(filePath: string, content: string): string[] {
  const problems: string[] = []
  for (const [re, label] of FORBIDDEN) if (re.test(content)) problems.push(`uses ${label}`)

  for (const m of content.matchAll(/process\.env\.([A-Za-z_][\w]*)|process\.env\[/g)) {
    if (!m[1] || !ALLOWED_ENV.has(m[1])) problems.push(`reads process.env${m[1] ? `.${m[1]}` : '[...]'}`)
  }

  const specifiers = [...content.matchAll(/\b(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\sfrom\s+)?['"]([^'"]+)['"]/g)].map((m) => m[1])
  for (const spec of specifiers) {
    if (spec === '@playwright/test') continue
    if (spec.startsWith('./') || spec.startsWith('../')) {
      const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(filePath), spec))
      if (resolved.startsWith('..') || path.posix.isAbsolute(resolved)) problems.push(`imports outside the workspace: ${spec}`)
      continue
    }
    problems.push(`imports ${spec}`)
  }
  return [...new Set(problems)]
}

const assertionLines = (content: string) =>
  content
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.includes('expect('))
    .sort()

/** True when the healed file keeps every assertion line exactly (the Self-Healer may not touch them). */
export function assertionsUnchanged(before: string, after: string): boolean {
  const a = assertionLines(before)
  const b = assertionLines(after)
  return a.length === b.length && a.every((l, i) => l === b[i])
}

/** Small line diff for the report: lines only in `before` get "-", lines only in `after` get "+". */
export function lineDiff(before: string, after: string): string {
  const count = (lines: string[]) => lines.reduce((m, l) => m.set(l, (m.get(l) ?? 0) + 1), new Map<string, number>())
  const a = before.split('\n')
  const b = after.split('\n')
  const inB = count(b)
  const inA = count(a)
  const removed = a.filter((l) => {
    const n = inB.get(l) ?? 0
    if (n > 0) inB.set(l, n - 1)
    return n === 0
  })
  const added = b.filter((l) => {
    const n = inA.get(l) ?? 0
    if (n > 0) inA.set(l, n - 1)
    return n === 0
  })
  return [...removed.map((l) => `- ${l}`), ...added.map((l) => `+ ${l}`)].join('\n')
}
