import { describe, expect, it } from 'vitest'
import { assertionsUnchanged, findForbiddenCode, isAllowedGeneratedPath, lineDiff } from './guards.js'
import { parseLocator } from './locator.js'
import { createMasker, maskDeep } from './mask.js'
import { resolveRunMode } from './mode.js'
import { mapReport, type PwReport } from './report.js'
import { screenSignature } from './signature.js'

describe('resolveRunMode (spec section 4 table)', () => {
  const run = (useReq: boolean, useCustom: boolean, hasRequirement: boolean, hasTestCases: boolean) =>
    resolveRunMode({ use_requirements: useReq, use_custom: useCustom }, { hasRequirement, hasTestCases })

  it('both boxes off → exploratory, files ignored', () => {
    for (const [r, t] of [[false, false], [true, false], [false, true], [true, true]] as const) {
      const m = run(false, false, r, t)
      expect(m).toMatchObject({ planner: 'exploratory', readRequirements: false, readTestCases: false, gate: false, design: false })
    }
  })
  it('requirements on + BRD only → requirements', () => {
    expect(run(true, false, true, false)).toMatchObject({ planner: 'requirements', readRequirements: true, readTestCases: false, gate: true })
  })
  it('requirements on + test cases only → testcases', () => {
    expect(run(true, false, false, true)).toMatchObject({ planner: 'testcases', readRequirements: false, readTestCases: true, gate: true })
  })
  it('requirements on + both files → both', () => {
    expect(run(true, false, true, true)).toMatchObject({ planner: 'both', readRequirements: true, readTestCases: true })
  })
  it('custom on → design check in addition, whatever else runs', () => {
    expect(run(false, true, false, false)).toMatchObject({ planner: 'exploratory', design: true })
    expect(run(true, true, true, false)).toMatchObject({ planner: 'requirements', design: true })
    expect(run(true, true, true, true).label).toBe('Requirements + test cases + design check')
  })
  it('requirements on but no usable text → exploratory without gate', () => {
    expect(run(true, false, false, false)).toMatchObject({ planner: 'exploratory', gate: false })
  })
})

describe('mask', () => {
  const mask = createMasker({ password: 'S3cr3t!pw', apiKey: 'sk-ant-1234567890', username: 'qa.user@example.com' })
  it('replaces secrets and turns the username into a placeholder', () => {
    expect(mask('login qa.user@example.com / S3cr3t!pw with sk-ant-1234567890')).toBe('login {{APP_USERNAME}} / *** with ***')
  })
  it('masks auth headers and bearer tokens', () => {
    expect(mask('Authorization: Bearer abc.def.ghi123')).toBe('Authorization: ***')
    expect(mask('{"cookie":"sid=123"}')).toBe('{"cookie":"***"}')
    expect(mask('token Bearer abcdefghijkl')).toBe('token Bearer ***')
  })
  it('does not mask very short usernames', () => {
    expect(createMasker({ username: 'qa' })('qa team')).toBe('qa team')
  })
  it('masks nested values', () => {
    expect(maskDeep({ a: ['S3cr3t!pw', 1], b: { c: 'x S3cr3t!pw' } }, mask)).toEqual({ a: ['***', 1], b: { c: 'x ***' } })
  })
})

describe('guards', () => {
  it('allows only safe paths under pages/, tests/, data/', () => {
    expect(isAllowedGeneratedPath('pages/login.page.ts')).toBe(true)
    expect(isAllowedGeneratedPath('tests/login.anon.spec.ts')).toBe(true)
    expect(isAllowedGeneratedPath('data/users.json')).toBe(true)
    for (const bad of ['../x.ts', 'tests/../../x.ts', '/etc/passwd', 'C:/x.ts', 'tests\\x.ts', 'src/x.ts', 'tests/x.js', 'playwright.config.ts', 'tests/./x.ts', 'tests/a b.ts']) {
      expect(isAllowedGeneratedPath(bad), bad).toBe(false)
    }
  })
  it('accepts clean generated code', () => {
    const ok = `import { test, expect } from '../fixtures'\nimport type { Page } from '@playwright/test'\nimport { LoginPage } from '../pages/login.page'\nimport data from '../data/login.json'\nconst u = process.env.TEST_USERNAME ?? ''`
    expect(findForbiddenCode('tests/login.spec.ts', ok)).toEqual([])
  })
  it('rejects dangerous code', () => {
    const cases: [string, string][] = [
      [`import fs from 'fs'`, 'imports fs'],
      [`import { exec } from 'node:child_process'`, 'uses child_process'],
      [`const x = require('os')`, 'uses require('],
      [`eval('1')`, 'uses eval('],
      [`new Function('return 1')`, 'uses new Function'],
      [`await import('./x')`, 'uses dynamic import()'],
      [`await fetch('https://evil.test')`, 'uses fetch('],
      [`process.env.SUPABASE_SERVICE_ROLE_KEY`, 'reads process.env.SUPABASE_SERVICE_ROLE_KEY'],
      [`process.env['X']`, 'reads process.env[...]'],
      [`import x from '../../../src/db'`, 'imports outside the workspace: ../../../src/db'],
      [`export * from 'os'`, 'imports os'],
    ]
    for (const [code, problem] of cases) expect(findForbiddenCode('tests/a.spec.ts', code), code).toContain(problem)
  })
  it('detects changed assertions and builds a diff', () => {
    const before = `await page.getByRole('button', { name: 'Save' }).click()\nawait expect(page).toHaveURL('/done')`
    const healed = before.replace("'Save'", "'Save changes'")
    expect(assertionsUnchanged(before, healed)).toBe(true)
    expect(assertionsUnchanged(before, before.replace("'/done'", "'/'"))).toBe(false)
    expect(assertionsUnchanged(before, before.replace(/await expect.*$/m, ''))).toBe(false)
    expect(lineDiff(before, healed)).toBe(`- await page.getByRole('button', { name: 'Save' }).click()\n+ await page.getByRole('button', { name: 'Save changes' }).click()`)
  })
})

