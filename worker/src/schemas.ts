// Zod schemas for every agent's JSON output (must match docs/prompts/02-qa-agent-prompts.md).
// Only required + nullable fields and no open records: providers' strict JSON modes reject the rest.
import { z } from 'zod'

const str = z.string()
const strs = z.array(z.string())
const kv = z.array(z.object({ key: str, value: str }))
const category = z.enum(['positive', 'negative', 'edge', 'security'])
const tier = z.enum(['sanity', 'regression'])

export const requirementsSchema = z.object({
  features: z.array(
    z.object({
      reqId: str,
      featureName: str,
      description: str,
      acceptanceCriteria: strs,
      expectedBehaviours: strs,
      layers: z.array(z.enum(['ui', 'functionality', 'api', 'security'])),
      rolesMentioned: strs,
      testable: z.boolean(),
      untestableReason: str.nullable(),
    }),
  ),
})
export type Feature = z.infer<typeof requirementsSchema>['features'][number]

export const testCasesSchema = z.object({
  testCases: z.array(
    z.object({
      scenarioId: str,
      reqId: str.nullable(),
      title: str,
      preconditions: strs,
      steps: strs,
      testData: kv,
      expectedResult: str,
      category,
      tier,
      issues: strs,
    }),
  ),
})
export type TestCase = z.infer<typeof testCasesSchema>['testCases'][number]

export const gateSchema = z.object({
  decision: z.enum(['READY', 'NEEDS_CLARIFICATION', 'BLOCKED']),
  summary: str,
  gaps: z.array(z.object({ itemId: str, gap: str, type: str })),
  clarificationQuestions: strs,
  assumptions: strs,
  untestableItems: z.array(z.object({ itemId: str, reason: str })),
  scope: z.object({ inScope: strs, outOfScope: strs }),
  impactedAreas: strs,
  testTypes: strs,
  testData: z.object({ valid: strs, invalid: strs, boundary: strs, specialCharacters: strs, empty: strs }),
  blockingReasons: strs,
})
export type Gate = z.infer<typeof gateSchema>

export const explorerSchema = z.object({
  screenSummary: z.object({
    screenId: str,
    name: str,
    urlPath: str,
    requiresAuth: z.boolean(),
    elements: z.array(z.object({ type: str, locator: str, label: str })),
    forms: z.array(z.object({ name: str, fields: strs, submitLocator: str })),
    observedApis: z.array(z.object({ method: str, path: str, status: z.number() })),
  }),
  nextAction: z.object({
    action: z.enum(['click', 'fill', 'press', 'select', 'check', 'upload', 'navigate', 'back', 'done', 'blocked']),
    targetLocator: str.nullable(),
    value: str.nullable(),
    reason: str,
  }),
  matchedReqIds: strs,
  notes: str,
})
export type ExplorerOutput = z.infer<typeof explorerSchema>
export type ScreenSummary = ExplorerOutput['screenSummary']

export const plannerSchema = z.object({
  scenarios: z.array(
    z.object({
      scenarioId: str,
      source: z.enum(['requirement', 'testcase', 'exploratory']),
      reqId: str.nullable(),
      title: str,
      tier,
      category,
      role: z.enum(['authenticated', 'anonymous']),
      screenIds: strs,
      preconditions: strs,
      steps: strs,
      testData: kv,
      expectedUiResult: str,
      expectedApi: z.object({ method: str, path: str, expectedStatus: z.number() }).nullable(),
    }),
  ),
  notFound: z.array(z.object({ reqId: str, expected: str, likelyScreenId: str.nullable() })),
})
export type Scenario = z.infer<typeof plannerSchema>['scenarios'][number]

export const scriptsSchema = z.object({
  files: z.array(z.object({ path: str, content: str })),
  skippedScenarios: z.array(z.object({ scenarioId: str, reason: str })),
})

export const rcaSchema = z.object({
  category: z.enum(['backend_defect', 'frontend_defect', 'requirement_mismatch', 'script_issue', 'environment_issue', 'test_data_issue']),
  confidence: z.number(),
  needsReview: z.boolean(),
  summary: str,
  expected: str,
  actual: str,
  evidence: strs,
})
export type Rca = z.infer<typeof rcaSchema>

export const healerSchema = z.object({
  healed: z.boolean(),
  filePath: str,
  oldLocator: str,
  newLocator: str,
  updatedFileContent: str,
  prTitle: str,
  prDescription: str,
  reason: str,
})

export const designSchema = z.object({
  checks: z.array(
    z.object({
      checkId: str,
      specItem: str,
      property: str,
      method: z.enum(['computed_style', 'visual']),
      locator: str.nullable(),
      expected: str,
      actual: str.nullable(),
      status: z.enum(['match', 'mismatch', 'not_found']),
      confidence: z.number(),
    }),
  ),
  notes: str,
})
export type DesignCheck = z.infer<typeof designSchema>['checks'][number]

export const customSpecSchema = z.object({
  text: z.string().max(5000).optional(),
  imageFileIds: z.array(z.uuid()).max(5),
})

export const clamp01 = (n: number) => Math.min(1, Math.max(0, Number.isFinite(n) ? n : 0))
