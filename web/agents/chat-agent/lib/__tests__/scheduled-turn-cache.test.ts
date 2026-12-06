/**
 * A scheduled turn's first call goes out with no prompt-cache write
 * (src/lib/chat/chat-run-rebuild.ts firstStepCacheRule decides; the spec's
 * `firstStepCache: 'skip'` carries it). Pinned:
 *  - the call reaches the model with no `caching` in `providerOptions.gateway`
 *    (AI Gateway then adds no cache markers), its routing and attribution kept;
 *  - only the turn's FIRST step, of the MAIN agent, of a turn whose spec said
 *    so: a later step, a helper, and every step of any other turn (the
 *    person's own messages) keep the selection exactly as before, so eve
 *    merges `caching: 'auto'` into them as it always did;
 *  - the wrapped step model stays the same Gateway model to eve (provider
 *    `gateway`, the same id), and its usage reads back under the plain slug.
 */
import { describe, expect, it } from 'vitest'
import { streamText, wrapLanguageModel } from 'ai'
import { MockLanguageModelV4 } from 'ai/test'
import { uncachedCallMiddleware, uncachedStepSelection } from '../browser-dispatch-model'
import { withTurnCacheRule } from '../chat-model'
import { firstStepUncachedFromSpec } from '../turn-model-selection'
import { gatewaySlugOf } from '../turn-usage'

type Seen = { providerOptions?: Record<string, Record<string, unknown>> }

/** One call through the AI SDK, as eve makes it: `caching: 'auto'` merged into the gateway entry. */
async function callThrough(middleware: boolean) {
  const seen: Seen[] = []
  const inner = new MockLanguageModelV4({
    provider: 'gateway',
    modelId: 'anthropic/claude-haiku-5.5',
    doStream: async (params) => {
      seen.push({ providerOptions: params.providerOptions as Seen['providerOptions'] })
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            c.enqueue({ type: 'finish', finishReason: { unified: 'stop', raw: 'stop' }, usage: { inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 }, outputTokens: { total: 1, text: 1, reasoning: 0 } } })
            c.close()
          },
        }),
      }
    },
  })
  const model = middleware ? wrapLanguageModel({ model: inner, middleware: uncachedCallMiddleware() }) : inner
  const result = streamText({
    model,
    prompt: 'A background update.',
    providerOptions: {
      gateway: { caching: 'auto', only: ['anthropic', 'bedrock'], user: 'user-hash', tags: ['feature:chat'] },
      anthropic: { thinking: { type: 'adaptive' } },
    },
  })
  await result.consumeStream()
  return seen
}

describe('a scheduled turn\'s first call: no prompt-cache write', () => {
  it('the call reaches the model with no `caching`, its routing, attribution and other provider options kept', async () => {
    const [call] = await callThrough(true)
    expect(call.providerOptions?.gateway).toEqual({ only: ['anthropic', 'bedrock'], user: 'user-hash', tags: ['feature:chat'] })
    expect(call.providerOptions?.anthropic).toEqual({ thinking: { type: 'adaptive' } })
  })

  it('without the rule the same call carries `caching: \'auto\'`, as every call did before', async () => {
    const [call] = await callThrough(false)
    expect(call.providerOptions?.gateway).toMatchObject({ caching: 'auto' })
  })

  it('leaves a call with no gateway entry or no caching as it is', async () => {
    const mw = uncachedCallMiddleware()
    const params = { prompt: [], providerOptions: { gateway: { only: ['anthropic'] } } } as never
    expect(await mw.transformParams!({ type: 'stream', params, model: {} as never })).toBe(params)
    const bare = { prompt: [] } as never
    expect(await mw.transformParams!({ type: 'stream', params: bare, model: {} as never })).toBe(bare)
  })

  it('wraps a Gateway slug as the same Gateway model, keeping the selection\'s window, thinking and options', () => {
    const selection = {
      model: 'anthropic/claude-sonnet-5.5',
      modelContextWindowTokens: 250_000,
      modelOptions: { providerOptions: { gateway: { user: 'user-hash', tags: ['feature:chat'] } } },
    }
    const out = uncachedStepSelection(selection) as { model: { provider: string; modelId: string }; modelContextWindowTokens: number; modelOptions: unknown }
    expect(out.model.provider).toBe('gateway')
    expect(out.model.modelId).toBe('anthropic/claude-sonnet-5.5')
    expect(out.modelContextWindowTokens).toBe(250_000)
    expect(out.modelOptions).toEqual(selection.modelOptions)
    // step.started then names the live model `gateway/<slug>`: billed under the slug.
    expect(gatewaySlugOf(`${out.model.provider}/${out.model.modelId}`)).toBe('anthropic/claude-sonnet-5.5')
    // A bare string selection too.
    const bare = uncachedStepSelection('anthropic/claude-haiku-5.5') as { model: { modelId: string } }
    expect(bare.model.modelId).toBe('anthropic/claude-haiku-5.5')
  })

  it('returns a live model (the browser dispatch adapter) unchanged', () => {
    const live = { model: { provider: 'gateway', modelId: 'deepseek/deepseek-v4-flash' } }
    expect(uncachedStepSelection(live as never)).toBe(live)
  })
})

