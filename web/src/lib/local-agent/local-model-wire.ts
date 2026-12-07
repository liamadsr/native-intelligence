/**
 * The shapes of a server job's model call to a model on the person's computer
 * (docs/plans/models-and-jobs.md, phase 4): what the app forwards, what it
 * takes back. Pure; no I/O. Server and tests only.
 *
 * The agent (eve's AI SDK OpenAI chat model, agents/<agent>/lib/local-model.ts)
 * posts an OpenAI chat-completions request to the app's internal route
 * (src/app/api/internal/local-model/v1/chat/completions). The app keeps only
 * what a chat-completions call needs ({@link cleanChatRequest}: the messages,
 * the tools, a few sampling settings), never a model, an address, a key or a
 * header: the computer adds its own model and server, the one the person
 * confirmed there. The answer comes back whole (no streaming over the relay:
 * see the route's header) and is checked ({@link checkChatReply}) before eve
 * sees it, because what a model on someone's computer says is untrusted.
 * The tools a job never gets off our servers (off-server-tools.ts: the web,
 * the board's status changes) are never offered to the computer, so an
 * answer that calls one is refused as a tool it wasn't offered (S2).
 */
import { withheldOffServer } from './off-server-tools'

/** createOpenAI's `name` in the agents, the provider in usage rows: `local-model/<…>`. */
export const LOCAL_MODEL_PROVIDER = 'local-model'

/** A utility call signed to run on a computer's model: `local-model/<deviceId>`. */
export function localModelSlug(deviceId: string): string {
  return `${LOCAL_MODEL_PROVIDER}/${deviceId}`
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** The computer a `local-model/<deviceId>` slug names, or null for any other model. */
export function deviceOfLocalSlug(slug: string | null | undefined): string | null {
  const prefix = `${LOCAL_MODEL_PROVIDER}/`
  if (typeof slug !== 'string' || !slug.startsWith(prefix)) return null
  const id = slug.slice(prefix.length)
  return UUID.test(id) ? id : null
}

/**
 * The largest request forwarded: 4 MiB of JSON. A 100K-token prompt is about
 * 400 KB of text, and a work run's tool schemas a few hundred KB more, so a
 * real call fits with room; above it the route answers 413 and eve's step
 * fails with that sentence (the job's own context limit keeps it from
 * happening: eve compacts at the local window, LOCAL_WINDOW_TOKENS).
 */
export const MAX_LOCAL_REQUEST_BYTES = 4 * 1024 * 1024
/**
 * The window a computer's model is assumed to run with: the least the
 * Engines tab's check accepts (phase 2). The agents' copies of
 * lib/local-model.ts and the utility spec say the same (drift-tested).
 */
export const LOCAL_MODEL_WINDOW_TOKENS = 32_000
/**
 * The most of a reported window a conversation turn's view is bounded to: a
 * larger window costs the computer more time per call than a turn is worth.
 */
export const LOCAL_MODEL_WINDOW_CAP_TOKENS = 131_072

/**
 * The window a turn's view is bounded to: the computer's reading of the
 * model's window when it has one (an app with `localModelPerJob` reads it
 * before each call, and refuses a model under 32,768), kept between the
 * assumed window and the cap; else the assumed window. Pure.
 */
export function localWindowTokens(reported: number | null | undefined): number {
  if (typeof reported !== 'number' || !Number.isFinite(reported)) return LOCAL_MODEL_WINDOW_TOKENS
  return Math.min(LOCAL_MODEL_WINDOW_CAP_TOKENS, Math.max(LOCAL_MODEL_WINDOW_TOKENS, Math.floor(reported)))
}
/** The largest answer taken back from the computer: 1 MiB. */
export const MAX_LOCAL_REPLY_BYTES = 1024 * 1024

type Json = null | boolean | number | string | Json[] | { [k: string]: Json }
export type ChatMessage = { role: 'system' | 'user' | 'assistant' | 'tool'; content: string | null; name?: string; tool_call_id?: string; tool_calls?: ChatToolCall[] }
export type ChatToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } }
export type ChatTool = { type: 'function'; function: { name: string; description?: string; parameters?: { [k: string]: Json } } }

