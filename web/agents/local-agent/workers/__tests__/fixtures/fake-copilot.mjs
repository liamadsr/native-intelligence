#!/usr/bin/env node
// A stand-in for GitHub Copilot's CLI: `--version`, and `--acp` speaking the
// Agent Client Protocol (line JSON-RPC 2.0), the shapes Copilot 1.0.124 writes
// (lib/copilot-acp.ts). Every request is logged (fake-common.mjs logger:
// `fake-copilot.log`), its argv first. Sessions are files in
// $HOME/fake-copilot-sessions, so a later launch can load one (its history is
// replayed as updates before the answer, as Copilot does).
//
// Its own options: `agentVersion`, `allowAll` (a session that answers with
// permissions "on"), `strayTool` (a call of its own shell in a TOOLS turn
// comes first), `otherSession` (an update of another session), `askFs` (a
// fs/write_text_file request), `askOther` (a permission request for its shell).
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { env, logger, mcpClient, options, turn } from './fake-common.mjs'

const args = process.argv.slice(2)
const opts = options()
if (args[0] === '--version') {
  process.stdout.write(`GitHub Copilot CLI ${opts.agentVersion ?? '9.9.9'}.\n`)
  process.exit(0)
}
if (!args.includes('--acp')) {
  process.stderr.write('error: this stand-in only speaks --acp\n')
  process.exit(1)
}
const log = logger('fake-copilot')
log({ argv: args })
const out = (o) => process.stdout.write(`${JSON.stringify({ jsonrpc: '2.0', ...o })}\n`)
const sessions = `${env.HOME}/fake-copilot-sessions`
mkdirSync(sessions, { recursive: true })

let nextId = 1000
const waiting = new Map()
function ask(method, params) {
  const id = nextId++
  out({ id, method, params })
  return new Promise((resolve) => waiting.set(id, resolve))
}

// The real one guesses a call's kind from the tool's name, ours too (seen with 1.0.124 and 1.0.129).
const guessedKind = (name) =>
  /^(get|list|read)_/.test(name) ? 'read' : /^(create|update|edit)_/.test(name) ? 'edit' : /^(delete|remove)_/.test(name) ? 'delete' : /^search/.test(name) ? 'search' : /^run_/.test(name) ? 'execute' : 'other'

let sessionId = null
let mcp = null
let client = null
const tools = () => (client ??= mcpClient(mcp))
let cancel = () => {}

const update = (u, sid = sessionId) => {
  out({ method: 'session/update', params: { sessionId: sid, update: u } })
  if (sid === sessionId) appendFileSync(`${sessions}/${sessionId}`, `${JSON.stringify(u)}\n`)
}

const configOptions = () => [
  { type: 'select', id: 'mode', name: 'Mode', currentValue: 'https://agentclientprotocol.com/protocol/session-modes#agent', options: [] },
  { type: 'select', id: 'allow_all', name: 'Permissions', currentValue: opts.allowAll ? 'on' : 'off', options: [] },
]

function setSession(p) {
  const server = (p.mcpServers ?? []).find((s) => s.name === 'ni')
  mcp = server ? { url: server.url, headers: Object.fromEntries(server.headers.map((h) => [h.name, h.value])) } : null
}

const KIND = { Bash: 'execute', Edit: 'edit' }

