import { existsSync } from 'node:fs'
import type { Browser } from '@playwright/test'
import type { Ctx } from './context.js'
import type { AppScreen } from './explore.js'
import type { Image } from './llm.js'
import { clamp01, designSchema, type DesignCheck } from './schemas.js'

const MAX_SCREENS = 10

// Runs in the page (a string, so the worker needs no DOM types). Tags each element with data-qa-idx so
// the Design Verifier can point back at it, and normalises colours to hex.
const EXTRACT_SCRIPT = `(() => {
  const hex = (c) => {
    const m = c.match(/rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?/)
    if (!m) return c
    if (m[4] !== undefined && Number(m[4]) === 0) return 'transparent'
    return '#' + [m[1], m[2], m[3]].map((x) => Number(x).toString(16).padStart(2, '0')).join('')
  }
  const out = []
  const nodes = document.querySelectorAll('h1,h2,h3,h4,h5,h6,p,a,button,label,input,textarea,select,li,td,th,span,[role=button]')
  for (const el of nodes) {
    if (out.length >= 150) break
    if (el.tagName === 'SPAN' && el.children.length > 0) continue
    const r = el.getBoundingClientRect()
    if (r.width === 0 || r.height === 0) continue
    const cs = getComputedStyle(el)
    if (cs.visibility === 'hidden' || cs.display === 'none') continue
    const text = (el.innerText || el.value || el.getAttribute('aria-label') || el.getAttribute('placeholder') || '').trim().slice(0, 80)
    if (!text && !['INPUT', 'BUTTON', 'SELECT', 'TEXTAREA'].includes(el.tagName)) continue
    const idx = out.length
    el.setAttribute('data-qa-idx', String(idx))
    out.push({
      locator: '[data-qa-idx="' + idx + '"]',
      text,
      tag: el.tagName.toLowerCase(),
      styles: {
        fontFamily: cs.fontFamily, fontSize: cs.fontSize, fontWeight: cs.fontWeight, lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing, color: hex(cs.color), backgroundColor: hex(cs.backgroundColor),
      },
    })
  }
  return out
})()`

export interface DesignRow {
  scenarioId: string
  title: string
  expected: string
  actual: string | null
  status: 'passed' | 'failed' | 'not_found'
  confidence: number
  screenId: string | null
  property: string
  screenshotPath: string | null
}

/** Compares the tester's Figma spec with computed styles and screenshots of up to 10 explored screens. */
export async function designCheck(ctx: Ctx, browser: Browser, screens: AppScreen[], storageStatePath: string, specText: string, figma: Image[]): Promise<DesignRow[]> {
  const context = await browser.newContext({ baseURL: new URL(ctx.baseUrl).origin, storageState: existsSync(storageStatePath) ? storageStatePath : undefined })
  const page = await context.newPage()
  const found: (DesignCheck & { screenId: string; screenshotPath: string | null })[] = []
  const missing = new Map<string, DesignCheck>()
  const key = (c: DesignCheck) => `${c.specItem.trim().toLowerCase()}|${c.property}`

  try {
    for (const screen of screens.slice(0, MAX_SCREENS)) {
      try {
        await page.goto(screen.url, { waitUntil: 'domcontentloaded', timeout: 30_000 })
        await page.waitForLoadState('networkidle', { timeout: 5_000 }).catch(() => {})
      } catch {
        continue
      }
      const elements = (await page.evaluate(EXTRACT_SCRIPT)) as unknown[]
      const shot = await page.screenshot({ timeout: 10_000 })
      const out = await ctx.llm.call(
        'design-verifier',
        designSchema,
        { specText, figmaImageCount: figma.length, screen: { screenId: screen.screenId, name: screen.name, urlPath: screen.urlPath }, elements },
        [{ data: shot, mediaType: 'image/png' }, ...figma],
      )
      for (const c of out.checks) {
        if (c.status === 'not_found') {
          if (!missing.has(key(c))) missing.set(key(c), c)
          continue
        }
        if (found.some((f) => key(f) === key(c) && f.screenId === screen.screenId)) continue
        let screenshotPath: string | null = null
        if (c.status === 'mismatch') {
          const loc = c.locator && /^\[data-qa-idx="\d+"\]$/.test(c.locator) ? page.locator(c.locator).first() : null
          const img = loc ? await loc.screenshot({ timeout: 5_000 }).catch(() => null) : null
          screenshotPath = await ctx.upload(`design/${screen.screenId}-${found.length}.png`, img ?? shot, 'image/png')
        }
        found.push({ ...c, screenId: screen.screenId, screenshotPath })
      }
    }
  } finally {
    await context.close()
  }

  const foundKeys = new Set(found.map(key))
  const rows: DesignRow[] = [
    ...found.map((c) => ({ ...c, status: c.status === 'match' ? ('passed' as const) : ('failed' as const) })),
    ...[...missing.values()].filter((c) => !foundKeys.has(key(c))).map((c) => ({ ...c, status: 'not_found' as const, screenId: null, screenshotPath: null })),
  ].map((c, i) => ({
    scenarioId: `D-${String(i + 1).padStart(2, '0')}`,
    title: c.specItem,
    expected: c.expected,
    actual: c.actual,
    status: c.status,
    confidence: clamp01(c.confidence),
    screenId: c.screenId,
    property: c.property,
    screenshotPath: c.screenshotPath,
  }))
  return rows
}
