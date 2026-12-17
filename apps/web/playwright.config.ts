// End-to-end tests of the platform itself. Needs a local Supabase (`npx supabase start` from the repo root)
// and apps/web/.env.local pointing at it (see README "Local development").
import { defineConfig } from '@playwright/test'

export default defineConfig({
  testDir: 'e2e',
  timeout: 60_000,
  use: { baseURL: 'http://localhost:5173', trace: 'retain-on-failure' },
  webServer: { command: 'npm run dev', url: 'http://localhost:5173', reuseExistingServer: true, timeout: 60_000 },
})
