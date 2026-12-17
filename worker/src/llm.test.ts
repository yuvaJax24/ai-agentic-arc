import { MockLanguageModelV4 } from 'ai/test'
import { describe, expect, it } from 'vitest'
import { AgentError, Llm } from './llm.js'
import { createMasker } from './mask.js'
import { rcaSchema } from './schemas.js'

const reply = (text: string) => ({
  content: [{ type: 'text' as const, text }],
  finishReason: { unified: 'stop' as const, raw: undefined },
  usage: { inputTokens: { total: 10, noCache: 10, cacheRead: undefined, cacheWrite: undefined }, outputTokens: { total: 5, text: 5, reasoning: undefined } },
  warnings: [],
})

const valid = JSON.stringify({ category: 'script_issue', confidence: 0.9, needsReview: false, summary: 's', expected: 'e', actual: 'a', evidence: ['x'] })
const mask = createMasker({ password: 'hunter2-secret' })

describe('Llm.call', () => {
  it('validates output, sends the agent prompt, masks input and counts usage', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [reply(valid)] })
    const llm = new Llm(model, mask)
    const out = await llm.call('root-cause-analyst', rcaSchema, { error: 'login with hunter2-secret failed' })
    expect(out.category).toBe('script_issue')
    expect(llm.usage).toEqual({ inputTokens: 10, outputTokens: 5, calls: 1 })
    const prompt = JSON.stringify(model.doGenerateCalls[0].prompt)
    expect(prompt).toContain('Root-Cause Analyst Agent') // agent prompt loaded
    expect(prompt).toContain('GLOBAL RULES') // _shared.md prepended
    expect(prompt).not.toContain('hunter2-secret')
    expect(model.doGenerateCalls[0].maxOutputTokens).toBe(16_000)
  })

  it('retries once with the validation error, then succeeds', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [reply('{"category":"nope"}'), reply(valid)] })
    const out = await new Llm(model, mask).call('root-cause-analyst', rcaSchema, {})
    expect(out.confidence).toBe(0.9)
    expect(model.doGenerateCalls).toHaveLength(2)
    expect(JSON.stringify(model.doGenerateCalls[1].prompt)).toContain('Your previous output was invalid')
  })

  it('fails the stage after two invalid outputs', async () => {
    const model = new MockLanguageModelV4({ doGenerate: [reply('not json'), reply('{}')] })
    await expect(new Llm(model, mask).call('root-cause-analyst', rcaSchema, {})).rejects.toBeInstanceOf(AgentError)
  })
})
