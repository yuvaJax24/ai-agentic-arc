// Entry point: node dist/run.js <run_id>
import { adminClient } from './db.js'
import { runPipeline } from './pipeline.js'

const runId = process.argv[2]
if (!runId || !/^[0-9a-f-]{36}$/i.test(runId)) {
  console.error('Usage: node dist/run.js <run_id (uuid)>')
  process.exit(2)
}

runPipeline(adminClient(), runId).then(
  () => process.exit(0),
  () => process.exit(1), // already recorded on the run and logged (masked)
)
