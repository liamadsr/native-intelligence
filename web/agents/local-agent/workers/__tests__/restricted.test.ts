/**
 * A background job (LOCAL_AGENT_RESTRICTED): Native Intelligence's tools only,
 * none of the agent's own. Claude Code's restricted launch arguments and the
 * link's checks as it runs (against a stand-in process in this one: lines in,
 * lines out, no CLI), Codex refused before it starts, the driver's refusal by
 * the registry, the background manager tools and instructions, and the
 * restricted fence's network rules (the kernel's view is agent-profile.test.ts's).
 */
import { EventEmitter } from 'node:events'
import { PassThrough } from 'node:stream'
import { afterEach, describe, expect, it } from 'vitest'
import { SentenceError, type AgentProcess, type Launchers, type LinkEvents, type SessionParams } from '../lib/agent-link'
import { buildAgentProfile, type AgentProfileInput } from '../lib/agent-profile'
import { BACKGROUND_MAX_TURNS, BUILTIN_TOOLS, claudeArgs, claudeStreamLink, restrictedInitRefusal, restrictedToolAllowed } from '../lib/claude-stream'
import { RESTRICTED_OFF, codexAppServerLink, codexArgs, restrictedItemRefusal, restrictedThreadRefusal, restrictedVersionOk, threadParams, userAgentVersion } from '../lib/codex-app-server'
import { WorkerDriver } from '../lib/driver'
import { BACKGROUND_FINISH_NUDGE, BACKGROUND_INSTRUCTIONS, JOB_BRIEF_TOOL, backgroundInstructions } from '../lib/instructions'
import { BACKGROUND_MANAGER_TOOLS, MANAGER_TOOLS, createManagerTools, managerToolsFor } from '../lib/manager-tools'
import { BACKGROUND_SERVER_INSTRUCTIONS, handleRpcMessage, startManagerMcp } from '../lib/mcp-http'
import type { NormalizedEvent } from '../lib/protocol'
import { loadRegistry } from '../lib/registry'
import { linkHarness } from './fixtures/links'
const REGISTRY = loadRegistry()

const SESSION = '6f1d2c3b-4a5e-4f60-8172-93a4b5c6d7e8'
const params: SessionParams = { cwd: '/x/scratch', instructions: 'Be brief.', mcp: { name: 'ni', url: 'http://127.0.0.1:41234/mcp', token: 'tok' }, model: 'sonnet', effort: 'high', restricted: true }
const MCP_JSON = JSON.stringify({ mcpServers: { ni: { type: 'http', url: 'http://127.0.0.1:41234/mcp', headers: { Authorization: 'Bearer tok' } } } })
const GOOD_TOOLS = ['mcp__ni__report', 'mcp__ni__finish', `mcp__ni__${JOB_BRIEF_TOOL}`, 'EndConversation']

const cleanups: (() => Promise<void> | void)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

