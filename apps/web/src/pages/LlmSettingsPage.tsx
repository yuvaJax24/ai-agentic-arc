import { zodResolver } from '@hookform/resolvers/zod'
import { useMemo, useState } from 'react'
import { Controller, useForm } from 'react-hook-form'
import { useNavigate } from 'react-router'
import { toast } from 'sonner'
import { AuthShell, FieldError } from '@/components/AppLayout'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useAuth } from '@/lib/auth'
import { CUSTOM_MODEL, MODEL_PRESETS, PROVIDERS } from '@/lib/models'
import { llmSettingsSchema, type LlmSettingsValues } from '@/lib/schemas'
import { friendlyError, supabase } from '@/lib/supabase'
import type { Provider } from '@/lib/types'

export function LlmSettingsPage() {
  const { profile, refreshProfile } = useAuth()
  const navigate = useNavigate()
  const hasKey = !!profile?.llm_key_last4
  const schema = useMemo(() => llmSettingsSchema(hasKey), [hasKey])

  const initialProvider: Provider = profile?.llm_provider ?? 'anthropic'
  const initialModel = profile?.llm_model ?? MODEL_PRESETS.anthropic[0]
  const [preset, setPreset] = useState(MODEL_PRESETS[initialProvider].includes(initialModel) ? initialModel : CUSTOM_MODEL)
  const { control, register, handleSubmit, watch, setValue, formState } = useForm<LlmSettingsValues>({
    resolver: zodResolver(schema),
    defaultValues: { provider: initialProvider, model: initialModel, apiKey: '' },
  })
  const provider = watch('provider')
  const { errors, isSubmitting } = formState

  const onSubmit = handleSubmit(async (v) => {
    const { error } = await supabase.rpc('save_llm_settings', { p_provider: v.provider, p_model: v.model, p_api_key: v.apiKey })
    if (error) return void toast.error(friendlyError(error))
    await refreshProfile()
    toast.success('LLM settings saved.')
    navigate('/dashboard')
  })

  return (
    <AuthShell title="Connect your LLM">
      <Card>
        <CardHeader>
          <CardTitle>Model and API key</CardTitle>
          <CardDescription>The agents use your key. It is stored encrypted and never shown again.</CardDescription>
        </CardHeader>
        <CardContent>
          <form noValidate onSubmit={onSubmit} className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="provider">Provider</Label>
              <Controller
                control={control}
                name="provider"
                render={({ field }) => (
                  <Select
                    value={field.value}
                    onValueChange={(p: Provider) => {
                      field.onChange(p)
                      const first = MODEL_PRESETS[p][0]
                      setPreset(first ?? CUSTOM_MODEL)
                      setValue('model', first ?? '')
                    }}
                  >
                    <SelectTrigger id="provider" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PROVIDERS.map((p) => (
                        <SelectItem key={p.id} value={p.id}>
                          {p.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="preset">Model</Label>
              <Select
                    value={preset}
                    onValueChange={(m) => {
                      setPreset(m)
                      setValue('model', m === CUSTOM_MODEL ? '' : m, { shouldValidate: formState.isSubmitted })
                    }}
                  >
                    <SelectTrigger id="preset" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {MODEL_PRESETS[provider].map((m) => (
                        <SelectItem key={m} value={m}>
                          {m}
                        </SelectItem>
                      ))}
                      <SelectItem value={CUSTOM_MODEL}>Custom model ID…</SelectItem>
                    </SelectContent>
                  </Select>
              {preset === CUSTOM_MODEL && <Input aria-label="Custom model ID" placeholder="Model ID (must accept images)" aria-describedby="model-error" {...register('model')} />}
              <FieldError id="model-error" message={errors.model?.message} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="apiKey">API key</Label>
              <Input
                id="apiKey"
                type="password"
                autoComplete="off"
                placeholder={hasKey ? `Key saved •••• ${profile?.llm_key_last4} (leave empty to keep)` : 'Paste your API key'}
                aria-describedby="apiKey-error"
                {...register('apiKey')}
              />
              <FieldError id="apiKey-error" message={errors.apiKey?.message} />
            </div>
            <Button type="submit" className="w-full" disabled={isSubmitting}>
              {isSubmitting ? 'Saving…' : 'Save and continue'}
            </Button>
            {hasKey && (
              <Button type="button" variant="ghost" className="w-full" onClick={() => navigate('/dashboard')}>
                Cancel
              </Button>
            )}
          </form>
        </CardContent>
      </Card>
    </AuthShell>
  )
}
