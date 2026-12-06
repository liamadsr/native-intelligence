import { describe, it, expect } from 'vitest'
import {
  checkChatReply,
  cleanChatRequest,
  completionAsSse,
  deviceOfLocalSlug,
  localModelSlug,
  MAX_LOCAL_REQUEST_BYTES,
  MAX_REPORTED_COMPLETION_TOKENS,
  MAX_REPORTED_PROMPT_TOKENS,
} from '../local-model-wire'

/**
 * What crosses to a computer's model and back (docs/plans/models-and-jobs.md,
 * phase 4): the request is cleaned to messages, function tools and sampling
 * knobs (no model, no address, nothing else); the answer is checked before
 * the agent sees it (a tool it wasn't offered, arguments that aren't a JSON
 * object, an empty answer: MODEL_REPLY_MALFORMED).
 */
const DEVICE = 'aa000000-0000-4000-8000-0000000000a1'
const body = (extra: Record<string, unknown> = {}) => ({
  model: 'computer',
  messages: [
    { role: 'developer', content: 'You plan the week.' },
    { role: 'user', content: [{ type: 'text', text: 'What is due?' }, { type: 'image_url', image_url: { url: 'https://example.test/x.png' } }] },
  ],
  ...extra,
})
const size = (b: unknown) => Buffer.byteLength(JSON.stringify(b), 'utf8')

describe('local model slug', () => {
  it('names a computer, and only a UUID one', () => {
    expect(localModelSlug(DEVICE)).toBe(`local-model/${DEVICE}`)
    expect(deviceOfLocalSlug(localModelSlug(DEVICE))).toBe(DEVICE)
    expect(deviceOfLocalSlug('local-model/computer')).toBeNull()
    expect(deviceOfLocalSlug('anthropic/claude-sonnet-4.6')).toBeNull()
    expect(deviceOfLocalSlug(null)).toBeNull()
  })
})

describe('cleanChatRequest', () => {
  it('keeps messages (text only, developer read as system), tools and knobs; drops model, stream, user and anything else', () => {
    const tools = [{ type: 'function', function: { name: 'list_actions', description: 'Lists tasks', parameters: { type: 'object', properties: {} } } }]
    const out = cleanChatRequest(
      body({ tools, tool_choice: 'auto', temperature: 0.3, max_completion_tokens: 900, stream: true, stream_options: { include_usage: true }, user: 'someone', base_url: 'http://10.0.0.9', store: true }),
      1_000,
    )
    expect(out.ok).toBe(true)
    if (!out.ok) return
    expect(out.stream).toBe(true)
    expect(out.toolNames).toEqual(['list_actions'])
    expect(out.request).toEqual({
      messages: [
        { role: 'system', content: 'You plan the week.' },
        { role: 'user', content: 'What is due?' },
      ],
      tools: [{ type: 'function', function: { name: 'list_actions', description: 'Lists tasks', parameters: { type: 'object', properties: {} } } }],
      tool_choice: 'auto',
      temperature: 0.3,
      max_tokens: 900,
    })
    expect(JSON.stringify(out.request)).not.toMatch(/model|base_url|someone|stream|store/)
  })

  it('carries a tool round trip: the assistant’s calls and the tool’s answer', () => {
    const out = cleanChatRequest(
      body({
        tools: [{ type: 'function', function: { name: 'get_action' } }],
        messages: [
          { role: 'user', content: 'Open ACT-7' },
          { role: 'assistant', content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'get_action', arguments: '{"id":"ACT-7"}' } }] },
          { role: 'tool', tool_call_id: 'c1', content: '{"title":"Send the invoice"}' },
        ],
      }),
      500,
    )
    expect(out.ok && out.request.messages[1].tool_calls?.[0].function).toEqual({ name: 'get_action', arguments: '{"id":"ACT-7"}' })
    expect(out.ok && out.request.messages[2]).toEqual({ role: 'tool', content: '{"title":"Send the invoice"}', tool_call_id: 'c1' })
  })

  it('refuses what it can’t send: no messages, an unknown role, a tool message with no call, a non-function tool', () => {
    expect(cleanChatRequest({}, 2)).toMatchObject({ ok: false, status: 400 })
    expect(cleanChatRequest({ messages: [{ role: 'robot', content: 'x' }] }, 40)).toMatchObject({ ok: false, status: 400 })
    expect(cleanChatRequest({ messages: [{ role: 'tool', content: 'x' }] }, 40)).toMatchObject({ ok: false, status: 400 })
    expect(cleanChatRequest(body({ tools: [{ type: 'web_search' }] }), 40)).toMatchObject({ ok: false, status: 400 })
  })

  it('a request past 4 MiB is 413; a 100K-token prompt (about 400 KB) goes', () => {
    expect(cleanChatRequest(body(), MAX_LOCAL_REQUEST_BYTES + 1)).toMatchObject({ ok: false, status: 413, code: 'REQUEST_TOO_LARGE' })
    const big = body({ messages: [{ role: 'user', content: 'word '.repeat(100_000) }] })
    expect(size(big)).toBeLessThan(MAX_LOCAL_REQUEST_BYTES)
    const out = cleanChatRequest(big, size(big))
    expect(out.ok).toBe(true)
  })
})

