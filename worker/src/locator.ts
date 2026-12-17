import type { Locator, Page } from '@playwright/test'

type Role = Parameters<Page['getByRole']>[0]

export type LocatorSpec =
  | { kind: 'testid'; value: string }
  | { kind: 'role'; role: string; name?: string; exact?: boolean }
  | { kind: 'label' | 'placeholder' | 'text'; value: string; exact?: boolean }
  | { kind: 'css'; value: string }

const STR = String.raw`(['"\x60])((?:(?!\1)[^\\]|\\.)*)\1`
const OPTS = String.raw`(?:\s*,\s*\{\s*exact\s*:\s*(true|false)\s*\})?`
const unescape = (s: string) => s.replace(/\\(.)/g, '$1')

/**
 * Parses the locator strings agents return, e.g. getByRole('button', { name: 'Save' }), without eval.
 * Returns null for anything that looks like code but is not a supported locator.
 */
export function parseLocator(input: string): LocatorSpec | null {
  const s = input.trim().replace(/^page\./, '').replace(/\.(first|last)\(\)$/, '')
  let m: RegExpMatchArray | null
  if ((m = s.match(new RegExp(String.raw`^getByTestId\(\s*${STR}\s*\)$`)))) return { kind: 'testid', value: unescape(m[2]) }
  if ((m = s.match(new RegExp(String.raw`^getByRole\(\s*${STR}(?:\s*,\s*\{\s*name\s*:\s*${STR.replaceAll('\\1', '\\3')}\s*(?:,\s*exact\s*:\s*(true|false)\s*)?\}\s*)?\s*\)$`)))) {
    return { kind: 'role', role: m[2], name: m[4] === undefined ? undefined : unescape(m[4]), exact: m[5] === 'true' || undefined }
  }
  for (const [fn, kind] of [['getByLabel', 'label'], ['getByPlaceholder', 'placeholder'], ['getByText', 'text']] as const) {
    if ((m = s.match(new RegExp(String.raw`^${fn}\(\s*${STR}${OPTS}\s*\)$`)))) return { kind, value: unescape(m[2]), exact: m[3] === 'true' || undefined }
  }
  if (/^[A-Za-z_$][\w$]*\s*\(/.test(s) || s.includes('=>')) return null
  return s ? { kind: 'css', value: s } : null
}

export function toLocator(page: Page, spec: LocatorSpec): Locator {
  switch (spec.kind) {
    case 'testid':
      return page.getByTestId(spec.value).first()
    case 'role':
      return page.getByRole(spec.role as Role, spec.name === undefined ? {} : { name: spec.name, exact: spec.exact }).first()
    case 'label':
      return page.getByLabel(spec.value, { exact: spec.exact }).first()
    case 'placeholder':
      return page.getByPlaceholder(spec.value, { exact: spec.exact }).first()
    case 'text':
      return page.getByText(spec.value, { exact: spec.exact }).first()
    case 'css':
      return page.locator(spec.value).first()
  }
}
