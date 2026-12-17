import { zodResolver } from '@hookform/resolvers/zod'
import { Loader2 } from 'lucide-react'
import { useEffect, useMemo, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate, useParams } from 'react-router'
import { toast } from 'sonner'
import { FieldError } from '@/components/AppLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Checkbox } from '@/components/ui/checkbox'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Textarea } from '@/components/ui/textarea'
import { loadProject, saveProject, startRun, type ProjectBundle } from '@/lib/projects'
import { canStart, emptyStored, IMAGE_EXT, MAX_DESIGN_IMAGES, projectFormSchema, REQUIREMENT_EXT, TESTCASE_EXT, type ProjectFormValues, type StoredInputs } from '@/lib/schemas'

const blank: ProjectFormValues = {
  name: '',
  appUrl: '',
  appUsername: '',
  appPassword: '',
  requirementFile: null,
  testCaseFile: null,
  useRequirements: false,
  useCustom: false,
  customText: '',
  designImages: [],
  nonProductionConfirmed: false,
}

export function ProjectFormPage() {
  const { id } = useParams()
  const [bundle, setBundle] = useState<ProjectBundle | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)

  useEffect(() => {
    if (id) loadProject(id).then(setBundle, (e: Error) => setLoadError(e.message))
  }, [id])

  if (loadError) return <p className="text-destructive">{loadError}</p>
  if (id && !bundle) return <p className="text-muted-foreground">Loading project…</p>
  return <ProjectForm key={id ?? 'new'} existing={bundle ?? undefined} />
}