describe('claudeArgs, restricted', () => {
  it('starts Claude Code with none of its own tools, ours pre-approved, anything else denied without asking, no skills', () => {
    expect(claudeArgs(params, { start: SESSION })).toEqual([
      '-p',
      '--input-format',
      'stream-json',
      '--output-format',
      'stream-json',
      '--verbose',
      '--include-partial-messages',
      '--permission-mode',
      'dontAsk',
      '--tools',
      '',
      '--allowedTools',
      'mcp__ni__*',
      '--disallowedTools',
      BUILTIN_TOOLS.join(','),
      '--disable-slash-commands',
      // A work run's step bound (BACKGROUND_MAX_TURNS).
      '--max-turns',
      String(BACKGROUND_MAX_TURNS),
      '--setting-sources',
      'user',
      '--strict-mcp-config',
      '--mcp-config',
      MCP_JSON,
      '--append-system-prompt',
      'Be brief.',
      '--model',
      'sonnet',
      '--effort',
      'high',
      '--session-id',
      SESSION,
    ])
    expect(claudeArgs(params, { resume: SESSION }).slice(-2)).toEqual(['--resume', SESSION])
    expect(claudeArgs(params, { start: SESSION })).not.toContain('bypassPermissions')
    for (const t of ['Bash', 'Read', 'Write', 'Edit', 'MultiEdit', 'NotebookEdit', 'Glob', 'Grep', 'LS', 'WebFetch', 'WebSearch', 'Agent', 'Task', 'TodoWrite', 'Skill', 'Monitor', 'Workflow', 'PowerShell', 'ToolSearch']) {
      expect(BUILTIN_TOOLS).toContain(t)
    }
    // Not restricted: as before.
    const usual = claudeArgs({ ...params, restricted: false }, { start: SESSION })
    expect(usual).toEqual(expect.arrayContaining(['--permission-mode', 'bypassPermissions']))
    for (const f of ['--tools', '--allowedTools', '--disallowedTools', '--disable-slash-commands', '--max-turns', 'dontAsk']) expect(usual).not.toContain(f)
  })

  it('allows only our server’s tools and EndConversation', () => {
    expect(restrictedToolAllowed('mcp__ni__finish', 'ni')).toBe(true)
    expect(restrictedToolAllowed('EndConversation', 'ni')).toBe(true)
    for (const t of ['Bash', 'mcp__ni__', 'mcp__nix__finish', 'mcp__other__finish', 'mcp__ni', '', null, 3]) expect(restrictedToolAllowed(t, 'ni')).toBe(false)
    expect(restrictedInitRefusal({ tools: GOOD_TOOLS, mcp_servers: [{ name: 'ni', status: 'connected' }] }, 'ni')).toBeNull()
    expect(restrictedInitRefusal({ tools: [...GOOD_TOOLS, 'Bash'], mcp_servers: [{ name: 'ni' }] }, 'ni')).toBe('tools other than ours: Bash')
    expect(restrictedInitRefusal({ tools: GOOD_TOOLS, mcp_servers: [{ name: 'ni' }, { name: 'github' }] }, 'ni')).toBe('MCP servers other than ours: github')
    expect(restrictedInitRefusal({ mcp_servers: [{ name: 'ni' }] }, 'ni')).toBe('its init line lists no tools to check')
    expect(restrictedInitRefusal({ tools: GOOD_TOOLS, mcp_servers: 'ni' }, 'ni')).toMatch(/unreadable list of MCP servers/)
  })
})

/** A stand-in Claude Code process in this one: what the link writes is recorded, and the test writes its lines. */
class FakeClaude extends EventEmitter {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly kills: string[] = []
  readonly written: Record<string, unknown>[] = []

  constructor() {
    super()
    let buf = ''
    this.stdin.setEncoding('utf8')
    this.stdin.on('data', (chunk: string) => {
      buf += chunk
      for (let nl = buf.indexOf('\n'); nl !== -1; nl = buf.indexOf('\n')) {
        const msg = JSON.parse(buf.slice(0, nl)) as Record<string, unknown>
        buf = buf.slice(nl + 1)
        this.written.push(msg)
        const req = (msg.request ?? {}) as Record<string, unknown>
        if (msg.type === 'control_request' && req.subtype === 'initialize') {
          this.out({ type: 'control_response', response: { subtype: 'success', request_id: msg.request_id, response: { account: { email: 'person@example.com' } } } })
        }
      }
    })
  }

  out(line: object) {
    this.stdout.write(`${JSON.stringify(line)}\n`)
  }

  kill(signal: NodeJS.Signals = 'SIGTERM') {
    this.kills.push(signal)
    if (this.signalCode === null) {
      this.signalCode = signal
      setImmediate(() => {
        this.stdout.end()
        this.emit('close', null, signal)
      })
    }
    return true
  }
}

function claudeSetup(restricted = true) {
  const procs: FakeClaude[] = []
  const launchers: Launchers = {
    spawn: () => {
      const p = new FakeClaude()
      procs.push(p)
      return p as unknown as AgentProcess
    },
    run: async () => ({ code: 0, signal: null, stdout: '9.9.9 (Claude Code)\n', stderr: '' }),
  }
  const seen = { fatal: [] as string[], logs: [] as string[], toolStarts: [] as string[], errors: [] as string[] }
  const events: LinkEvents = {
    text: () => {},
    toolStart: (t) => seen.toolStarts.push(t.name),
    toolEnd: () => {},
    error: (m) => seen.errors.push(m),
    model: () => {},
    log: (l) => seen.logs.push(l),
    fatal: (m) => seen.fatal.push(m),
  }
  const link = claudeStreamLink(launchers, events, { label: 'Claude Code', setupTimeoutMs: 2000, ...(restricted ? { restricted: true } : {}) })
  cleanups.push(() => procs.forEach((p) => p.kill('SIGKILL')))
  return { link, seen, proc: () => procs[0] }
}

