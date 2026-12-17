import { expect, test } from '@playwright/test'

// Local Supabase has email confirmation off (supabase/config.toml), so sign-up logs straight in.
test('sign up → LLM settings → project form rules', async ({ page }) => {
  const email = `qa+${Date.now()}@example.com`

  await page.goto('/signup')
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password').fill('Password123!')
  await page.getByRole('button', { name: 'Sign up' }).click()

  // no LLM settings yet → forced to the settings page
  await expect(page).toHaveURL(/\/settings\/llm$/)
  await page.getByLabel('API key').fill('sk-test-not-a-real-key-123')
  await page.getByRole('button', { name: 'Save and continue' }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  await expect(page.getByText('No projects yet')).toBeVisible()

  await page.getByRole('link', { name: 'New project' }).first().click()
  const start = page.getByRole('button', { name: 'Start' })
  await expect(start).toBeDisabled()

  await page.getByLabel('Project name *').fill('Demo app')
  await expect(start).toBeDisabled() // URL still missing
  await page.getByLabel('Application URL *').fill('not a url')
  await expect(start).toBeDisabled()
  await page.getByLabel('Application URL *').fill('https://demo.playwright.dev/todomvc/')
  await expect(start).toBeEnabled()

  // AI + requirements ticked without any file → inline error, nothing saved
  await page.getByLabel('AI testing + requirements / test cases').check()
  await page.getByLabel('This is a non-production environment').check()
  await start.click()
  await expect(page.getByText('Upload a requirement document or a test case file, or untick this option')).toBeVisible()
  await expect(page).toHaveURL(/\/projects\/new$/)

  // name cleared again → Start disabled
  await page.getByLabel('Project name *').fill('')
  await expect(start).toBeDisabled()
})
