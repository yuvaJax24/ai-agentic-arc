import { z } from 'zod'

const MB = 1024 * 1024

export const REQUIREMENT_EXT = ['.pdf', '.docx', '.md', '.txt']
export const TESTCASE_EXT = ['.xlsx', '.csv', '.docx', '.pdf', '.md', '.txt']
export const IMAGE_EXT = ['.png', '.jpg', '.jpeg', '.webp']
export const MAX_DESIGN_IMAGES = 5

const extOf = (name: string) => name.slice(name.lastIndexOf('.')).toLowerCase()

const fileField = (exts: string[], maxMb: number) =>
  z
    .instanceof(File)
    .refine((f) => exts.includes(extOf(f.name)), `Allowed file types: ${exts.join(' ')}`)
    .refine((f) => f.size > 0, 'The file is empty')
    .refine((f) => f.size <= maxMb * MB, `Max ${maxMb} MB`)

// ---------- auth ----------

export const loginSchema = z.object({
  email: z.email('Enter a valid email'),
  password: z.string().min(8, 'At least 8 characters'),
})
export type LoginValues = z.infer<typeof loginSchema>

export const passwordSchema = z.object({ password: z.string().min(8, 'At least 8 characters') })

// ---------- LLM settings ----------

export const llmSettingsSchema = (hasStoredKey: boolean) =>
  z.object({
    provider: z.enum(['anthropic', 'openai', 'google']),
    model: z.string().trim().min(1, 'Choose or enter a model').max(200),
    apiKey: hasStoredKey
      ? z.string().trim().max(500).refine((v) => v === '' || v.length >= 10, 'That key looks too short')
      : z.string().trim().min(10, 'Paste your API key').max(500),
  })
export type LlmSettingsValues = z.infer<ReturnType<typeof llmSettingsSchema>>

// ---------- project form ----------

export const projectNameSchema = z.string().trim().min(3, 'At least 3 characters').max(100, 'Max 100 characters')

export const appUrlSchema = z
  .string()
  .trim()
  .min(1, 'Application URL is required')
  .refine((v) => {
    try {
      const u = new URL(v)
      return (u.protocol === 'http:' || u.protocol === 'https:') && u.hostname.length > 0
    } catch {
      return false
    }
  }, 'Enter a full URL starting with http:// or https://')

export const customSpecSchema = z.object({
  text: z.string().max(5000).optional(),
  imageFileIds: z.array(z.uuid()).max(MAX_DESIGN_IMAGES),
})

/** What is already stored for the project (edit mode), so "required when ticked" rules can count it. */
export interface StoredInputs {
  hasDocs: boolean
  imageCount: number
  hasPassword: boolean
}

export const emptyStored: StoredInputs = { hasDocs: false, imageCount: 0, hasPassword: false }

export const projectFormSchema = (stored: StoredInputs = emptyStored) =>
  z
    .object({
      name: projectNameSchema,
      appUrl: appUrlSchema,
      appUsername: z.string().trim().max(200, 'Max 200 characters'),
      appPassword: z.string().max(200, 'Max 200 characters'),
      requirementFile: fileField(REQUIREMENT_EXT, 10).nullable(),
      testCaseFile: fileField(TESTCASE_EXT, 10).nullable(),
      useRequirements: z.boolean(),
      useCustom: z.boolean(),
      customText: z.string().max(5000, 'Max 5000 characters'),
      designImages: z.array(fileField(IMAGE_EXT, 5)),
      nonProductionConfirmed: z.boolean(),
    })
    .superRefine((v, ctx) => {
      const hasPassword = v.appPassword.length > 0 || stored.hasPassword
      if (v.appUsername && !hasPassword) {
        ctx.addIssue({ code: 'custom', path: ['appPassword'], message: 'Enter the password too, or clear the username' })
      }
      if (v.appPassword && !v.appUsername) {
        ctx.addIssue({ code: 'custom', path: ['appUsername'], message: 'Enter the username too, or clear the password' })
      }
      if (v.useRequirements && !v.requirementFile && !v.testCaseFile && !stored.hasDocs) {
        ctx.addIssue({
          code: 'custom',
          path: ['useRequirements'],
          message: 'Upload a requirement document or a test case file, or untick this option',
        })
      }
      // New images replace stored ones, so count stored only when no new ones are chosen.
      const imageCount = v.designImages.length || stored.imageCount
      if (v.useCustom && !v.customText.trim() && imageCount === 0) {
        ctx.addIssue({
          code: 'custom',
          path: ['customText'],
          message: 'Enter design specs or add at least one Figma screenshot, or untick this option',
        })
      }
      if (v.designImages.length > MAX_DESIGN_IMAGES) {
        ctx.addIssue({ code: 'custom', path: ['designImages'], message: `Up to ${MAX_DESIGN_IMAGES} images` })
      }
      if (!v.nonProductionConfirmed) {
        ctx.addIssue({
          code: 'custom',
          path: ['nonProductionConfirmed'],
          message: 'Confirm this URL is not production. Tests must never run against production.',
        })
      }
    })

export type ProjectFormValues = z.infer<ReturnType<typeof projectFormSchema>>

/** Start is enabled once the two mandatory fields are valid. */
export const canStart = (name: string, appUrl: string) =>
  projectNameSchema.safeParse(name).success && appUrlSchema.safeParse(appUrl).success
