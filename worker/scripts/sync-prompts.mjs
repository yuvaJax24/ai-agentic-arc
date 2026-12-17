// Copies each agent prompt from docs/prompts/02-qa-agent-prompts.md into src/prompts/<name>.md,
// so the doc stays the single source of truth. Runs before every build.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const doc = readFileSync(path.join(root, '..', 'docs', 'prompts', '02-qa-agent-prompts.md'), 'utf8').replace(/\r\n/g, '\n')
const outDir = path.join(root, 'src', 'prompts')
mkdirSync(outDir, { recursive: true })

const re = /^## [^\n]*`([\w-]+)\.md`[^\n]*\n[\s\S]*?^```text\n([\s\S]*?)^```$/gm
const expected = ['_shared', 'requirements-reader', 'testcase-reader', 'readiness-gate', 'explorer', 'scenario-planner', 'script-generator', 'root-cause-analyst', 'self-healer', 'design-verifier']
const found = []
for (const m of doc.matchAll(re)) {
  writeFileSync(path.join(outDir, `${m[1]}.md`), m[2].trimEnd() + '\n')
  found.push(m[1])
}
const missing = expected.filter((n) => !found.includes(n))
if (missing.length) {
  console.error(`Missing prompts in 02-qa-agent-prompts.md: ${missing.join(', ')}`)
  process.exit(1)
}
console.log(`Synced ${found.length} prompts: ${found.join(', ')}`)
