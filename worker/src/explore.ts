import { writeFileSync } from 'node:fs'
import path from 'node:path'
import type { Browser, Page } from '@playwright/test'
import type { Ctx } from './context.js'
import { parseLocator, toLocator } from './locator.js'
import { explorerSchema, type ExplorerOutput, type ScreenSummary } from './schemas.js'
import { screenSignature } from './signature.js'

export const LIMITS = { steps: 60, screens: 25, actionMs: 15_000 }
export const BLOCKED_KEYWORDS = ['delete', 'remove', 'drop', 'destroy', 'deactivate', 'pay', 'purchase', 'checkout', 'transfer', 'send', 'unsubscribe', 'logout', 'log out', 'sign out']
const BLOCKED_RE = new RegExp(`\\b(${BLOCKED_KEYWORDS.join('|').replace(/ /g, '\\s+')})\\b`, 'i')
const CAPTCHA_RE = /captcha|i'?m not a robot|verify you are human|one-time (pass)?code|verification code|two-factor|2fa|authenticator app/i

export interface AppScreen extends ScreenSummary {
  signature: string
  url: string
  screenshotPath: string | null
  matchedReqIds: string[]
}

export interface AppMap {
  screens: AppScreen[]
  storageStatePath: string
}

export function isBlockedText(text: string): boolean {
  return BLOCKED_RE.test(text)
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'screen'

/**
 * Explorer loop: the agent picks one action per step; the worker enforces scope, blocked keywords and
 * limits in code, and swaps credential placeholders so the LLM never sees real values.
 * Throws BlockedError (via the caller) when login fails, a captcha/MFA appears, or the agent reports blocked.
 */
export async function explore(
  ctx: Ctx,
  browser: Browser,
  workDir: string,
  requirements: { reqId: string; featureName: string }[],
): Promise<AppMap & { blockedReason: string | null }> {
  const origin = new URL(ctx.baseUrl).origin
  const inScope = (u: string) => {
    try {
      return new URL(u, origin).origin === origin
    } catch {
      return false
    }
  }
  const context = await browser.newContext({ baseURL: origin })
  const page = await context.newPage()
  page.setDefaultTimeout(LIMITS.actionMs)
  const apiCalls: { method: string; path: string; status: number }[] = []
  page.on('response', (r) => {
    const t = r.request().resourceType()
    if ((t !== 'xhr' && t !== 'fetch') || !inScope(r.url())) return
    apiCalls.push({ method: r.request().method(), path: new URL(r.url()).pathname, status: r.status() })
    if (apiCalls.length > 50) apiCalls.shift()
  })

  const samplePath = path.join(workDir, 'qa-sample-upload.txt')
  writeFileSync(samplePath, 'Synthetic QA upload file.\n')

  const screens = new Map<string, AppScreen>()
  const usedIds = new Set<string>()
  let blockedReason: string | null = null
  let lastActionResult = 'ok'
  let passwordFills = 0

  try {
    await page.goto(ctx.baseUrl, { waitUntil: 'domcontentloaded', timeout: 30_000 })

    for (let step = 1; step <= LIMITS.steps; step++) {
      ctx.signal.throwIfAborted()
      await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      if (!inScope(page.url())) {
        await page.goto(ctx.baseUrl, { waitUntil: 'domcontentloaded' })
        lastActionResult = 'refused: navigation left the allowed scope; returned to the start page'
      }
      const aria = (await page.locator('body').ariaSnapshot({ timeout: 10_000 }).catch(() => '')).slice(0, 15_000)
      if (CAPTCHA_RE.test(aria)) {
        blockedReason = 'A captcha or MFA/verification step was detected. Use a staging test account without captcha or MFA.'
        break
      }

      const signature = screenSignature(page.url(), aria)
      const liveShot = await page.screenshot({ type: 'jpeg', quality: 60, timeout: 10_000 }).catch(() => null)
      await ctx.live({
        message: `explore ${step}: AI is choosing the next action`,
        url: page.url(),
        screenshotPath: liveShot ? await ctx.upload(`live/step-${step}.jpg`, liveShot, 'image/jpeg').catch(() => null) : null,
      })
      const out: ExplorerOutput = await ctx.llm.call('explorer', explorerSchema, {
        baseUrl: ctx.baseUrl,
        allowedPathPrefix: `${origin}/`,
        blockedKeywords: BLOCKED_KEYWORDS,
        credentialsProvided: !!ctx.credentials,
        goal: ctx.credentials ? 'login_then_map' : 'map',
        requirements,
        visitedSignatures: [...screens.keys()],
        stepNumber: step,
        stepLimit: LIMITS.steps,
        screenLimit: LIMITS.screens,
        current: { url: page.url(), ariaSnapshot: aria, recentApiCalls: apiCalls.slice(-20) },
        lastActionResult,
      })

      const known = screens.get(signature)
      if (known) {
        known.matchedReqIds = [...new Set([...known.matchedReqIds, ...out.matchedReqIds])]
      } else if (screens.size < LIMITS.screens) {
        let id = slug(out.screenSummary.screenId)
        for (let n = 2; usedIds.has(id); n++) id = `${slug(out.screenSummary.screenId)}-${n}`
        usedIds.add(id)
        const shot = await page.screenshot({ timeout: 10_000 }).catch(() => null)
        const screenshotPath = shot ? await ctx.upload(`screens/${id}.png`, shot, 'image/png') : null
        screens.set(signature, { ...out.screenSummary, screenId: id, signature, url: page.url(), screenshotPath, matchedReqIds: out.matchedReqIds })
      }

      const a = out.nextAction
      ctx.log(`explore ${step}: ${a.action} ${a.targetLocator ?? a.value ?? ''}`)
      if (a.action === 'done') break
      if (a.action === 'blocked') {
        blockedReason = a.reason
        break
      }
      if (a.action === 'fill' && a.value?.includes('{{APP_PASSWORD}}') && ++passwordFills > 2) {
        blockedReason = 'Login failed twice with the provided username and password.'
        break
      }
      lastActionResult = await act(page, a, ctx, inScope, samplePath)
    }
  } finally {
    await context.storageState({ path: path.join(workDir, 'storage-state.json') }).catch(() => {})
    await context.close()
  }

  return { screens: [...screens.values()], storageStatePath: path.join(workDir, 'storage-state.json'), blockedReason }
}

async function act(page: Page, a: ExplorerOutput['nextAction'], ctx: Ctx, inScope: (u: string) => boolean, samplePath: string): Promise<string> {
  try {
    if (a.action === 'back') {
      await page.goBack()
      return 'ok'
    }
    if (a.action === 'navigate') {
      const target = a.value ?? a.targetLocator ?? ''
      if (!inScope(target)) return 'refused: URL is outside the allowed scope'
      if (isBlockedText(target)) return 'refused: URL matches a blocked keyword'
      await page.goto(new URL(target, ctx.baseUrl).toString(), { waitUntil: 'domcontentloaded' })
      return 'ok'
    }
    const spec = a.targetLocator ? parseLocator(a.targetLocator) : null
    if (!spec) return 'refused: unsupported or missing locator; use getByTestId/getByRole/getByLabel/getByPlaceholder/getByText'
    const loc = toLocator(page, spec)

    switch (a.action) {
      case 'click': {
        const [text, href, aria] = await Promise.all([
          loc.innerText({ timeout: 3_000 }).catch(() => ''),
          loc.getAttribute('href', { timeout: 3_000 }).catch(() => null),
          loc.getAttribute('aria-label', { timeout: 3_000 }).catch(() => null),
        ])
        if (isBlockedText(`${a.targetLocator} ${text} ${href ?? ''} ${aria ?? ''}`)) return 'refused: element matches a blocked keyword'
        if (href && !href.startsWith('#') && !href.startsWith('javascript:') && !inScope(href)) return 'refused: link leaves the allowed scope'
        await loc.click()
        return 'ok'
      }
      case 'fill': {
        const creds = ctx.credentials
        const value = (a.value ?? '').replaceAll('{{APP_USERNAME}}', creds?.username ?? '').replaceAll('{{APP_PASSWORD}}', creds?.password ?? '')
        await loc.fill(value)
        return 'ok'
      }
      case 'press': {
        const key = a.value ?? 'Enter'
        if (!['Enter', 'Tab', 'Escape'].includes(key)) return 'refused: only Enter, Tab and Escape can be pressed'
        const label = `${a.targetLocator} ${await loc.getAttribute('aria-label', { timeout: 3_000 }).catch(() => '')}`
        if (key === 'Enter' && isBlockedText(label)) return 'refused: element matches a blocked keyword'
        await loc.press(key)
        return 'ok'
      }
      case 'select':
        await loc.selectOption({ label: a.value ?? '' }).catch(() => loc.selectOption(a.value ?? ''))
        return 'ok'
      case 'check':
        await loc.check()
        return 'ok'
      case 'upload':
        await loc.setInputFiles(samplePath)
        return 'ok'
      default:
        return 'ok'
    }
  } catch (e) {
    return `error: ${ctx.mask(e instanceof Error ? e.message : String(e)).split('\n')[0].slice(0, 300)}`
  }
}
