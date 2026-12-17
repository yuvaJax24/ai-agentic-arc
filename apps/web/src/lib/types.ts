export type Provider = 'anthropic' | 'openai' | 'google'

export interface Profile {
  id: string
  llm_provider: Provider | null
  llm_model: string | null
  llm_key_last4: string | null
}

export type FileKind = 'requirement' | 'testcase' | 'design_image'

export interface FileRow {
  id: string
  project_id: string
  kind: FileKind
  storage_path: string
  original_name: string
  mime_type: string
  size_bytes: number
}

export interface CustomSpec {
  text?: string
  imageFileIds: string[]
}

export interface CustomRow {
  id: string
  spec: CustomSpec
}

export interface ProjectRow {
  id: string
  name: string
  app_url: string | null
  app_username: string | null
  app_password_secret_id: string | null
  use_requirements: boolean
  use_custom: boolean
  requirement_file_id: string | null
  testcase_file_id: string | null
  custom_id: string | null
  non_production_confirmed: boolean
  created_at: string
}

export type RunStatus = 'queued' | 'running' | 'completed' | 'blocked' | 'failed' | 'cancelled'

export interface RunTotals {
  passed: number
  failed: number
  skipped: number
  not_found: number
  design_mismatch: number
  healed: number
}

export interface GateOutput {
  decision: 'READY' | 'NEEDS_CLARIFICATION' | 'BLOCKED'
  summary: string
  clarificationQuestions: string[]
  assumptions: string[]
  untestableItems: { itemId: string; reason: string }[]
  blockingReasons: string[]
}

export interface RunRow {
  id: string
  project_id: string
  status: RunStatus
  stage: string
  mode: { label?: string; provider?: string; model?: string; notes?: string[] } | null
  gate: GateOutput | null
  totals: RunTotals | null
  error: string | null
  github_run_url: string | null
  live: { message?: string; url?: string; screenshotPath?: string | null; at?: string } | null
  cancel_requested?: boolean
  created_at: string
  started_at: string | null
  finished_at: string | null
}

export type ResultStatus = 'pending' | 'passed' | 'failed' | 'skipped' | 'not_found'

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

export interface ResultAnalysis {
  summary?: string
  expected?: string
  actual?: string
  evidence?: string[]
  category?: string
  flaky?: boolean
  healing?: Healing
  property?: string
  screenId?: string
}

export interface ResultRow {
  id: string
  run_id: string
  scenario_id: string
  req_id: string | null
  source: 'requirement' | 'testcase' | 'exploratory' | 'design'
  title: string
  category: string | null
  tier: string | null
  preconditions: string[] | null
  steps: string[] | null
  expected: string | null
  actual: string | null
  status: ResultStatus
  failure_type: string | null
  analysis: ResultAnalysis | null
  confidence: number | null
  needs_review: boolean
  screenshot_path: string | null
  trace_path: string | null
}

export const STAGES = [
  'queued',
  'preflight',
  'reading_inputs',
  'readiness_gate',
  'exploring',
  'planning',
  'generating_scripts',
  'executing',
  'analyzing',
  'healing',
  'design_check',
  'finalizing',
] as const