const init = (tools: unknown, servers: unknown = [{ name: 'ni', status: 'connected' }]) => ({ type: 'system', subtype: 'init', session_id: SESSION, model: 'claude-sonnet', tools, mcp_servers: servers })
const done = { type: 'result', subtype: 'success', is_error: false, stop_reason: 'end_turn' }
const INIT_STOP = 'Claude Code started with its own tools still on, so the job was stopped.'
const TOOL_STOP = 'Claude Code tried to use one of its own tools, so the job was stopped.'

describe('claude-stream, restricted: checked as it runs', () => {
  it('starts restricted even from the context alone, and runs a turn whose init line lists only our tools', async () => {
    const t = claudeSetup()
    await t.link.start({ ...params, restricted: undefined })
    expect(t.proc().written[0]).toMatchObject({ type: 'control_request', request: { subtype: 'initialize' } })
    const turn = t.link.prompt('go')
    t.proc().out(init(GOOD_TOOLS))
    t.proc().out({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'c1', name: `mcp__ni__${JOB_BRIEF_TOOL}`, input: {} }] } })
    t.proc().out(done)
    expect(await turn).toBe('end_turn')
    expect(t.seen.fatal).toEqual([])
    expect(t.proc().kills).toEqual([])
    expect(t.seen.toolStarts).toEqual([`mcp__ni__${JOB_BRIEF_TOOL}`])
  })

  it.each<[string, object]>([
    ['a built-in still on', init([...GOOD_TOOLS, 'Bash'])],
    ['another MCP server', init(GOOD_TOOLS, [{ name: 'ni', status: 'connected' }, { name: 'github', status: 'connected' }])],
    ['an init line with no tool list', init(undefined)],
  ])('stops the job at once for %s: process killed, the sentence told, the turn failed', async (_what, line) => {
    const t = claudeSetup()
    await t.link.start(params)
    const turn = t.link.prompt('go')
    t.proc().out(line)
    await expect(turn).rejects.toThrow(/exited \(SIGKILL\)/)
    expect(t.proc().kills).toEqual(['SIGKILL'])
    expect(t.seen.fatal).toEqual([INIT_STOP])
    expect(t.seen.logs.some((l) => l.startsWith('[worker] restricted session stopped:'))).toBe(true)
  })

  it.each<[string, object]>([
    ['a tool_use in an assistant message', { type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'c1', name: 'Read', input: { file_path: '/etc/hosts' } }] } }],
    ['a sub-agent’s tool_use', { type: 'assistant', parent_tool_use_id: 'x', message: { id: 'm2', content: [{ type: 'tool_use', id: 'c2', name: 'Bash', input: {} }] } }],
    ['a tool_use block as it starts streaming', { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'tool_use', id: 'c3', name: 'WebFetch', input: {} } } }],
    ['a server tool', { type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'server_tool_use', id: 'c4', name: 'web_search', input: {} } } }],
  ])('stops the job for %s naming a tool not ours, before it is shown', async (_what, line) => {
    const t = claudeSetup()
    await t.link.start(params)
    const turn = t.link.prompt('go')
    t.proc().out(init(GOOD_TOOLS))
    t.proc().out(line)
    await expect(turn).rejects.toThrow(/SIGKILL/)
    expect(t.seen.fatal).toEqual([TOOL_STOP])
    expect(t.seen.toolStarts).toEqual([])
  })

  it('answers a permission check: allowed for our tools, denied for anything else', async () => {
    const t = claudeSetup()
    await t.link.start(params)
    t.proc().out({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: { command: 'ls' } } })
    t.proc().out({ type: 'control_request', request_id: 'r2', request: { subtype: 'can_use_tool', tool_name: 'mcp__ni__report', input: { text: 'hi' } } })
    t.proc().out({ type: 'control_request', request_id: 'r3', request: { subtype: 'can_use_tool', tool_name: 'mcp__other__x', input: {} } })
    await new Promise((r) => setTimeout(r, 50))
    const answers = t.proc().written.filter((m) => m.type === 'control_response').map((m) => m.response as { request_id: string; response: { behavior: string } })
    expect(answers.map((a) => [a.request_id, a.response.behavior])).toEqual([
      ['r1', 'deny'],
      ['r2', 'allow'],
      ['r3', 'deny'],
    ])
    expect(t.seen.fatal).toEqual([])
  })

  it('not restricted: none of these checks (a built-in in the init line, its call, its permission)', async () => {
    const t = claudeSetup(false)
    await t.link.start({ ...params, restricted: false })
    expect(t.proc().written.length).toBeGreaterThan(0)
    const turn = t.link.prompt('go')
    t.proc().out(init(['Bash', 'Read', 'mcp__ni__finish']))
    t.proc().out({ type: 'control_request', request_id: 'r1', request: { subtype: 'can_use_tool', tool_name: 'Bash', input: {} } })
    t.proc().out({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 'c1', name: 'Bash', input: {} }] } })
    t.proc().out(done)
    expect(await turn).toBe('end_turn')
    expect(t.seen.fatal).toEqual([])
    expect(t.seen.toolStarts).toEqual(['Bash'])
    const answer = t.proc().written.find((m) => m.type === 'control_response') as { response: { response: { behavior: string } } }
    expect(answer.response.response.behavior).toBe('allow')
  })
})