/** What the computer is asked: OpenAI chat completions minus `model`, `stream` and anything else. */
export interface LocalChatRequest {
  messages: ChatMessage[]
  tools?: ChatTool[]
  tool_choice?: 'auto' | 'none' | 'required' | { type: 'function'; function: { name: string } }
  temperature?: number
  top_p?: number
  max_tokens?: number
  stop?: string[]
  seed?: number
  response_format?: { type: 'text' | 'json_object' } | { type: 'json_schema'; json_schema: { [k: string]: Json } }
}

export type CleanedRequest =
  | { ok: true; request: LocalChatRequest; stream: boolean; toolNames: string[] }
  | { ok: false; status: 400 | 413; code: 'BAD_REQUEST' | 'REQUEST_TOO_LARGE'; message: string }

const ROLES = new Set(['system', 'developer', 'user', 'assistant', 'tool'])
const TOOL_NAME = /^[A-Za-z0-9_.-]{1,128}$/

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v)
const num = (v: unknown, min: number, max: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined

/** A message's content as text: a string, or the text parts of an array (other parts are left out: a local model reads text). */
function textOf(content: unknown): string | null {
  if (content === null || content === undefined) return null
  if (typeof content === 'string') return content
  if (Array.isArray(content)) {
    const texts = content.filter((p) => isObj(p) && (p.type === 'text' || p.type === 'input_text') && typeof p.text === 'string').map((p) => (p as { text: string }).text)
    return texts.join('\n')
  }
  return null
}

function cleanToolCalls(raw: unknown): ChatToolCall[] | undefined {
  if (!Array.isArray(raw)) return undefined
  const out: ChatToolCall[] = []
  for (const c of raw) {
    if (!isObj(c) || !isObj(c.function)) continue
    const name = c.function.name
    if (typeof name !== 'string' || !TOOL_NAME.test(name)) continue
    const args = typeof c.function.arguments === 'string' ? c.function.arguments : JSON.stringify(c.function.arguments ?? {})
    out.push({ id: typeof c.id === 'string' && c.id ? c.id.slice(0, 128) : `call_${out.length}`, type: 'function', function: { name, arguments: args } })
  }
  return out.length > 0 ? out : undefined
}

/**
 * The request the computer gets, from what the agent posted: the messages
 * (text only; `developer` read as `system`), the tools (functions: a name, a
 * description, a JSON schema), and the sampling settings a local server
 * honours. Everything else is dropped, `model` and `stream` included: the
 * computer runs its own confirmed model, and answers whole. `stream` is
 * remembered only so the route can answer the agent in the form it asked.
 * Pure.
 */
export function cleanChatRequest(body: unknown, rawBytes: number, withheld: (name: string) => boolean = withheldOffServer): CleanedRequest {
  if (rawBytes > MAX_LOCAL_REQUEST_BYTES) {
    return { ok: false, status: 413, code: 'REQUEST_TOO_LARGE', message: `This model call is larger than the ${MAX_LOCAL_REQUEST_BYTES / (1024 * 1024)} MB a computer's model is sent.` }
  }
  const bad = (message: string): CleanedRequest => ({ ok: false, status: 400, code: 'BAD_REQUEST', message })
  if (!isObj(body)) return bad('Expected a JSON object')
  if (!Array.isArray(body.messages) || body.messages.length === 0) return bad('messages is required')
  const messages: ChatMessage[] = []
  for (const m of body.messages) {
    if (!isObj(m) || typeof m.role !== 'string' || !ROLES.has(m.role)) return bad('a message has no known role')
    const role = (m.role === 'developer' ? 'system' : m.role) as ChatMessage['role']
    const msg: ChatMessage = { role, content: textOf(m.content) }
    if (role === 'tool') {
      if (typeof m.tool_call_id !== 'string' || !m.tool_call_id) return bad('a tool message names no tool call')
      msg.tool_call_id = m.tool_call_id.slice(0, 128)
      if (msg.content === null) msg.content = ''
    }
    if (role === 'assistant') {
      const calls = cleanToolCalls(m.tool_calls)
      if (calls) msg.tool_calls = calls
    }
    if (typeof m.name === 'string' && TOOL_NAME.test(m.name)) msg.name = m.name
    messages.push(msg)
  }
  const request: LocalChatRequest = { messages }
  const toolNames: string[] = []
  if (Array.isArray(body.tools) && body.tools.length > 0) {
    const tools: ChatTool[] = []
    for (const t of body.tools) {
      if (!isObj(t) || t.type !== 'function' || !isObj(t.function)) return bad('only function tools can be sent to a computer’s model')
      const name = t.function.name
      if (typeof name !== 'string' || !TOOL_NAME.test(name)) return bad('a tool has no usable name')
      // Never offered to a computer's model (S2): its answer can't call it either (checkChatReply).
      if (withheld(name)) continue
      const tool: ChatTool = { type: 'function', function: { name } }
      if (typeof t.function.description === 'string') tool.function.description = t.function.description.slice(0, 8_000)
      if (isObj(t.function.parameters)) tool.function.parameters = t.function.parameters as { [k: string]: Json }
      tools.push(tool)
      toolNames.push(name)
    }
    if (tools.length > 0) request.tools = tools
  }
  const choice = body.tool_choice
  if (choice === 'auto' || choice === 'none' || choice === 'required') request.tool_choice = choice
  else if (isObj(choice) && choice.type === 'function' && isObj(choice.function) && typeof choice.function.name === 'string' && toolNames.includes(choice.function.name)) {
    request.tool_choice = { type: 'function', function: { name: choice.function.name } }
  }
  const temperature = num(body.temperature, 0, 2)
  if (temperature !== undefined) request.temperature = temperature
  const topP = num(body.top_p, 0, 1)
  if (topP !== undefined) request.top_p = topP
  const maxTokens = num(body.max_tokens, 1, 1_000_000) ?? num(body.max_completion_tokens, 1, 1_000_000)
  if (maxTokens !== undefined) request.max_tokens = Math.floor(maxTokens)
  const seed = num(body.seed, -(2 ** 31), 2 ** 31 - 1)
  if (seed !== undefined) request.seed = Math.floor(seed)
  if (typeof body.stop === 'string') request.stop = [body.stop]
  else if (Array.isArray(body.stop)) request.stop = body.stop.filter((s): s is string => typeof s === 'string').slice(0, 4)
  if (isObj(body.response_format)) {
    const rf = body.response_format
    if (rf.type === 'text' || rf.type === 'json_object') request.response_format = { type: rf.type }
    else if (rf.type === 'json_schema' && isObj(rf.json_schema)) request.response_format = { type: 'json_schema', json_schema: rf.json_schema as { [k: string]: Json } }
  }
  return { ok: true, request, stream: body.stream === true, toolNames }
}

/** Tokens reserved in a bounded chat call for the answer (boundChatRequest). */
export const LOCAL_ANSWER_RESERVE_TOKENS = 4_000
/** The most of one tool result a bounded chat call keeps, then the least when it must cut further. */
export const LOCAL_TOOL_RESULT_CHARS = 12_000
const LOCAL_TOOL_RESULT_MIN_CHARS = 3_000
/** The least room the conversation itself must have once the prompt and tools are in. */
const LOCAL_MIN_CONVERSATION_TOKENS = 1_500

export type BoundedChatRequest =
  | { ok: true; request: LocalChatRequest; dropped: number }
  | { ok: false; message: string }

/** chars/4, the estimate the app uses everywhere a tokenizer isn't at hand. */
const tokensOf = (text: string): number => Math.ceil(text.length / 4)
function messageTokens(m: ChatMessage): number {
  return tokensOf(m.content ?? '') + (m.tool_calls ? tokensOf(JSON.stringify(m.tool_calls)) : 0) + 4
}
function capToolResult(m: ChatMessage, max: number): ChatMessage {
  if (m.role !== 'tool' || !m.content || m.content.length <= max) return m
  return { ...m, content: `${m.content.slice(0, max)}\n[… the rest of this result was cut to fit the model on the person’s computer]` }
}

/**
 * A chat turn's call, bounded to the computer's window (docs/plans/models-and-jobs.md,
 * "Built: conversations on a local model"). The home thread's session keeps
 * our models' long window, so its history is never compacted down to 32K
 * for the computer's sake (a turn back on our models would have lost it):
 * instead each call sent to the computer is a VIEW of it. The system
 * messages and the tools always go; long tool results are cut; then the
 * newest messages that fit, starting at one of the person's messages so no
 * tool result loses the call it answers; and a note saying earlier messages
 * were left out. When even the newest turn can't fit, the call is refused
 * with a plain sentence. Pure.
 */
export function boundChatRequest(request: LocalChatRequest, windowTokens: number): BoundedChatRequest {
  const system = request.messages.filter((m) => m.role === 'system')
  const fixed = system.reduce((n, m) => n + messageTokens(m), 0) + (request.tools ? tokensOf(JSON.stringify(request.tools)) : 0)
  const budget = windowTokens - LOCAL_ANSWER_RESERVE_TOKENS - fixed
  const tooBig = 'This turn’s instructions and tools don’t leave room for the conversation in the model on your computer.'
  if (budget < LOCAL_MIN_CONVERSATION_TOKENS) return { ok: false, message: tooBig }
  for (const cap of [LOCAL_TOOL_RESULT_CHARS, LOCAL_TOOL_RESULT_MIN_CHARS]) {
    const rest = request.messages.filter((m) => m.role !== 'system').map((m) => capToolResult(m, cap))
    let used = 0
    let start = rest.length
    for (let i = rest.length - 1; i >= 0; i--) {
      const cost = messageTokens(rest[i])
      if (used + cost > budget) break
      used += cost
      start = i
    }
    // Start at one of the person's messages: a tool result is never kept without its call.
    while (start < rest.length && rest[start].role !== 'user') start++
    if (start >= rest.length) continue
    const dropped = start
    const note: ChatMessage[] = dropped > 0
      ? [{ role: 'system', content: `[${dropped} earlier message${dropped === 1 ? ' is' : 's are'} left out here to fit the model on the person’s computer. If something from earlier matters, ask the person or look it up.]` }]
      : []
    return { ok: true, request: { ...request, messages: [...system, ...note, ...rest.slice(start)] }, dropped }
  }
  return { ok: false, message: 'This turn has grown too large for the model on your computer.' }
}

/** What the agent gets back: an OpenAI chat completion, checked and rebuilt. */
export interface LocalChatCompletion {
  id: string
  object: 'chat.completion'
  created: number
  model: string
  choices: Array<{
    index: 0
    message: { role: 'assistant'; content: string | null; tool_calls?: ChatToolCall[] }
    finish_reason: 'stop' | 'length' | 'tool_calls' | 'content_filter'
  }>
  usage: { prompt_tokens: number; completion_tokens: number; total_tokens: number }
}

export type CheckedReply =
  | { ok: true; completion: LocalChatCompletion }
  | { ok: false; code: 'MODEL_REPLY_MALFORMED'; message: string }

const FINISH = new Set(['stop', 'length', 'tool_calls', 'content_filter'])
const nonNegInt = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0)