describe('withTurnCacheRule: which steps', () => {
  const SELECTION = { model: 'anthropic/claude-haiku-5.5', modelContextWindowTokens: 250_000 }
  const step = (stepIndex: number) => ({ type: 'step.started', data: { turnId: 't-1', sequence: 1, stepIndex } })
  const firstStepMessages = [{ role: 'user', content: 'earlier' }, { role: 'assistant', content: 'reply' }, { role: 'user', content: 'A background update.' }]
  const secondStepMessages = [...firstStepMessages, { role: 'assistant', content: [{ type: 'tool-call' }] }, { role: 'tool', content: [] }]
  const isWrapped = (v: unknown) => typeof (v as { model?: unknown }).model === 'object'

  it('wraps the first step of a main-agent turn whose spec said skip', () => {
    expect(isWrapped(withTurnCacheRule(SELECTION, 'main', true, step(0), firstStepMessages))).toBe(true)
  })

  it('keeps every later step as before: they read the cache the turn writes from its second call', () => {
    // eve reports 0 for step 1 (resolver-step.ts); the assistant message after the turn's user message tells them apart.
    expect(withTurnCacheRule(SELECTION, 'main', true, step(0), secondStepMessages)).toBe(SELECTION)
    expect(withTurnCacheRule(SELECTION, 'main', true, step(1), secondStepMessages)).toBe(SELECTION)
    expect(withTurnCacheRule(SELECTION, 'main', true, step(4), secondStepMessages)).toBe(SELECTION)
  })

  it('never on a turn whose spec did not say skip (the person\'s own messages): byte for byte the selection', () => {
    expect(withTurnCacheRule(SELECTION, 'main', false, step(0), firstStepMessages)).toBe(SELECTION)
  })

  it('never for a helper, nor without a step index', () => {
    expect(withTurnCacheRule(SELECTION, 'helper', true, step(0), firstStepMessages)).toBe(SELECTION)
    expect(withTurnCacheRule(SELECTION, 'main', true, undefined, firstStepMessages)).toBe(SELECTION)
    expect(withTurnCacheRule(SELECTION, 'main', true, { data: {} }, firstStepMessages)).toBe(SELECTION)
  })

  it('reads the spec\'s word strictly: only exactly \'skip\'', () => {
    expect(firstStepUncachedFromSpec({ firstStepCache: 'skip' })).toBe(true)
    for (const spec of [null, undefined, {}, { firstStepCache: true }, { firstStepCache: 'SKIP' }, 'skip']) {
      expect(firstStepUncachedFromSpec(spec), JSON.stringify(spec)).toBe(false)
    }
  })
})
