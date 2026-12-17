// Fixed fixtures for AI-generated suites: collects evidence for the Root-Cause Analyst and Self-Healer.
import { test as base, expect } from '@playwright/test'

interface FailedResponse {
  method: string
  path: string
  status: number
  bodySnippet: string
}

export const test = base.extend<{ qaEvidence: void }>({
  qaEvidence: [
    async ({ page }, use, testInfo) => {
      const consoleErrors: string[] = []
      const failed: Promise<FailedResponse>[] = []
      page.on('console', (m) => {
        if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 500))
      })
      page.on('pageerror', (e) => consoleErrors.push(String(e).slice(0, 500)))
      page.on('response', (r) => {
        if (r.status() < 400) return
        failed.push(
          r
            .text()
            .catch(() => '')
            .then((body) => ({ method: r.request().method(), path: new URL(r.url()).pathname, status: r.status(), bodySnippet: body.slice(0, 500) })),
        )
      })

      await use()

      if (testInfo.status !== testInfo.expectedStatus) {
        const responses = (await Promise.allSettled(failed)).flatMap((s) => (s.status === 'fulfilled' ? [s.value] : []))
        await testInfo.attach('console-errors', { body: JSON.stringify(consoleErrors.slice(-30)), contentType: 'application/json' })
        await testInfo.attach('failed-responses', { body: JSON.stringify(responses.slice(-30)), contentType: 'application/json' })
        const aria = await page.locator('body').ariaSnapshot({ timeout: 5_000 }).catch(() => '')
        await testInfo.attach('aria-snapshot', { body: aria.slice(0, 15_000), contentType: 'text/plain' })
      }
    },
    { auto: true },
  ],
})

export { expect }
