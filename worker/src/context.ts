import type { SupabaseClient } from '@supabase/supabase-js'
import type { Llm } from './llm.js'
import type { Mask } from './mask.js'

export interface Credentials {
  username: string
  password: string
}

/** Everything a pipeline stage needs for one run. */
export interface Ctx {
  db: SupabaseClient
  llm: Llm
  mask: Mask
  runId: string
  userId: string
  baseUrl: string
  credentials: Credentials | null
  /** Uploads to artifacts/{userId}/{runId}/{relPath}; returns the storage path. */
  upload(relPath: string, body: Buffer | Uint8Array | string, contentType: string): Promise<string>
  log(message: string): void
  /** Aborted when the tester cancels the run. */
  signal: AbortSignal
  /** Shows the current step on the run page (merged into test_runs.live). */
  live(fields: { message?: string; url?: string; screenshotPath?: string | null }): Promise<void>
}

/** Thrown to end the run as "blocked" (not a crash). */
export class BlockedError extends Error {}
