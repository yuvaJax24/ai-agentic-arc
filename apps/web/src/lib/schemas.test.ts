import { describe, expect, it } from 'vitest'
import { canStart, projectFormSchema, type ProjectFormValues } from './schemas'

const file = (name: string, size = 10) => new File([new Uint8Array(size)], name)

const base: ProjectFormValues = {
  name: 'Checkout',
  appUrl: 'https://staging.example.com',
  appUsername: '',
  appPassword: '',
  requirementFile: null,
  testCaseFile: null,
  useRequirements: false,
  useCustom: false,
  customText: '',
  designImages: [],
  nonProductionConfirmed: true,
}

const errorsOf = (values: Partial<ProjectFormValues>, stored?: Parameters<typeof projectFormSchema>[0]) => {
  const r = projectFormSchema(stored).safeParse({ ...base, ...values })
  return r.success ? [] : r.error.issues.map((i) => i.path.join('.'))
}

describe('projectFormSchema', () => {
  it('accepts the minimal valid project', () => {
    expect(errorsOf({})).toEqual([])
  })

  it('requires a 3+ char name and an http(s) URL', () => {
    expect(errorsOf({ name: '  ab ' })).toContain('name')
    expect(errorsOf({ appUrl: '' })).toContain('appUrl')
    expect(errorsOf({ appUrl: 'ftp://x.com' })).toContain('appUrl')
    expect(errorsOf({ appUrl: 'staging.example.com' })).toContain('appUrl')
  })

  it('requires username and password together', () => {
    expect(errorsOf({ appUsername: 'qa' })).toContain('appPassword')
    expect(errorsOf({ appPassword: 'secret' })).toContain('appUsername')
    expect(errorsOf({ appUsername: 'qa', appPassword: 'secret' })).toEqual([])
  })

  it('accepts a username alone when a password is already stored (edit)', () => {
    expect(errorsOf({ appUsername: 'qa' }, { hasDocs: false, imageCount: 0, hasPassword: true })).toEqual([])
  })

  it('requires a document when AI + requirements is ticked', () => {
    expect(errorsOf({ useRequirements: true })).toContain('useRequirements')
    expect(errorsOf({ useRequirements: true, requirementFile: file('brd.pdf') })).toEqual([])
    expect(errorsOf({ useRequirements: true, testCaseFile: file('cases.xlsx') })).toEqual([])
    expect(errorsOf({ useRequirements: true }, { hasDocs: true, imageCount: 0, hasPassword: false })).toEqual([])
  })

  it('ignores files when the box is unticked (stored, not required)', () => {
    expect(errorsOf({ requirementFile: file('brd.pdf') })).toEqual([])
  })

  it('requires text or an image when AI + custom is ticked', () => {
    expect(errorsOf({ useCustom: true })).toContain('customText')
    expect(errorsOf({ useCustom: true, customText: '   ' })).toContain('customText')
    expect(errorsOf({ useCustom: true, customText: 'H1 32px Inter' })).toEqual([])
    expect(errorsOf({ useCustom: true, designImages: [file('home.png')] })).toEqual([])
    expect(errorsOf({ useCustom: true }, { hasDocs: false, imageCount: 2, hasPassword: false })).toEqual([])
  })

  it('enforces file types and sizes', () => {
    expect(errorsOf({ requirementFile: file('brd.exe') })).toContain('requirementFile')
    expect(errorsOf({ requirementFile: file('brd.xlsx') })).toContain('requirementFile')
    expect(errorsOf({ testCaseFile: file('cases.xlsx') })).toEqual([])
    expect(errorsOf({ testCaseFile: file('empty.csv', 0) })).toContain('testCaseFile')
    expect(errorsOf({ requirementFile: file('big.pdf', 10 * 1024 * 1024 + 1) })).toContain('requirementFile')
    expect(errorsOf({ designImages: [file('a.gif')] })).toContain('designImages.0')
    expect(errorsOf({ designImages: [file('a.png', 5 * 1024 * 1024 + 1)] })).toContain('designImages.0')
    expect(errorsOf({ designImages: Array.from({ length: 6 }, (_, i) => file(`${i}.png`)) })).toContain('designImages')
  })

  it('requires the non-production confirmation', () => {
    expect(errorsOf({ nonProductionConfirmed: false })).toContain('nonProductionConfirmed')
  })
})

describe('canStart', () => {
  it('needs both a valid name and URL', () => {
    expect(canStart('', 'https://a.com')).toBe(false)
    expect(canStart('Checkout', '')).toBe(false)
    expect(canStart('Checkout', 'not a url')).toBe(false)
    expect(canStart('Checkout', 'https://a.com')).toBe(true)
  })
})
