// Fixed config for AI-generated suites. Not generated; the Script Generator only writes pages/, tests/, data/.
import { existsSync } from 'node:fs'
import { defineConfig } from '@playwright/test'

const hasAuth = !!process.env.TEST_USERNAME && existsSync('tests/auth.setup.ts')

export default defineConfig({
  testDir: 'tests',
  outputDir: 'test-results',
  retries: 1,
  workers: 2,
  timeout: 60_000,
  globalTimeout: 30 * 60_000,
  reporter: [['json', { outputFile: process.env.RESULTS_FILE ?? 'results.json' }]],
  use: {
    baseURL: process.env.BASE_URL,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    actionTimeout: 15_000,
    navigationTimeout: 30_000,
  },
  projects: [
    ...(hasAuth ? [{ name: 'setup', testMatch: /auth\.setup\.ts$/ }] : []),
    {
      name: 'authenticated',
      testMatch: /(?<!\.anon)\.spec\.ts$/,
      dependencies: hasAuth ? ['setup'] : [],
      use: hasAuth ? { storageState: '.auth/user.json' } : {},
    },
    { name: 'anonymous', testMatch: /\.anon\.spec\.ts$/ },
  ],
})