describe('codex-app-server, restricted: what it is started with', () => {
  it('switches Codex’s own features off on the command line, in the form an unknown name does not stop', () => {
    expect(codexArgs(false)).toEqual(['app-server'])
    const args = codexArgs(true)
    // And its bound on a tool result raised to ours: its own cut a job's brief in the middle.
    expect(args.slice(0, 5)).toEqual(['app-server', '-c', 'web_search="disabled"', '-c', 'tool_output_token_limit=70000'])
    for (const f of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'view_image', 'computer_use', 'browser_use', 'multi_agent', 'memories', 'hooks']) expect(args.join(' ')).toContain(`-c features.${f}=false`)
    // Never `--disable` (Codex exits on a name it no longer knows), and never the runner it calls our tools through.
    expect(args).not.toContain('--disable')
    expect(RESTRICTED_OFF as readonly string[]).not.toContain('code_mode_host')
    expect(args).toHaveLength(5 + 2 * RESTRICTED_OFF.length)
  })

  it('starts the thread read-only, never asking, with our server pre-approved; a usual job as before', () => {
    const p = threadParams({ ...params, restricted: true })
    expect(p).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only', cwd: '/x/scratch' })
    expect(p.config.mcp_servers.ni).toEqual({ url: 'http://127.0.0.1:41234/mcp', http_headers: { Authorization: 'Bearer tok' }, default_tools_approval_mode: 'approve' })
    const usual = threadParams({ ...params, restricted: false })
    expect(usual).toMatchObject({ approvalPolicy: 'never', sandbox: 'danger-full-access' })
    expect(usual.config.mcp_servers.ni).not.toHaveProperty('default_tools_approval_mode')
  })

  it('takes only a Codex from the version these limits were found on, and one that says its version', () => {
    for (const ok of ['0.169.0', '0.169.4', '0.170.0', '1.0.0', '9.9.9', '0.170.0-alpha.1']) expect(restrictedVersionOk(ok), ok).toBe(true)
    // A pre-release of the very version is older than it; a number with anything after it is not read.
    for (const no of ['0.168.9', '0.34.0', '0.9.999', '0.169.0-alpha.1', '0.169.0 beta', 'unknown', '', null]) expect(restrictedVersionOk(no), String(no)).toBe(false)
  })

  it('reads Codex’s own version from its user agent’s first token only', () => {
    expect(userAgentVersion('native-intelligence/0.169.0 (Mac OS 27.2.0; arm64) unknown (native-intelligence; 1)')).toBe('0.169.0')
    expect(userAgentVersion('p/0.170.0-alpha.2 (Mac OS 27.2.0; arm64)')).toBe('0.170.0-alpha.2')
    for (const none of ['codex (Mac OS 27.2.0; arm64)', 'Mac OS 27.2.0', '', null, 3]) expect(userAgentVersion(none)).toBeNull()
  })

  it('checks the thread’s answer: read-only and never asking, or what it says instead', () => {
    expect(restrictedThreadRefusal({ sandbox: { type: 'readOnly', networkAccess: false }, approvalPolicy: 'never' })).toBeNull()
    expect(restrictedThreadRefusal({ sandbox: { type: 'dangerFullAccess' }, approvalPolicy: 'never' })).toBe('sandbox "dangerFullAccess"')
    expect(restrictedThreadRefusal({ sandbox: { type: 'workspaceWrite' }, approvalPolicy: 'never' })).toBe('sandbox "workspaceWrite"')
    expect(restrictedThreadRefusal({ sandbox: 'read-only', approvalPolicy: 'never' })).toBe('sandbox null')
    expect(restrictedThreadRefusal({ sandbox: { type: 'readOnly' }, approvalPolicy: 'on-request' })).toBe('approval policy "on-request"')
    expect(restrictedThreadRefusal({})).toBe('sandbox null')
  })

  it('lets through messages, Codex’s bookkeeping, our tools and a file change it rejected; nothing else', () => {
    for (const type of ['userMessage', 'agentMessage', 'reasoning', 'plan', 'contextCompaction', 'functionCallOutput']) expect(restrictedItemRefusal({ type }, 'ni'), type).toBeNull()
    expect(restrictedItemRefusal({ type: 'mcpToolCall', server: 'ni', tool: 'finish' }, 'ni')).toBeNull()
    expect(restrictedItemRefusal({ type: 'mcpToolCall', server: 'codex_apps', tool: 'github_create_issue' }, 'ni')).toBe('a tool of another MCP server (codex_apps)')
    for (const status of ['inProgress', 'declined', 'failed']) expect(restrictedItemRefusal({ type: 'fileChange', status }, 'ni'), status).toBeNull()
    expect(restrictedItemRefusal({ type: 'fileChange', status: 'completed' }, 'ni')).toBe('a file change that went through')
    for (const type of ['commandExecution', 'collabAgentToolCall', 'subAgentActivity', 'webSearch', 'imageView', 'imageGeneration', 'dynamicToolCall', 'sleep', 'hookPrompt', 'enteredReviewMode', 'somethingNew']) expect(restrictedItemRefusal({ type }, 'ni'), type).toBe(`a ${type} item`)
    expect(restrictedItemRefusal({}, 'ni')).toBe('an item with no type')
  })
})