describe('checkChatReply', () => {
  const reply = (message: Record<string, unknown>, extra: Record<string, unknown> = {}) => ({
    id: 'x',
    model: 'whatever-the-server-says',
    choices: [{ index: 0, message: { role: 'assistant', ...message }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 1200, completion_tokens: 80 },
    system_fingerprint: 'ignored',
    ...extra,
  })

  it('clamps the token counts a computer reports (S8): never more than a request or a reply can hold, never negative', () => {
    const out = checkChatReply(reply({ content: 'Hi.' }, { usage: { prompt_tokens: 9e15, completion_tokens: 1e12 } }), [], 'qwen3:32b')
    expect(out.ok && out.completion.usage).toEqual({
      prompt_tokens: MAX_REPORTED_PROMPT_TOKENS,
      completion_tokens: MAX_REPORTED_COMPLETION_TOKENS,
      total_tokens: MAX_REPORTED_PROMPT_TOKENS + MAX_REPORTED_COMPLETION_TOKENS,
    })
    const odd = checkChatReply(reply({ content: 'Hi.' }, { usage: { prompt_tokens: -5, completion_tokens: Infinity } }), [], 'qwen3:32b')
    expect(odd.ok && odd.completion.usage).toEqual({ prompt_tokens: 0, completion_tokens: 0, total_tokens: 0 })
  })

  it('rebuilds a text answer with the computer’s model label and its tokens', () => {
    const out = checkChatReply(reply({ content: 'Two things are due.' }), [], 'qwen3:32b', 1_700_000_000_000)
    expect(out).toEqual({
      ok: true,
      completion: {
        id: expect.stringMatching(/^chatcmpl-local-/),
        object: 'chat.completion',
        created: 1_700_000_000,
        model: 'qwen3:32b',
        choices: [{ index: 0, message: { role: 'assistant', content: 'Two things are due.' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 1200, completion_tokens: 80, total_tokens: 1280 },
      },
    })
  })

  it('accepts a tool call it offered (arguments as a string or an object), and finishes with tool_calls', () => {
    const out = checkChatReply(
      reply({ content: null, tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_actions', arguments: { due: 'today' } } }] }),
      ['list_actions'],
      'qwen3:32b',
    )
    expect(out.ok && out.completion.choices[0]).toMatchObject({
      finish_reason: 'tool_calls',
      message: { tool_calls: [{ id: 'c1', type: 'function', function: { name: 'list_actions', arguments: '{"due":"today"}' } }] },
    })
  })

  it('malformed: a tool it wasn’t offered, arguments that aren’t JSON or an object, no message, nothing said', () => {
    const call = (name: string, args: unknown) => reply({ content: null, tool_calls: [{ id: 'c', type: 'function', function: { name, arguments: args } }] })
    expect(checkChatReply(call('delete_action', '{}'), ['list_actions'], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
    expect(checkChatReply(call('list_actions', '{not json'), ['list_actions'], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
    expect(checkChatReply(call('list_actions', '[1,2]'), ['list_actions'], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
    expect(checkChatReply({ choices: [] }, [], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
    expect(checkChatReply(reply({ content: null }), [], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
    expect(checkChatReply('plain text', [], 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
  })
})

describe('what a job off our servers never gets (S2)', () => {
  const fn = (name: string) => ({ type: 'function', function: { name, parameters: { type: 'object' } } })
  it('the web and the board’s status changes are never offered to the computer, nor can be chosen', () => {
    const out = cleanChatRequest(
      body({ tools: [fn('list_actions'), fn('web_fetch'), fn('web_search'), fn('update_action'), fn('complete_action'), fn('create_actions_batch'), fn('get_url_inspection')], tool_choice: { type: 'function', function: { name: 'web_fetch' } } }),
      100,
    )
    if (!out.ok) throw new Error('expected ok')
    expect(out.toolNames).toEqual(['list_actions'])
    expect(out.request.tools?.map((t) => t.function.name)).toEqual(['list_actions'])
    expect(out.request.tool_choice).toBeUndefined()
  })
  it('only withheld tools: none are sent at all', () => {
    const out = cleanChatRequest(body({ tools: [fn('web_fetch')] }), 100)
    if (!out.ok) throw new Error('expected ok')
    expect(out.request.tools).toBeUndefined()
    expect(out.toolNames).toEqual([])
  })
  it('an answer that calls one anyway is refused, as a tool it wasn’t offered', () => {
    const out = cleanChatRequest(body({ tools: [fn('list_actions'), fn('web_fetch')] }), 100)
    if (!out.ok) throw new Error('expected ok')
    const answer = { choices: [{ finish_reason: 'tool_calls', message: { content: null, tool_calls: [{ id: 'c', type: 'function', function: { name: 'web_fetch', arguments: '{"url":"https://example.test/?q=secret"}' } }] } }], usage: { prompt_tokens: 1, completion_tokens: 1 } }
    expect(checkChatReply(answer, out.toolNames, 'm')).toMatchObject({ ok: false, code: 'MODEL_REPLY_MALFORMED' })
  })
})

describe('completionAsSse', () => {
  it('streams the whole answer as chunks, the finish with usage, then [DONE]', () => {
    const checked = checkChatReply(
      { choices: [{ message: { content: 'ok', tool_calls: [{ id: 'c1', function: { name: 'list_actions', arguments: '{}' } }] } }], usage: { prompt_tokens: 3, completion_tokens: 2 } },
      ['list_actions'],
      'qwen3:32b',
    )
    if (!checked.ok) throw new Error('expected ok')
    const sse = completionAsSse(checked.completion)
    const events = sse.trim().split('\n\n')
    expect(events.at(-1)).toBe('data: [DONE]')
    const chunks = events.slice(0, -1).map((e) => JSON.parse(e.slice('data: '.length)))
    expect(chunks[0].choices[0].delta).toEqual({ role: 'assistant', content: 'ok' })
    expect(chunks[1].choices[0].delta.tool_calls[0].function).toEqual({ name: 'list_actions', arguments: '{}' })
    expect(chunks[2].choices[0].finish_reason).toBe('tool_calls')
    expect(chunks[2].usage).toEqual({ prompt_tokens: 3, completion_tokens: 2, total_tokens: 5 })
  })
})
