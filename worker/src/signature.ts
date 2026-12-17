import { createHash } from 'node:crypto'

// Structural roles only: data rows, plain text and options change between visits and would make every
// visit look like a new screen.
const STRUCTURAL = new Set(['button', 'link', 'textbox', 'searchbox', 'checkbox', 'radio', 'combobox', 'heading', 'tab', 'menuitem', 'switch', 'slider', 'spinbutton', 'navigation', 'form', 'dialog'])

/** Screen signature = URL path + hash of the sorted role/name pairs of its structural elements. */
export function screenSignature(url: string, ariaSnapshot: string): string {
  const pathname = new URL(url).pathname.replace(/\/+$/, '') || '/'
  const pairs = new Set<string>()
  for (const m of ariaSnapshot.matchAll(/^\s*-\s*([a-z]+)(?:\s+"((?:[^"\\]|\\.)*)")?/gm)) {
    if (STRUCTURAL.has(m[1])) pairs.add(`${m[1]}:${(m[2] ?? '').replace(/\d+/g, '#')}`)
  }
  const hash = createHash('sha1').update([...pairs].sort().join('|')).digest('hex').slice(0, 12)
  return `${pathname}#${hash}`
}