describe('codex-app-server, restricted: checked as it runs', () => {
  const cleanups: (() => Promise<void>)[] = []
  afterEach(async () => {
    for (const c of cleanups.splice(0)) await c()
  })
  async function codexSetup(opts: Record<string, unknown> = {}, restricted = true) {
    const h = await linkHarness('fake-codex.mjs', opts)
    cleanups.push(h.close)
    const fatal: string[] = []
    const argv: string[][] = []
    const launchers: Launchers = { ...h.launchers, spawn: (args) => (argv.push([...args]), h.launchers.spawn(args)) }
    const link = codexAppServerLink(launchers, { ...h.events, fatal: (m) => fatal.push(m) }, { label: 'Codex', setupTimeoutMs: 5000, ...(restricted ? { restricted: true } : {}) })
    return { ...h, link, fatal, argv }
  }

  it('starts with its features off, a read-only thread, and runs a turn that calls our tools', async () => {
    const t = await codexSetup()
    await t.link.initialize()
    expect(t.argv).toEqual([codexArgs(true)])
    // Restricted from the context alone: the session need not say it again.
    await t.link.start(t.params)
    expect(t.requests().find((r) => r.method === 'thread/start')!.params).toMatchObject({ sandbox: 'read-only', approvalPolicy: 'never', config: { mcp_servers: { ni: { default_tools_approval_mode: 'approve' } } } })
    expect(await t.link.prompt('hello')).toBe('end_turn')
    expect(t.calls.map((c) => c.kind)).toContain('finish')
    expect(t.fatal).toEqual([])
  })

  it('is not started when Codex answers a thread that is not read-only', async () => {
    const t = await codexSetup({ fullAccess: true })
    await t.link.initialize()
    await expect(t.link.start(t.params)).rejects.toThrow(new SentenceError('Codex did not start with its own tools limited, so the job was not started.'))
    expect(t.seen.logs).toContain('[worker] restricted session not started: Codex answered sandbox "dangerFullAccess"')
    expect(t.requests().some((r) => r.method === 'turn/start')).toBe(false)
  })

  it('refuses a restricted session on a process started for a usual job', async () => {
    const t = await codexSetup({}, false)
    await t.link.initialize()
    expect(t.argv).toEqual([['app-server']])
    await expect(t.link.start({ ...t.params, restricted: true })).rejects.toThrow('Codex was not started for a background job, so this one was not started.')
    await expect(t.link.resume('thr_1', { ...t.params, restricted: true })).rejects.toThrow(/not started for a background job/)
    expect(t.requests().some((r) => r.method === 'thread/start' || r.method === 'thread/resume')).toBe(false)
  })

  it('stops the job when a file change goes through or a command runs', async () => {
    const t = await codexSetup()
    await t.link.initialize()
    await t.link.start(t.params)
    await expect(t.link.prompt('TOOLS')).rejects.toThrow()
    expect(t.fatal).toEqual(['Codex tried to use one of its own tools, so the job was stopped.'])
    expect(t.seen.logs).toContain('[worker] restricted session stopped: a file change that went through')
    // Nothing after it is shown: not the command, not the text.
    expect(t.seen.toolStarts.map((s) => s.name)).toEqual(['edit'])
    expect(t.text()).not.toContain('Done')
    expect(t.children[0].killed).toBe(true)
  })

  it('stops the job for a sub-agent’s own step, on its own thread', async () => {
    const t = await codexSetup({ subCommand: true })
    await t.link.initialize()
    await t.link.start(t.params)
    await expect(t.link.prompt('TOOLS')).rejects.toThrow()
    expect(t.fatal).toEqual(['Codex tried to use one of its own tools, so the job was stopped.'])
    expect(t.seen.logs).toContain('[worker] restricted session stopped: a commandExecution item')
    expect(t.seen.toolStarts).toEqual([])
  })

  it('declines every approval but one for a tool of our own server', async () => {
    const t = await codexSetup({ moreApprovals: true })
    await t.link.initialize()
    await t.link.start(t.params)
    expect(await t.link.prompt('APPROVAL')).toBe('end_turn')
    const said = JSON.parse(t.text().replace('approvals: ', '')) as unknown[]
    expect(said).toEqual([
      { decision: 'decline' },
      { code: -32601, message: 'item/tool/requestUserInput is not supported by this client' },
      { decision: 'decline' },
      { action: 'accept', content: {}, _meta: null },
      { action: 'decline', content: null, _meta: null },
    ])
    expect(t.seen.logs.filter((l) => l.includes('declined'))).toHaveLength(3)
    expect(t.fatal).toEqual([])
  })

  it('not restricted: none of these checks', async () => {
    const t = await codexSetup({ subCommand: true }, false)
    await t.link.initialize()
    await t.link.start(t.params)
    expect(await t.link.prompt('TOOLS')).toBe('end_turn')
    expect(t.fatal).toEqual([])
    expect(t.seen.toolStarts.map((s) => s.name)).toEqual(['edit', 'shell'])
  })

  it('refuses a Codex older than the one these limits were found on, before any thread', async () => {
    const t = await codexSetup({ agentVersion: '0.150.0' })
    await expect(t.link.initialize()).rejects.toThrow(
      new SentenceError('Codex 0.150.0 on this Mac is too old to run background jobs: update Codex on this Mac (for example `npm install -g @openai/codex@latest`), then try again.'),
    )
    expect(t.requests().some((r) => r.method === 'thread/start' || r.method === 'account/read')).toBe(false)
    // A usual job on the same Codex starts as before.
    const usual = await codexSetup({ agentVersion: '0.150.0' }, false)
    await expect(usual.link.initialize()).resolves.toEqual({ version: '0.150.0' })
  })
})