/**
 * The most tokens a computer may report for one call (S8): a token is at
 * least a byte, so a prompt can't hold more tokens than the request's bytes,
 * nor an answer more than the reply's. A computer's count is its word only;
 * the usage row takes it clamped to these.
 */
export const MAX_REPORTED_PROMPT_TOKENS = MAX_LOCAL_REQUEST_BYTES
export const MAX_REPORTED_COMPLETION_TOKENS = MAX_LOCAL_REPLY_BYTES

/**
 * The computer's answer, checked: one choice with an assistant message; each
 * tool call names a tool the request offered and carries a JSON object as its
 * arguments (a model that writes them as an object, not a string, is
 * forgiven: they are re-encoded). Anything else is MODEL_REPLY_MALFORMED: the
 * route answers 502 with that code, and the step fails with a plain sentence
 * rather than run a tool on a guess. The rebuilt answer carries nothing the
 * computer added beyond the message and the token counts. Pure.
 */
export function checkChatReply(reply: unknown, toolNames: readonly string[], modelLabel: string, now = Date.now()): CheckedReply {
  const bad = (message: string): CheckedReply => ({ ok: false, code: 'MODEL_REPLY_MALFORMED', message })
  if (!isObj(reply) || !Array.isArray(reply.choices) || reply.choices.length === 0) return bad('The model on your computer answered without a message.')
  const choice = reply.choices[0]
  if (!isObj(choice) || !isObj(choice.message)) return bad('The model on your computer answered without a message.')
  const msg = choice.message
  const content = typeof msg.content === 'string' ? msg.content : msg.content === null || msg.content === undefined ? null : textOf(msg.content)
  let toolCalls: ChatToolCall[] | undefined
  if (Array.isArray(msg.tool_calls) && msg.tool_calls.length > 0) {
    toolCalls = []
    for (const [i, c] of msg.tool_calls.entries()) {
      if (!isObj(c) || !isObj(c.function) || typeof c.function.name !== 'string') return bad('The model on your computer asked for a tool without naming it.')
      const name = c.function.name
      if (!toolNames.includes(name)) return bad(`The model on your computer asked for a tool it wasn’t offered (${name.slice(0, 64)}).`)
      let args: unknown = c.function.arguments ?? {}
      if (typeof args === 'string') {
        try {
          args = args.trim() === '' ? {} : JSON.parse(args)
        } catch {
          return bad(`The model on your computer wrote ${name}’s input as something other than JSON.`)
        }
      }
      if (!isObj(args)) return bad(`The model on your computer wrote ${name}’s input as something other than an object.`)
      toolCalls.push({ id: typeof c.id === 'string' && c.id ? c.id.slice(0, 128) : `call_${i}`, type: 'function', function: { name, arguments: JSON.stringify(args) } })
    }
  }
  if (content === null && !toolCalls) return bad('The model on your computer answered with nothing.')
  const finishRaw = typeof choice.finish_reason === 'string' ? choice.finish_reason : null
  const finish = toolCalls ? 'tool_calls' : finishRaw && FINISH.has(finishRaw) && finishRaw !== 'tool_calls' ? finishRaw : 'stop'
  const usage = isObj(reply.usage) ? reply.usage : {}
  const prompt = Math.min(nonNegInt(usage.prompt_tokens), MAX_REPORTED_PROMPT_TOKENS)
  const completion = Math.min(nonNegInt(usage.completion_tokens), MAX_REPORTED_COMPLETION_TOKENS)
  return {
    ok: true,
    completion: {
      id: `chatcmpl-local-${now.toString(36)}`,
      object: 'chat.completion',
      created: Math.floor(now / 1000),
      model: modelLabel,
      choices: [{ index: 0, message: { role: 'assistant', content, ...(toolCalls ? { tool_calls: toolCalls } : {}) }, finish_reason: finish as LocalChatCompletion['choices'][0]['finish_reason'] }],
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
    },
  }
}

/**
 * A whole completion as the server-sent events a streaming chat call expects
 * (the AI SDK's chat model asks for a stream when eve streams a step): the
 * role and text in one chunk, each tool call in one chunk, then the finish
 * and the usage, then `[DONE]`. Pure.
 */
export function completionAsSse(c: LocalChatCompletion): string {
  const base = { id: c.id, object: 'chat.completion.chunk', created: c.created, model: c.model }
  const msg = c.choices[0].message
  const chunks: unknown[] = []
  chunks.push({ ...base, choices: [{ index: 0, delta: { role: 'assistant', content: msg.content ?? '' }, finish_reason: null }] })
  for (const [index, call] of (msg.tool_calls ?? []).entries()) {
    chunks.push({ ...base, choices: [{ index: 0, delta: { tool_calls: [{ index, id: call.id, type: 'function', function: { name: call.function.name, arguments: call.function.arguments } }] }, finish_reason: null }] })
  }
  chunks.push({ ...base, choices: [{ index: 0, delta: {}, finish_reason: c.choices[0].finish_reason }], usage: c.usage })
  return chunks.map((ch) => `data: ${JSON.stringify(ch)}\n\n`).join('') + 'data: [DONE]\n\n'
}