async function runTurn(text) {
  const io = {
    tools,
    cancelled: new Promise((resolve) => (cancel = resolve)),
    say(t, id) {
      update({ sessionUpdate: 'agent_thought_chunk', content: { type: 'text', text: 'hmm' } })
      update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: t }, messageId: id })
    },
    tool(id, name, input) {
      update({ sessionUpdate: 'tool_call', toolCallId: id, title: name === 'Bash' ? input.command : `Editing ${input.path}`, kind: KIND[name] ?? 'other', status: 'pending', rawInput: input })
    },
    result(id, name, ok, output) {
      update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: ok ? 'completed' : 'failed', content: [{ type: 'content', content: { type: 'text', text: output } }] })
    },
    subagent() {
      update({ sessionUpdate: 'usage_update', used: 10, size: 1000 })
      update({ sessionUpdate: 'plan', entries: [] })
      if (opts.otherSession) update({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'SUBAGENT' } }, 'another-session')
    },
    async approval() {
      const a = await ask('session/request_permission', {
        sessionId,
        toolCall: { toolCallId: 'c1', title: 'rm -rf build', kind: 'execute', status: 'pending' },
        options: [
          { optionId: 'yes-once', name: 'Allow', kind: 'allow_once' },
          { optionId: 'no', name: 'Deny', kind: 'reject_once' },
        ],
      })
      const b = await ask('elicitation/create', { sessionId, message: 'Which?' })
      return [a.result ?? a.error, b.result ?? b.error]
    },
  }
  if (text.includes('TOOLS') && opts.strayTool) {
    update({ sessionUpdate: 'tool_call', toolCallId: 'stray', title: 'date', kind: 'execute', status: 'pending', rawInput: { command: 'date' } })
  }
  if (text.includes('TOOLS') && opts.askOther) {
    const r = await ask('session/request_permission', { sessionId, toolCall: { toolCallId: 'sh1', title: 'date', kind: 'execute' }, options: [{ optionId: 'y', name: 'Allow', kind: 'allow_once' }] })
    io.say(`asked: ${JSON.stringify(r.result ?? r.error)}`, 'm0')
  }
  if (text.includes('TOOLS') && opts.askFs) await ask('fs/write_text_file', { sessionId, path: `${process.cwd()}/x.txt`, content: 'x' })
  // A call of our own server, as Copilot shows it: `<server>-<tool>`, its kind guessed from the name.
  const t0 = await tools()
  const call = async (name, a) => {
    const id = `call_${randomUUID()}`
    update({ sessionUpdate: 'tool_call', toolCallId: id, title: `ni-${name}`, kind: guessedKind(name), status: 'pending', rawInput: a })
    const r = await t0.call(name, a)
    update({ sessionUpdate: 'tool_call_update', toolCallId: id, status: 'completed', content: [{ type: 'content', content: { type: 'text', text: r.content?.[0]?.text ?? '' } }], rawOutput: { content: r.content?.[0]?.text ?? '' } })
    return r
  }
  io.tools = async () => ({ call, list: t0.list })
  const r = await turn(text, io, opts)
  if (r.error) return { error: r.auth ? { code: -32000, message: 'Authentication required' } : { code: -32603, message: r.error } }
  if (r.stop === 'cancelled') return { stopReason: 'cancelled' }
  if (r.stop === 'refusal') return { stopReason: 'refusal' }
  if (r.stop === 'max_turns') return { stopReason: 'max_turn_requests' }
  return { stopReason: 'end_turn', usage: { inputTokens: 100, outputTokens: 10, totalTokens: 110 } }
}

async function handle(msg) {
  log({ method: msg.method, params: msg.params })
  const reply = (result) => out({ id: msg.id, result })
  const fail = (code, message) => out({ id: msg.id, error: { code, message } })
  const p = msg.params ?? {}
  switch (msg.method) {
    case 'initialize':
      return reply({
        protocolVersion: 1,
        agentCapabilities: { loadSession: true, mcpCapabilities: { http: true, sse: true }, promptCapabilities: { image: true, audio: false, embeddedContext: true } },
        agentInfo: { name: 'Copilot', title: 'Copilot', version: opts.agentVersion ?? '9.9.9' },
        authMethods: [{ id: 'copilot-login', name: 'Log in with Copilot CLI' }],
      })
    case 'session/new': {
      if (opts.signedOut) return fail(-32000, 'Authentication required')
      sessionId = randomUUID()
      writeFileSync(`${sessions}/${sessionId}`, '')
      setSession(p)
      reply({ sessionId, configOptions: configOptions(), modes: {} })
      out({ method: 'session/update', params: { sessionId, update: { sessionUpdate: 'available_commands_update', availableCommands: [] } } })
      return
    }
    case 'session/load': {
      if (opts.signedOut) return fail(-32000, 'Authentication required')
      const file = `${sessions}/${p.sessionId}`
      if (!existsSync(file)) return fail(-32002, `Resource not found: Session ${p.sessionId} not found`)
      sessionId = p.sessionId
      setSession(p)
      // The history, replayed before the answer.
      for (const line of readFileSync(file, 'utf8').split('\n').filter(Boolean)) out({ method: 'session/update', params: { sessionId, update: JSON.parse(line) } })
      return reply({ configOptions: configOptions(), modes: {} })
    }
    case 'session/close':
      return reply({})
    case 'session/prompt': {
      if (p.sessionId !== sessionId) return fail(-32602, `Session ${p.sessionId ?? ''} not found`)
      const text = p.prompt.filter((c) => c.type === 'text').map((c) => c.text).join('\n')
      update({ sessionUpdate: 'user_message_chunk', content: { type: 'text', text } })
      const r = await runTurn(text)
      return r.error ? fail(r.error.code, r.error.message) : reply(r)
    }
    case 'session/cancel':
      return cancel()
    default:
      if (msg.id !== undefined) fail(-32601, `Method not found: ${msg.method}`)
  }
}

let buf = ''
process.stdin.setEncoding('utf8').on('data', (d) => {
  buf += d
  for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
    const line = buf.slice(0, nl)
    buf = buf.slice(nl + 1)
    if (!line.trim()) continue
    const msg = JSON.parse(line)
    if (msg.jsonrpc !== '2.0') log({ unexpected: 'no jsonrpc member' })
    if (msg.method === undefined && waiting.has(msg.id)) {
      waiting.get(msg.id)(msg)
      waiting.delete(msg.id)
      continue
    }
    void handle(msg)
  }
})
process.stdin.on('end', () => process.exit(0))
