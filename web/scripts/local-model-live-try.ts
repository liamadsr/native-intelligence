/**
 * The live try of a server job's model call on the person's computer
 * (docs/plans/models-and-jobs.md, phase 4), without a database or a deploy:
 * one call, shaped as the job's agent posts it, through the app's wire code
 * and the desktop app's answering code, and back.
 *
 *   1. the request an eve agent's OpenAI-compatible model posts to the app's
 *      local-model route (stream on, the `local-model/computer` slug, a
 *      system and a user message, one tool), cleaned by `cleanChatRequest`
 *      exactly as the route cleans it;
 *   2. handed to the desktop's `local_models_call` code (Rust,
 *      src/local_agent/model_calls.rs, its ignored `live_try` test): the body
 *      it builds (allowed fields only, the chosen model, no stream) and its
 *      POST (content-type only, no proxy, no redirect, size and time caps);
 *   3. the answer checked by `checkChatReply` and turned into the stream the
 *      agent asked for (`completionAsSse`), as the route does.
 *
 * Fake (the default; starts nothing real):
 *   cd web && npx tsx scripts/local-model-live-try.ts
 * A loopback stand-in for Ollama answers with a tool call, and records what
 * it was sent; the script checks that nothing but the request reached it.
 *
 * Real (a later step; the model on this computer answers, no data leaves it):
 *   cd web && npx tsx scripts/local-model-live-try.ts --real ollama:qwen3:32b
 * (or lmstudio:<model>, or added:http://192.168.1.20:11434:<model>, or
 * job:ollama:<model> for a job's own model: nothing chosen on the computer,
 * that server allowed for jobs, the model named in the request as the route
 * names it, its window read and checked before the call). The
 * desktop's whole check runs: on macOS the fixed-port server must be its
 * maker's signed app, an added server a private address that lists the model.
 */
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingHttpHeaders } from 'node:http'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { checkChatReply, cleanChatRequest, completionAsSse } from '../src/lib/local-agent/local-model-wire'

const DESKTOP = resolve(__dirname, '../../desktop/src-tauri')
const args = process.argv.slice(2)
const realAt = args.indexOf('--real')
const real = realAt >= 0 ? args[realAt + 1] : null
if (realAt >= 0 && !real) throw new Error('--real takes ollama:<model>, lmstudio:<model>, added:<url>:<model> or job:<server>:<model>')
// A job's own model: `job:<server>:<model>`.
const job = real?.startsWith('job:') ? { server: real.split(':')[1], model: real.split(':').slice(2).join(':') } : null
// The model the computer runs: after `ollama:` / `lmstudio:`, or after an added server's address.
const MODEL = !real ? 'qwen3:32b' : job ? job.model : real.startsWith('added:') ? real.slice(real.lastIndexOf(':') + 1) : real.slice(real.indexOf(':') + 1)

// 1. What the job's agent posts (made-up content).
const posted = {
  model: 'local-model/computer',
  stream: true,
  stream_options: { include_usage: true },
  user: 'not-for-the-computer',
  messages: [
    { role: 'system', content: 'You help a small design studio keep track of its week. Use the tools when you need data.' },
    { role: 'user', content: [{ type: 'text', text: 'What is due for Fernhill Studio this week? Look it up.' }] },
  ],
  tools: [
    {
      type: 'function',
      function: { name: 'ni_list_actions', description: 'List open actions', parameters: { type: 'object', properties: { due_before: { type: 'string' } } } },
    },
  ],
  temperature: 0.2,
}
const raw = JSON.stringify(posted)
const cleaned = cleanChatRequest(posted, Buffer.byteLength(raw))
if (!cleaned.ok) throw new Error(`the route would refuse it: ${cleaned.message}`)

// The fake model server: one answer, a tool call, and a record of what it got.
let seen: { method: string; url: string; headers: IncomingHttpHeaders; body: Record<string, unknown> } | null = null
const fake = createServer((req, res) => {
  let data = ''
  req.on('data', (c) => (data += c))
  req.on('end', () => {
    seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: JSON.parse(data || '{}') }
    res.setHeader('content-type', 'application/json')
    res.end(
      JSON.stringify({
        id: 'chatcmpl-fake',
        object: 'chat.completion',
        model: MODEL,
        choices: [
          {
            index: 0,
            message: { role: 'assistant', content: null, tool_calls: [{ id: 'call_1', type: 'function', function: { name: 'ni_list_actions', arguments: '{"due_before":"2026-12-12"}' } }] },
            finish_reason: 'tool_calls',
          },
        ],
        usage: { prompt_tokens: 128, completion_tokens: 21, total_tokens: 149 },
      }),
    )
  })
})