function ProjectForm({ existing }: { existing?: ProjectBundle }) {
  const navigate = useNavigate()
  const stored: StoredInputs = existing
    ? {
        hasDocs: existing.files.some((f) => f.kind === 'requirement' || f.kind === 'testcase'),
        imageCount: existing.custom?.spec.imageFileIds.length ?? 0,
        hasPassword: !!existing.project.app_password_secret_id,
      }
    : emptyStored
  const schema = useMemo(() => projectFormSchema(stored), [stored.hasDocs, stored.imageCount, stored.hasPassword]) // eslint-disable-line react-hooks/exhaustive-deps

  const { control, register, handleSubmit, watch, formState } = useForm<ProjectFormValues>({
    resolver: zodResolver(schema),
    defaultValues: existing
      ? {
          ...blank,
          name: existing.project.name,
          appUrl: existing.project.app_url ?? '',
          appUsername: existing.project.app_username ?? '',
          useRequirements: existing.project.use_requirements,
          useCustom: existing.project.use_custom,
          customText: existing.custom?.spec.text ?? '',
          nonProductionConfirmed: existing.project.non_production_confirmed,
        }
      : blank,
  })
  const { errors, isSubmitting } = formState
  const [name, appUrl, useCustom] = watch(['name', 'appUrl', 'useCustom'])
  const storedFile = (kind: string) => existing?.files.find((f) => f.kind === kind)

  const onSubmit = handleSubmit(async (values) => {
    let projectId: string
    try {
      projectId = await saveProject(values, existing)
    } catch (e) {
      return void toast.error((e as Error).message)
    }
    try {
      navigate(`/runs/${await startRun(projectId)}`)
    } catch (e) {
      toast.error(`Project saved, but the test run could not start: ${(e as Error).message}`)
      navigate(`/projects/${projectId}`)
    }
  })

  const fileInput = (field: 'requirementFile' | 'testCaseFile', label: string, exts: string[], kind: string) => (
    <div className="space-y-2">
      <Label htmlFor={field}>{label}</Label>
      <Controller
        control={control}
        name={field}
        render={({ field: f }) => (
          <Input id={field} type="file" accept={exts.join(',')} aria-describedby={`${field}-hint ${field}-error`} onChange={(e) => f.onChange(e.target.files?.[0] ?? null)} />
        )}
      />
      <p id={`${field}-hint`} className="text-xs text-muted-foreground">
        {exts.join(' ')} · max 10 MB.
        {storedFile(kind) && ` Stored: ${storedFile(kind)?.original_name} (a new file replaces it).`} Used only when “AI testing + requirements / test cases” is ticked.
      </p>
      <FieldError id={`${field}-error`} message={errors[field]?.message} />
    </div>
  )

  return (
    <form noValidate onSubmit={onSubmit} className="mx-auto max-w-3xl space-y-6">
      <h1 className="font-heading text-2xl font-semibold">{existing ? `Edit ${existing.project.name}` : 'New project'}</h1>

      <Card>
        <CardHeader>
          <CardTitle>Application</CardTitle>
          <CardDescription>The staging app the AI will test.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="name">Project name *</Label>
            <Input id="name" aria-invalid={!!errors.name} aria-describedby="name-error" {...register('name')} />
            <FieldError id="name-error" message={errors.name?.message} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="appUrl">Application URL *</Label>
            <Input id="appUrl" type="url" placeholder="https://staging.example.com" aria-invalid={!!errors.appUrl} aria-describedby="appUrl-error" {...register('appUrl')} />
            <FieldError id="appUrl-error" message={errors.appUrl?.message} />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="appUsername">App username</Label>
              <Input id="appUsername" autoComplete="off" aria-describedby="appUsername-error" {...register('appUsername')} />
              <FieldError id="appUsername-error" message={errors.appUsername?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="appPassword">App password</Label>
              <Input
                id="appPassword"
                type="password"
                autoComplete="new-password"
                placeholder={stored.hasPassword ? 'Saved (leave empty to keep)' : ''}
                aria-describedby="appPassword-error"
                {...register('appPassword')}
              />
              <FieldError id="appPassword-error" message={errors.appPassword?.message} />
            </div>
          </div>
          <p className="text-xs text-muted-foreground">Optional. Use a staging test account without captcha or MFA. The password is stored encrypted.</p>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Requirements and test cases</CardTitle>
          <CardDescription>Upload a BRD/PRD to generate test cases, or your own test cases to run them.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {fileInput('requirementFile', 'Requirement document (BRD / PRD)', REQUIREMENT_EXT, 'requirement')}
          {fileInput('testCaseFile', 'Test case file', TESTCASE_EXT, 'testcase')}
          <CheckboxField control={control} name="useRequirements" label="AI testing + requirements / test cases" hint="Test the URL against the uploaded requirement document and/or test cases." error={errors.useRequirements?.message} />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Design specs (custom)</CardTitle>
          <CardDescription>Check fonts, sizes and colours against your Figma design.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          <CheckboxField control={control} name="useCustom" label="AI testing + custom (design specs)" hint="Compare the live UI with the Figma specs below." />
          {useCustom && (
            <>
              <div className="space-y-2">
                <Label htmlFor="customText">Figma specs</Label>
                <Textarea id="customText" rows={6} placeholder={'H1: Inter 32px bold #17181B\nPrimary button: background #FF5A1F, text 14px'} aria-describedby="customText-error" {...register('customText')} />
                <FieldError id="customText-error" message={errors.customText?.message} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="designImages">Figma screenshots</Label>
                <Controller
                  control={control}
                  name="designImages"
                  render={({ field }) => (
                    <Input id="designImages" type="file" multiple accept={IMAGE_EXT.join(',')} aria-describedby="designImages-hint designImages-error" onChange={(e) => field.onChange(Array.from(e.target.files ?? []))} />
                  )}
                />
                <p id="designImages-hint" className="text-xs text-muted-foreground">
                  Up to {MAX_DESIGN_IMAGES} images ({IMAGE_EXT.join(' ')}), 5 MB each.
                  {stored.imageCount > 0 && ` ${stored.imageCount} stored; choosing new images replaces them.`}
                </p>
                <FieldError id="designImages-error" message={errors.designImages?.message ?? (errors.designImages as unknown as { message?: string }[] | undefined)?.find?.((e) => e?.message)?.message} />
              </div>
            </>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4">
          <CheckboxField control={control} name="nonProductionConfirmed" label="This is a non-production environment" hint="Tests create data and click through the app. Never point this at production." error={errors.nonProductionConfirmed?.message} />
          <div className="flex gap-3">
            <Button type="submit" disabled={!canStart(name, appUrl) || isSubmitting}>
              {isSubmitting && <Loader2 className="animate-spin" />}
              {isSubmitting ? 'Saving…' : 'Start'}
            </Button>
            <Button type="button" variant="ghost" onClick={() => navigate(-1)}>
              Cancel
            </Button>
          </div>
          {!canStart(name, appUrl) && <p className="text-xs text-muted-foreground">Enter a project name and the application URL to enable Start.</p>}
        </CardContent>
      </Card>
    </form>
  )
}

function CheckboxField({ control, name, label, hint, error }: { control: ReturnType<typeof useForm<ProjectFormValues>>['control']; name: 'useRequirements' | 'useCustom' | 'nonProductionConfirmed'; label: string; hint: string; error?: string }) {
  return (
    <div className="space-y-1">
      <div className="flex items-start gap-3">
        <Controller
          control={control}
          name={name}
          render={({ field }) => <Checkbox id={name} checked={field.value} onCheckedChange={(c) => field.onChange(c === true)} aria-describedby={`${name}-hint ${name}-error`} className="mt-0.5" />}
        />
        <div>
          <Label htmlFor={name}>{label}</Label>
          <p id={`${name}-hint`} className="text-xs text-muted-foreground">
            {hint}
          </p>
        </div>
      </div>
      <FieldError id={`${name}-error`} message={error} />
    </div>
  )
}
