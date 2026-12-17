export type PlannerMode = 'requirements' | 'testcases' | 'both' | 'exploratory'

export interface RunMode {
  readRequirements: boolean
  readTestCases: boolean
  planner: PlannerMode
  gate: boolean
  design: boolean
  label: string
}

/**
 * Decides which agents run (spec section 4 table). `hasRequirement` / `hasTestCases` mean "stored and
 * yielded usable text"; files are ignored entirely while the requirements checkbox is off.
 */
export function resolveRunMode(
  project: { use_requirements: boolean; use_custom: boolean },
  files: { hasRequirement: boolean; hasTestCases: boolean },
): RunMode {
  const readRequirements = project.use_requirements && files.hasRequirement
  const readTestCases = project.use_requirements && files.hasTestCases
  const planner: PlannerMode = readRequirements && readTestCases ? 'both' : readRequirements ? 'requirements' : readTestCases ? 'testcases' : 'exploratory'
  const design = project.use_custom
  const base = { both: 'Requirements + test cases', requirements: 'Requirements', testcases: 'Test cases', exploratory: 'Exploratory smoke test' }[planner]
  return {
    readRequirements,
    readTestCases,
    planner,
    gate: planner !== 'exploratory',
    design,
    label: design ? `${base} + design check` : base,
  }
}