describe('screenSignature', () => {
  const aria = `- banner:\n  - link "Home"\n  - button "Log out"\n- heading "Orders (12)" [level=1]\n- text: Updated 10:42\n- row "Order 991"`
  it('ignores data rows, plain text and numbers', () => {
    const later = aria.replace('(12)', '(13)').replace('10:42', '10:43').replace('Order 991', 'Order 992')
    expect(screenSignature('https://app.test/orders/', aria)).toBe(screenSignature('https://app.test/orders?page=2', later))
  })
  it('changes with path or structure', () => {
    const s = screenSignature('https://app.test/orders', aria)
    expect(screenSignature('https://app.test/users', aria)).not.toBe(s)
    expect(screenSignature('https://app.test/orders', aria + '\n- button "Export"')).not.toBe(s)
  })
})

describe('parseLocator', () => {
  it('parses supported locators', () => {
    expect(parseLocator(`getByTestId('save-btn')`)).toEqual({ kind: 'testid', value: 'save-btn' })
    expect(parseLocator(`page.getByRole('button', { name: 'Save' })`)).toEqual({ kind: 'role', role: 'button', name: 'Save', exact: undefined })
    expect(parseLocator(`getByRole("link", { name: "Sign in", exact: true })`)).toEqual({ kind: 'role', role: 'link', name: 'Sign in', exact: true })
    expect(parseLocator(`getByRole('navigation')`)).toEqual({ kind: 'role', role: 'navigation', name: undefined, exact: undefined })
    expect(parseLocator(`getByLabel('Email')`)).toEqual({ kind: 'label', value: 'Email', exact: undefined })
    expect(parseLocator(`getByPlaceholder('Search', { exact: true })`)).toEqual({ kind: 'placeholder', value: 'Search', exact: true })
    expect(parseLocator(`getByText('It\\'s here').first()`)).toEqual({ kind: 'text', value: "It's here", exact: undefined })
    expect(parseLocator(`#main button.primary`)).toEqual({ kind: 'css', value: '#main button.primary' })
  })
  it('rejects code that is not a locator', () => {
    expect(parseLocator(`evaluate(() => fetch('x'))`)).toBeNull()
    expect(parseLocator(`getByRole('button', { name: x })`)).toBeNull()
    expect(parseLocator('')).toBeNull()
  })
})

describe('mapReport', () => {
  const report: PwReport = {
    suites: [
      { title: 'auth.setup.ts', specs: [{ title: 'authenticate', file: 'tests/auth.setup.ts', tests: [{ projectName: 'setup', status: 'expected', results: [{ status: 'passed', retry: 0 }] }] }] },
      {
        title: 'login.spec.ts',
        suites: [
          {
            title: 'Login',
            specs: [
              { title: 'S-01 logs in', file: 'tests/login.spec.ts', tests: [{ projectName: 'authenticated', status: 'expected', results: [{ status: 'passed', retry: 0 }] }] },
              {
                title: 'S-02 rejects empty email',
                file: 'tests/login.spec.ts',
                tests: [
                  {
                    projectName: 'authenticated',
                    status: 'unexpected',
                    results: [
                      { status: 'failed', retry: 0, error: { message: 'first' } },
                      { status: 'failed', retry: 1, error: { message: 'Timeout 15000ms waiting for getByRole' }, attachments: [{ name: 'screenshot', contentType: 'image/png', path: '/tmp/s.png' }] },
                    ],
                  },
                ],
              },
              { title: 'TC-7 flaky one', file: 'tests/login.spec.ts', tests: [{ projectName: 'authenticated', status: 'flaky', results: [{ status: 'failed', retry: 0 }, { status: 'passed', retry: 1 }] }] },
              { title: 'TC-08 skipped', file: 'tests/login.spec.ts', tests: [{ projectName: 'anonymous', status: 'skipped', results: [] }] },
              { title: 'no id here', file: 'tests/login.spec.ts', tests: [{ projectName: 'authenticated', status: 'expected', results: [] }] },
            ],
          },
        ],
      },
    ],
  }
  it('maps tests to scenarios by title prefix', () => {
    const { results, setupError } = mapReport(report)
    expect(setupError).toBeNull()
    expect([...results.keys()]).toEqual(['S-01', 'S-02', 'TC-7', 'TC-08'])
    expect(results.get('S-01')).toMatchObject({ status: 'passed', flaky: false, error: null })
    expect(results.get('S-02')).toMatchObject({ status: 'failed', error: 'Timeout 15000ms waiting for getByRole', attachments: [{ name: 'screenshot' }] })
    expect(results.get('TC-7')).toMatchObject({ status: 'passed', flaky: true })
    expect(results.get('TC-08')?.status).toBe('skipped')
  })
  it('reports a failed login setup', () => {
    const failing: PwReport = { suites: [{ title: 'a', specs: [{ title: 'authenticate', file: 'x', tests: [{ projectName: 'setup', status: 'unexpected', results: [{ status: 'failed', retry: 0, error: { message: 'bad password' } }] }] }] }] }
    expect(mapReport(failing).setupError).toBe('bad password')
  })
})
