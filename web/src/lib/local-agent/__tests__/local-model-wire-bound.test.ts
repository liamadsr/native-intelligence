/**
 * A conversation turn's view for the computer's 32K window
 * (docs/plans/models-and-jobs.md, "Built: conversations on a local model"):
 * the instructions and tools whole, long tool results cut, the newest
 * messages that fit starting at one of the person's own, and a note saying
 * what was left out. The session itself is never compacted. Plus what a
 * local chat call may not be offered: the off-server tools and the cloud
 * browser.
 */
import { describe, expect, it } from 'vitest'
import {
  localWindowTokens,
  boundChatRequest,
  cleanChatRequest,
  LOCAL_ANSWER_RESERVE_TOKENS,
  LOCAL_MODEL_WINDOW_TOKENS,
  LOCAL_TOOL_RESULT_CHARS,
  type ChatMessage,
  type LocalChatRequest,
} from '../local-model-wire'
import { withheldOnLocalChat } from '../off-server-tools'

const words = (tokens: number) => 'x'.repeat(tokens * 4)
const tokensOf = (r: LocalChatRequest) => Math.ceil(JSON.stringify(r.messages).length / 4) + (r.tools ? Math.ceil(JSON.stringify(r.tools).length / 4) : 0)
const turn = (i: number, size: number): ChatMessage[] => [
  { role: 'user', content: `ask ${i} ${words(size)}` },
  { role: 'assistant', content: null, tool_calls: [{ id: `c${i}`, type: 'function', function: { name: 'list_actions', arguments: '{}' } }] },
  { role: 'tool', tool_call_id: `c${i}`, content: `result ${i} ${words(size)}` },
  { role: 'assistant', content: `answer ${i}` },
]
const request = (messages: ChatMessage[], tools = 0): LocalChatRequest => ({
  messages: [{ role: 'system', content: `rules ${words(3_000)}` }, ...messages],
  ...(tools ? { tools: [{ type: 'function' as const, function: { name: 'list_actions', description: words(tools) } }] } : {}),
})

describe('boundChatRequest', () => {
  it('a short conversation passes untouched', () => {
    const r = request([...turn(1, 100), ...turn(2, 100)])
    const out = boundChatRequest(r, LOCAL_MODEL_WINDOW_TOKENS)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.dropped).toBe(0)
    expect(out.request.messages).toEqual(r.messages)
  })

  it('a long one keeps the system, the newest turns that fit from a person’s message, and says what it left out', () => {
    const turns = Array.from({ length: 30 }, (_, i) => turn(i, 600)).flat()
    const out = boundChatRequest(request(turns, 4_000), LOCAL_MODEL_WINDOW_TOKENS)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const msgs = out.request.messages
    expect(msgs[0].content!.startsWith('rules ')).toBe(true)
    expect(msgs[1].role).toBe('system')
    expect(msgs[1].content).toContain(`${out.dropped} earlier messages are left out`)
    expect(msgs[2].role).toBe('user')
    expect(msgs.at(-1)!.content).toBe('answer 29')
    expect(out.dropped % 4).toBe(0)
    expect(tokensOf(out.request)).toBeLessThanOrEqual(LOCAL_MODEL_WINDOW_TOKENS - LOCAL_ANSWER_RESERVE_TOKENS + 200)
  })

  it('a tool result longer than the cap is cut, and says so', () => {
    const out = boundChatRequest(request(turn(1, 10_000)), LOCAL_MODEL_WINDOW_TOKENS)
    expect(out.ok).toBe(true)
    if (!out.ok) return
    const tool = out.request.messages.find((m) => m.role === 'tool')!
    expect(tool.content!.length).toBeLessThan(LOCAL_TOOL_RESULT_CHARS + 400)
  })

  it('instructions and tools that leave no room for the conversation: refused in plain words', () => {
    const out = boundChatRequest(request(turn(1, 10), 26_000), LOCAL_MODEL_WINDOW_TOKENS)
    expect(out).toEqual({ ok: false, message: expect.stringContaining('don’t leave room') })
  })

  it('a newest message that can’t fit even with results cut: refused, never sent half', () => {
    const out = boundChatRequest(request([{ role: 'user', content: words(40_000) }]), LOCAL_MODEL_WINDOW_TOKENS)
    expect(out).toEqual({ ok: false, message: 'This turn has grown too large for the model on your computer.' })
  })
})

describe('a local chat call’s tools', () => {
  it('the cloud browser and the off-server tools are withheld from the computer', () => {
    for (const name of ['open_browser', 'run_browser_task']) expect(withheldOnLocalChat(name), name).toBe(true)
    expect(withheldOnLocalChat('list_actions')).toBe(false)
    const body = { messages: [{ role: 'user', content: 'hi' }], tools: [{ type: 'function', function: { name: 'open_browser' } }, { type: 'function', function: { name: 'list_actions' } }] }
    const cleaned = cleanChatRequest(body, JSON.stringify(body).length, withheldOnLocalChat)
    expect(cleaned.ok).toBe(true)
    if (cleaned.ok) expect(cleaned.request.tools!.map((t) => t.function.name)).toEqual(['list_actions'])
  })
})

describe('the window a turn is bounded to', () => {
  it('the computer’s reading of the model’s window, kept between the assumed 32K and the cap; else the assumed', () => {
    expect(localWindowTokens(null)).toBe(LOCAL_MODEL_WINDOW_TOKENS)
    expect(localWindowTokens(40_960)).toBe(40_960)
    expect(localWindowTokens(4_096)).toBe(LOCAL_MODEL_WINDOW_TOKENS)
    expect(localWindowTokens(1_000_000)).toBe(131_072)
    expect(localWindowTokens(Number.NaN)).toBe(LOCAL_MODEL_WINDOW_TOKENS)
  })
})