describe('the driver, restricted', () => {
  function driverFor(worker: 'claude-code' | 'codex' | 'copilot', restricted: boolean, mcpTools?: readonly string[]) {
    const fatal: string[] = []
    const starts: SessionParams[] = []
    const ctxs: unknown[] = []
    let initialized = 0
    const launchers: Launchers = { spawn: () => { throw new Error('no process here') }, run: async () => ({ code: 0, signal: null, stdout: '', stderr: '' }) }
    const driver = new WorkerDriver(
      { entry: REGISTRY[worker], mode: 'read', cwd: '/x/scratch', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, setupTimeoutMs: 2000, restricted, workspaceInstructions: 'Use get_job_brief.', ...(mcpTools ? { mcpTools } : {}) },
      { write: () => {}, log: () => {}, fatal: (m) => fatal.push(m) },
      {
        launchers,
        link: (_l, _e, ctx) => {
          ctxs.push(ctx)
          return {
            initialize: async () => {
              initialized += 1
              return { version: '9.9.9' }
            },
            start: async (p) => {
              starts.push(p)
              return SESSION
            },
            resume: async () => {},
            prompt: () => new Promise(() => {}),
            cancel: () => {},
          }
        },
      },
    )
    return { driver, fatal, starts, ctxs, initialized: () => initialized }
  }

  it('starts Codex for a background job as it does Claude Code (its registry entry is marked)', async () => {
    const d = driverFor('codex', true)
    await expect(d.driver.initialize()).resolves.toEqual({ version: '9.9.9' })
    expect(d.initialized()).toBe(1)
    expect(d.ctxs[0]).toMatchObject({ restricted: true })
    await expect(driverFor('codex', false).driver.initialize()).resolves.toEqual({ version: '9.9.9' })
  })

  it('starts GitHub Copilot for a background job with the names of our server’s tools in its context', async () => {
    const d = driverFor('copilot', true, ['report', 'finish', JOB_BRIEF_TOOL])
    await expect(d.driver.initialize()).resolves.toEqual({ version: '9.9.9' })
    expect(d.ctxs[0]).toMatchObject({ label: 'GitHub Copilot', restricted: true, mcpTools: ['report', 'finish', JOB_BRIEF_TOOL] })
  })

  it('gives Claude Code the restricted context, the background instructions and the restricted session', async () => {
    const d = driverFor('claude-code', true)
    expect(d.ctxs[0]).toMatchObject({ restricted: true })
    await d.driver.initialize()
    d.driver.start('Run the background job.')
    const end = Date.now() + 2000
    while (d.starts.length === 0 && Date.now() < end) await new Promise((r) => setTimeout(r, 5))
    expect(d.starts[0]).toMatchObject({ restricted: true, instructions: backgroundInstructions('Use get_job_brief.') })
    expect(d.starts[0].instructions.startsWith(BACKGROUND_INSTRUCTIONS)).toBe(true)
    expect(d.fatal).toEqual([])
    expect(driverFor('claude-code', false).ctxs[0]).not.toHaveProperty('restricted')
  })
})

