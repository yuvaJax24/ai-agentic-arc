import type { ResultRow } from './types'

const cell = (v: unknown) => {
  const s = Array.isArray(v) ? v.join('\n') : v == null ? '' : String(v)
  return `"${s.replace(/"/g, '""')}"`
}

export function testCaseCsv(results: ResultRow[]): string {
  const header = ['ID', 'REQ', 'Source', 'Title', 'Preconditions', 'Steps', 'Expected result', 'Category', 'Tier', 'Status', 'Failure type', 'Actual']
  const rows = results.map((r) => [r.scenario_id, r.req_id, r.source, r.title, r.preconditions, r.steps, r.expected, r.category, r.tier, r.status, r.failure_type, r.actual])
  return [header, ...rows].map((row) => row.map(cell).join(',')).join('\r\n')
}

export function download(filename: string, text: string) {
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }))
  const a = Object.assign(document.createElement('a'), { href: url, download: filename })
  a.click()
  URL.revokeObjectURL(url)
}