async function main() {
  const dir = mkdtempSync(join(tmpdir(), 'ni-live-try-'))
  const requestFile = join(dir, 'request.json')
  const replyFile = join(dir, 'reply.json')
  writeFileSync(requestFile, JSON.stringify(cleaned.ok ? cleaned.request : null))

  const env: Record<string, string> = { ...(process.env as Record<string, string>), NI_LIVE_TRY_REQUEST: requestFile, NI_LIVE_TRY_REPLY: replyFile }
  if (job) {
    env.NI_LIVE_TRY_CHOICE = `job:${job.model}`
    env.NI_LIVE_TRY_ALLOW = job.server
  } else if (real) {
    env.NI_LIVE_TRY_CHOICE = real
  } else {
    await new Promise<void>((ok) => fake.listen(0, '127.0.0.1', ok))
    const port = (fake.address() as { port: number }).port
    env.NI_LIVE_TRY_BASE = `http://127.0.0.1:${port}/v1`
    env.NI_LIVE_TRY_MODEL = MODEL
  }

  // 2. The desktop's answering code.
  console.log(`[live-try] ${real ? `real: ${real}` : 'fake loopback server'}; running the desktop's local_models_call code…`)
  // Async: the fake server answers from this process's event loop while cargo runs.
  const run = await new Promise<{ status: number | null; output: string }>((done) => {
    const child = spawn('cargo', ['test', '--lib', 'local_agent::model_calls::tests::live_try', '--', '--ignored', '--exact', '--nocapture'], {
      cwd: DESKTOP,
      env: env as NodeJS.ProcessEnv,
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    let output = ''
    child.stdout.on('data', (c) => (output += c))
    child.stderr.on('data', (c) => (output += c))
    child.on('close', (status) => done({ status, output }))
  })
  if (run.status !== 0) throw new Error(`the desktop side failed:\n${run.output}`)
  // The desktop's own line for a job's own model: what it answered and the window it read.
  for (const line of run.output.split('\n')) if (line.startsWith('[live-try]')) console.log(line)
  const out = JSON.parse(readFileSync(replyFile, 'utf8')) as { reply?: unknown; reason?: string }
  if (out.reason) throw new Error(`the desktop refused or failed the call: ${out.reason}`)

  if (!real) {
    const s = seen as typeof seen | null
    if (!s) throw new Error('the fake server got nothing')
    const banned = Object.keys(s.headers).filter((h) => h === 'authorization' || h === 'cookie' || h.startsWith('x-') || h === 'origin')
    const extra = Object.keys(s.body).filter((k) => !['model', 'stream', 'messages', 'tools', 'temperature'].includes(k))
    const checks: Array<[string, boolean]> = [
      ['POST /v1/chat/completions', s.method === 'POST' && s.url === '/v1/chat/completions'],
      ['no key, cookie, origin or x- header', banned.length === 0],
      [`model is the one picked (${MODEL})`, s.body.model === MODEL],
      ['answered whole (stream false)', s.body.stream === false],
      ['nothing but the cleaned request', extra.length === 0],
    ]
    for (const [what, ok] of checks) console.log(`[live-try] ${ok ? 'ok  ' : 'FAIL'} ${what}`)
    if (checks.some(([, ok]) => !ok)) throw new Error(`the fake server saw ${JSON.stringify({ headers: s.headers, body: s.body })}`)
  }

  // 3. The route's check, and the stream the agent asked for.
  const checked = checkChatReply(out.reply, cleaned.ok ? cleaned.toolNames : [], MODEL)
  if (!checked.ok) throw new Error(`the route would answer 502: ${checked.message}`)
  const c = checked.completion
  const sse = completionAsSse(c)
  console.log(`[live-try] ok   the answer: ${c.choices[0].message.content ?? ''}${(c.choices[0].message.tool_calls ?? []).map((t) => ` ${t.function.name}(${t.function.arguments})`).join('')}`)
  console.log(`[live-try] ok   finish ${c.choices[0].finish_reason}, ${c.usage.prompt_tokens} + ${c.usage.completion_tokens} tokens (logged at no cost)`)
  console.log(`[live-try] ok   streamed back as ${sse.split('\n\n').filter(Boolean).length} events, ending ${sse.trim().endsWith('data: [DONE]') ? '[DONE]' : '(no [DONE]!)'}`)
}

main().then(
  () => process.exit(0),
).catch((e) => {
  fake.close()
  console.error(`[live-try] ${e instanceof Error ? e.message : String(e)}`)
  process.exit(1)
})
