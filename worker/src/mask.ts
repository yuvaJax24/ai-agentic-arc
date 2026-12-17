export type Mask = (text: string) => string

/**
 * Builds a masker for one run. Secrets are replaced everywhere they appear; the app username becomes
 * the {{APP_USERNAME}} placeholder so the LLM can still reason about "the logged-in user".
 */
export function createMasker(secrets: { password?: string | null; apiKey?: string | null; username?: string | null }): Mask {
  const pairs: [string, string][] = []
  if (secrets.password) pairs.push([secrets.password, '***'])
  if (secrets.apiKey) pairs.push([secrets.apiKey, '***'])
  // very short usernames would mask ordinary words; the password check above has no such limit
  if (secrets.username && secrets.username.length >= 3) pairs.push([secrets.username, '{{APP_USERNAME}}'])
  pairs.sort((a, b) => b[0].length - a[0].length)

  return (text: string) => {
    let out = text
    for (const [value, replacement] of pairs) out = out.split(value).join(replacement)
    out = out.replace(/\b(authorization|cookie|set-cookie|x-api-key|proxy-authorization)(["']?\s*[:=]\s*["']?)[^\n"']+/gi, '$1$2***')
    out = out.replace(/\bBearer\s+[\w.~+/=-]{8,}/g, 'Bearer ***')
    return out
  }
}

/** Masks every string inside a JSON-like value. */
export function maskDeep<T>(value: T, mask: Mask): T {
  if (typeof value === 'string') return mask(value) as T
  if (Array.isArray(value)) return value.map((v) => maskDeep(v, mask)) as T
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, maskDeep(v, mask)])) as T
  }
  return value
}