describe('background instructions', () => {
  it('are short, name the job brief tool and finish, and never ask_manager', () => {
    expect(BACKGROUND_INSTRUCTIONS.length).toBeLessThan(4000)
    expect(backgroundInstructions('x'.repeat(100)).length).toBeLessThan(4000)
    expect(BACKGROUND_INSTRUCTIONS).toContain('`get_job_brief`')
    expect(BACKGROUND_INSTRUCTIONS).toContain('`finish`')
    expect(BACKGROUND_INSTRUCTIONS).toContain("this person's computer")
    expect(BACKGROUND_INSTRUCTIONS).not.toContain('ask_manager')
    expect(BACKGROUND_FINISH_NUDGE).not.toContain('ask_manager')
    expect(backgroundInstructions(null)).toBe(BACKGROUND_INSTRUCTIONS)
  })
})

describe('manager tools, restricted', () => {
  const signal = new AbortController().signal

  it('lists report and a summary-only finish, no ask_manager', async () => {
    expect(managerToolsFor(false)).toBe(MANAGER_TOOLS)
    expect(BACKGROUND_MANAGER_TOOLS.map((t) => t.name)).toEqual(['report', 'finish'])
    const finish = BACKGROUND_MANAGER_TOOLS.find((t) => t.name === 'finish')!
    expect(Object.keys((finish.inputSchema as { properties: object }).properties)).toEqual(['summary'])
    const mcp = await startManagerMcp(async () => ({ text: '', isError: false }), { restricted: true })
    cleanups.push(() => mcp.close())
    const res = await fetch(mcp.url, { method: 'POST', headers: { authorization: `Bearer ${mcp.token}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
    const body = await res.text()
    const listed = JSON.parse(body.includes('data:') ? body.split('data:')[1] : body) as { result: { tools: { name: string }[] } }
    expect(listed.result.tools.map((t) => t.name)).toEqual(['report', 'finish'])
    // Claude Code keeps a long result in the conversation instead of in a file the job can't open.
    for (const t of listed.result.tools) expect(t).toMatchObject({ _meta: { 'anthropic/maxResultSizeChars': 262_144 } })
    // The rpc refuses a tool it does not list.
    const call = await handleRpcMessage({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: 'ask_manager', arguments: { question: 'q' } } }, { call: async () => ({ text: '', isError: false }), inflight: new Map(), tools: BACKGROUND_MANAGER_TOOLS })
    expect(call).toMatchObject({ error: { message: 'Unknown tool: ask_manager' } })
    expect(BACKGROUND_SERVER_INSTRUCTIONS).not.toContain('ask_manager')
  })

  it('refuses ask_manager and a pull_request, and finishes with the summary', async () => {
    const events: NormalizedEvent[] = []
    const tools = createManagerTools((e, pr) => events.push(pr ? { ...e, pr } as unknown as NormalizedEvent : e), 'read', { restricted: true })
    expect(await tools.call('ask_manager', { question: 'Which one?' }, signal)).toEqual({ text: 'Unknown tool: ask_manager', isError: true })
    expect((await tools.call('finish', { summary: 'Done.', pull_request: { title: 'x' } }, signal)).isError).toBe(true)
    expect(await tools.call('finish', { summary: 'Done.' }, signal)).toEqual({ text: 'Finished. End your turn now.', isError: false })
    expect(await tools.call('report', { text: 'Looking.' }, signal)).toEqual({ text: 'Reported.', isError: false })
    expect(events.map((e) => e.kind)).toEqual(['finish', 'report'])
  })
})

describe('the restricted fence (profile text)', () => {
  const base: AgentProfileInput = {
    home: '/Users/p',
    agentHome: '/Users/p/Library/Application Support/ni/local-agent/jobs/j1/home',
    agentTmp: '/private/tmp/dial8-agent-abc',
    mode: 'read',
    folder: '/Users/p/Library/Application Support/ni/local-agent/scratch/j1',
    readRoots: [],
    loginFiles: [],
    jobId: 'job_1',
    fenceDir: '/Users/p/Library/Application Support/ni/local-agent/fence',
    closedPorts: [4100],
  }

  it('opens 443 and this job’s MCP port only: nothing bound, no UDP, no other local port', () => {
    const p = buildAgentProfile({ ...base, restricted: true, mcpPort: 41234 })
    const net = p.split('\n').filter((l) => /network/.test(l))
    expect(net).toEqual([
      '(deny network*)',
      '(allow network-outbound (remote tcp "*:443"))',
      '(deny network-outbound (remote tcp "localhost:443"))',
      '(allow network-outbound (remote tcp "localhost:41234"))',
      '(allow network-outbound (remote unix-socket (path-literal "/private/var/run/mDNSResponder")))',
      '(allow network-bind network-inbound network-outbound (local unix-socket (subpath "/private/tmp/dial8-agent-abc")) (remote unix-socket (subpath "/private/tmp/dial8-agent-abc")))',
    ])
    expect(p).not.toContain('localhost:*')
    expect(p).not.toContain('(local ip')
    // The folder is a read job's: nothing in it writable.
    expect(p).not.toContain(`(allow file-write* (subpath "${base.folder}"))`)
    // Not restricted: as before.
    expect(buildAgentProfile(base)).toContain('(allow network-outbound (remote ip "localhost:*"))')
  })

  it('refuses a restricted profile without its MCP port, or in edit mode', () => {
    expect(() => buildAgentProfile({ ...base, restricted: true })).toThrow(/needs its MCP port/)
    expect(() => buildAgentProfile({ ...base, restricted: true, mcpPort: 443 })).toThrow(/needs its MCP port/)
    expect(() => buildAgentProfile({ ...base, restricted: true, mcpPort: 70000 })).toThrow(/needs its MCP port/)
    expect(() => buildAgentProfile({ ...base, mode: 'edit', restricted: true, mcpPort: 41234 })).toThrow(/read mode only/)
  })
})
