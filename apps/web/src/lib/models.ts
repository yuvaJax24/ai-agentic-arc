import type { Provider } from './types'

export const PROVIDERS: { id: Provider; label: string }[] = [
  { id: 'anthropic', label: 'Anthropic (Claude)' },
  { id: 'openai', label: 'OpenAI' },
  { id: 'google', label: 'Google (Gemini)' },
]

// Agents send screenshots, so every preset must accept images.
// shortcut: OpenAI/Google presets are left to "Custom model ID" until someone confirms their current
// vision-capable model IDs; add them here when known.
export const MODEL_PRESETS: Record<Provider, string[]> = {
  anthropic: ['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5'],
  openai: [],
  google: [],
}

export const CUSTOM_MODEL = '__custom__'
