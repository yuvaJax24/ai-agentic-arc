import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createGoogle } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { generateText, Output, type LanguageModel, type ModelMessage } from 'ai'
import type { z } from 'zod'
import { maskDeep, type Mask } from './mask.js'

const PROMPTS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../src/prompts')
const promptCache = new Map<string, string>()

export function loadPrompt(name: string): string {
  let p = promptCache.get(name)
  if (!p) {
    const shared = readFileSync(path.join(PROMPTS_DIR, '_shared.md'), 'utf8')
    p = `${shared}\n\n${readFileSync(path.join(PROMPTS_DIR, `${name}.md`), 'utf8')}`
    promptCache.set(name, p)
  }
  return p
}

export type Provider = 'anthropic' | 'openai' | 'google'

export function createModel(provider: Provider, modelId: string, apiKey: string): LanguageModel {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey })(modelId)
    case 'openai':
      return createOpenAI({ apiKey })(modelId)
    case 'google':
      return createGoogle({ apiKey })(modelId)
  }
}

export interface Image {
  data: Uint8Array
  mediaType: string
}

export class AgentError extends Error {}

// A hung provider call would otherwise stall the run silently until the 60-minute job timeout.
const LLM_TIMEOUT_MS = 180_000

/**
 * One agent call: system prompt from src/prompts/{name}.md, masked JSON input, optional images,
 * output validated against the Zod schema. A validation failure is retried once with the error appended.
 * No temperature/top_p: current Claude models reject sampling parameters.
 */
export class Llm {
  usage = { inputTokens: 0, outputTokens: 0, calls: 0 }
  /** Aborts in-flight calls when the tester cancels the run. */
  signal?: AbortSignal

  constructor(
    private model: LanguageModel,
    private mask: Mask,
    // Explicit: providers may default to a small limit for model IDs they don't know, which truncates
    // the Script Generator's output. 16k is accepted by every current vision model; Claude allows more.
    private maxOutputTokens = 16_000,
  ) {}

  async ping(): Promise<void> {
    await generateText({ model: this.model, prompt: 'Reply with OK.', maxOutputTokens: 64, maxRetries: 1 })
  }

  async call<S extends z.ZodType>(name: string, schema: S, input: unknown, images: Image[] = []): Promise<z.infer<S>> {
    const text = `INPUT (JSON):\n${JSON.stringify(maskDeep(input, this.mask))}`
    const messages: ModelMessage[] = [
      { role: 'user', content: [{ type: 'text', text }, ...images.map((img) => ({ type: 'image' as const, image: img.data, mediaType: img.mediaType }))] },
    ]
    let lastError = ''
    for (let attempt = 0; attempt < 2; attempt++) {
      if (lastError) {
        messages.push({ role: 'user', content: `Your previous output was invalid: ${lastError.slice(0, 2000)}\nReturn ONLY a JSON object that matches the schema.` })
      }
      try {
        const result = await generateText({ model: this.model, system: loadPrompt(name), messages, output: Output.object({ schema }), maxOutputTokens: this.maxOutputTokens, maxRetries: 2, abortSignal: AbortSignal.any([AbortSignal.timeout(LLM_TIMEOUT_MS), ...(this.signal ? [this.signal] : [])]) })
        this.usage.calls++
        this.usage.inputTokens += result.totalUsage.inputTokens ?? 0
        this.usage.outputTokens += result.totalUsage.outputTokens ?? 0
        return result.output as z.infer<S>
      } catch (e) {
        lastError = this.mask(e instanceof Error ? e.message : String(e))
        if (!/schema|json|parse|valid|no object|NoObjectGenerated|NoOutput/i.test(lastError)) break // API errors are not retried here
      }
    }
    throw new AgentError(`${name} agent failed: ${lastError}`)
  }
}
