/**
 * The `copilot-acp` link (agent-link.ts): the person's own GitHub Copilot CLI,
 * started directly as `copilot --acp`, the Agent Client Protocol: line
 * JSON-RPC 2.0 over its stdio (jsonrpc.ts, with the `"jsonrpc"` member). One
 * process per launch of a job, one session in it. Shapes seen with Copilot
 * 1.0.124 on a real login (2026-12-10).
 *
 *   - **Setup:** `initialize` (`protocolVersion: 1`, no file system or
 *     terminal of ours offered, `interactive: false` in Copilot's own `_meta`);
 *     the answer's `agentInfo.version` is Copilot's version.
 *   - **Always:** `--no-auto-update` (the CLI it is, never one it downloaded),
 *     `--disable-builtin-mcps` (no GitHub MCP server of the person's account),
 *     `--no-custom-instructions` (a folder's AGENTS.md and the like are not
 *     loaded as instructions: the job's instructions tell the agent to read
 *     them, as Claude Code's do), `--no-ask-user` (nobody is there to answer
 *     its question form) and `--allow-all-mcp-server-instructions` (our
 *     server's instructions reach it). The registry entry's environment adds
 *     a private `COPILOT_HOME` and cache, no auto-update and no login shell.
 *   - **Session:** `session/new` (or `session/load`) with the folder as `cwd`
 *     and our MCP server (Streamable HTTP with the bearer). No login: an
 *     error "Authentication required" (-32000), the sign-in sentence. ACP has
 *     no system prompt: the job's instructions go before the first message of
 *     each launch. A load replays the session's history as updates before it
 *     answers: none of it is shown. Copilot answers no model name: none is shown.
 *   - **Login:** Copilot's own, from `copilot login`. No token variable is
 *     passed (registry.ts refuses them in an entry's environment),
 *     `~/.config/gh` is not readable inside the fence, and Copilot does not
 *     pick `gh`'s login up by itself. That is not a wall around `gh`'s token:
 *     a folder job's shell runs with the person's keychain reachable, as
 *     Claude Code's does.
 *   - **A turn:** `session/prompt`, answered with its `stopReason` (and the
 *     turn's token usage, logged). Text from `agent_message_chunk`; tools from
 *     `tool_call` / `tool_call_update`. Thoughts, plans, usage, commands and
 *     the rest are not shown.
 *   - **Every prompt starts with our own words** (composePrompt, PROMPT_LEAD),
 *     one text block, on every turn of every job (first, later, resumed, the
 *     setup's test message): Copilot reads the start of a prompt as its own
 *     input shortcuts, outside the tool list, the deny rules and the update
 *     check. Seen with 1.0.124 over ACP: a prompt `!date` RAN the shell
 *     command (the date came back as message text, no `tool_call`, no
 *     permission request) in a background job started with `--deny-tool
 *     shell`; a leading `/` is one of its commands (`/allow-all`, `/add-dir`,
 *     …). No prefix is matched: whatever the text, it goes after our lead-in.
 *   - **Copilot's requests:** a permission request is answered with its
 *     "allow once" option and logged (the fence is the guard; with
 *     `--allow-all-tools` none is expected); anything else is refused (-32601).
 *   - **Cancel:** the `session/cancel` notification; the turn answers `cancelled`.
 *   - **A background job (restricted, LOCAL_AGENT_RESTRICTED):** Native
 *     Intelligence's tools only, found by running Copilot 1.0.124 on a real
 *     login:
 *       - `--available-tools` names every tool of our server (`ni-<tool>`,
 *         run.ts passes them: LinkContext.mcpTools) and nothing else: no
 *         shell, no files, no web, no memory, no sub-agents. Seen: the model
 *         lists only our tool, and says it has no way to write a file or run
 *         a command. With no tool names the job is not started;
 *       - `--allow-tool <our server>` (our tools run without asking) and
 *         `--deny-tool` for shell, write, read, url and memory (a deny wins
 *         over every allow), `--disallow-temp-dir`;
 *       - the session's answer must say permissions are not "allow all"
 *         (`allow_all` off) and its mode is not autopilot, else the job is
 *         not started; a later change of either stops it;
 *       - every update is checked as it arrives (restrictedUpdateRefusal): a
 *         tool call that is not one of ours (by its name: the kind is only
 *         Copilot's guess from that name, ourToolKindOk), an update for a tool call this
 *         code didn't let through, an update of a kind this code doesn't know,
 *         another session's update, a permission request but for one of our
 *         tools, and any file system or terminal request stops the job at once
 *         (the process killed, `fatal`). This is the backstop: the limits
 *         above are what keep it from happening.
 *     A Copilot older than MIN_RESTRICTED_VERSION, or one that can't say its
 *     version, is refused before a session exists. The fence around it is a
 *     background job's (agent-profile.ts), as for the other two.
 */
import { AuthRequiredError, SentenceError, obj, within, type AgentLink, type AgentProcess, type Launchers, type LinkContext, type LinkEvents, type LinkFactory, type SessionParams, type StopReason } from './agent-link.js'
import { restrictedToolStop } from './claude-stream.js'
import { METHOD_NOT_FOUND, RpcConnection, RpcError } from './jsonrpc.js'
import { MANAGER_SERVER } from './manager-tools.js'
import { tailBuffer } from './process.js'
import { isSessionId } from './protocol.js'

/** The flags every launch has (see the header). */
export const ALWAYS_ARGS = ['--acp', '--no-auto-update', '--disable-builtin-mcps', '--no-custom-instructions', '--no-ask-user', '--allow-all-mcp-server-instructions'] as const

/** Copilot's own permission kinds a background job denies outright (`--deny-tool`). */
export const RESTRICTED_DENY = ['shell', 'write', 'read', 'url', 'memory'] as const

/** Copilot's name for a tool of an MCP server: `<server>-<tool>`. */
export const copilotToolName = (server: string, tool: string) => `${server}-${tool}`

/**
 * `copilot`'s arguments. A usual job: every tool, path and URL allowed (the
 * fence is the guard, as for the other two). A background job: our server's
 * tools only, by name; null when there are none to name (never started).
 */
export function copilotArgs(restricted: boolean, server: string, tools: readonly string[] = []): string[] | null {
  if (!restricted) return [...ALWAYS_ARGS, '--allow-all-tools', '--allow-all-paths', '--allow-all-urls']
  if (tools.length === 0) return null
  return [
    ...ALWAYS_ARGS,
    '--available-tools',
    ...tools.map((t) => copilotToolName(server, t)),
    '--allow-tool',
    server,
    ...RESTRICTED_DENY.flatMap((k) => ['--deny-tool', k]),
    '--disallow-temp-dir',
  ]
}

/** The oldest Copilot a background job runs on: the one these limits were found on. */
export const MIN_RESTRICTED_VERSION = [1, 0, 124] as const

/** Whether `version` ("1.0.124") is at least MIN_RESTRICTED_VERSION (a pre-release of that very version is older). Unreadable: no. */
export function restrictedVersionOk(version: string | null): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version ?? '')
  if (!m) return false
  const v = [Number(m[1]), Number(m[2]), Number(m[3])]
  for (let i = 0; i < 3; i += 1) if (v[i] !== MIN_RESTRICTED_VERSION[i]) return v[i] > MIN_RESTRICTED_VERSION[i]
  return m[4] === undefined
}

/** Updates a background job's session may send besides a tool call of ours: text, thoughts and Copilot's bookkeeping. */
const QUIET_UPDATES: ReadonlySet<string> = new Set([
  'agent_message_chunk',
  'agent_thought_chunk',
  'user_message_chunk',
  'plan',
  'usage_update',
  'available_commands_update',
  'config_option_update',
  'current_mode_update',
  'session_info_update',
])

const AUTOPILOT = /#autopilot$/

/**
 * A session's permission settings checked for a background job (its answer,
 * or a `config_option_update`): null when they ask before anything and the
 * mode is not autopilot, else what was seen. A list with no `allow_all`
 * option says nothing either way (an update of the mode alone).
 */
export function restrictedConfigRefusal(configOptions: unknown, needAllowAll: boolean): string | null {
  const opts = (Array.isArray(configOptions) ? configOptions : []).map(obj)
  const allow = opts.find((o) => o.id === 'allow_all')
  if (allow ? allow.currentValue !== 'off' : needAllowAll) return `permissions ${JSON.stringify(allow?.currentValue ?? null)}`
  const mode = opts.find((o) => o.id === 'mode')
  if (mode && typeof mode.currentValue === 'string' && AUTOPILOT.test(mode.currentValue)) return 'autopilot mode'
  return null
}

/**
 * Whether `kind` can be a call to our own tool `tool`. Copilot guesses a tool
 * call's kind from the tool's NAME, ours included (seen with 1.0.124 and
 * 1.0.129: `get_…` and `list_…` are `read`, `create_…` and `update_…` `edit`,
 * `delete_…` and `remove_…` `delete`, `search_…` `search`, `move_…` `move`,
 * `run_…` `execute`, the rest `other`), so a kind says nothing about whose tool
 * it is: the title does, checked against our own names. The one kind still
 * held to more is `execute`, a shell command's: only a tool of ours named for
 * running something may have it. Pure.
 */
export function ourToolKindOk(tool: string, kind: unknown): boolean {
  if (kind === undefined || kind === null) return true
  if (kind === 'execute') return /(^|_)(run|exec|execute)(_|$)/.test(tool)
  return kind === 'other' || kind === 'read' || kind === 'edit' || kind === 'delete' || kind === 'search' || kind === 'move' || kind === 'fetch' || kind === 'think'
}

/** A call of ours let through: which tool, and the kind it was first given (it may not become another). */
export interface OurCall {
  readonly tool: string
  readonly kind: unknown
}

/** The tool of ours a call's title names (`<server>-<tool>`), or null. Pure. */
export function ourTool(title: string, server: string, tools: ReadonlySet<string>): string | null {
  const name = title.startsWith(`${server}-`) ? title.slice(server.length + 1) : ''
  return name && tools.has(name) ? name : null
}

/**
 * One update of a background job's session, checked: null when it may be
 * there, else what was seen (the job stops). `ours` holds the tool calls let
 * through so far, by id, with the tool each is; a new one of ours is added.
 */
export function restrictedUpdateRefusal(update: Record<string, unknown>, server: string, tools: ReadonlySet<string>, ours: Map<string, OurCall>): string | null {
  const kind = typeof update.sessionUpdate === 'string' ? update.sessionUpdate : ''
  if (kind === 'tool_call') {
    const id = typeof update.toolCallId === 'string' ? update.toolCallId : ''
    const title = typeof update.title === 'string' ? update.title : ''
    if (!id) return 'a tool call with no id'
    const tool = ourTool(title, server, tools)
    if (!tool) return update.kind !== undefined && update.kind !== 'other' ? `a ${String(update.kind).slice(0, 40)} tool call (${title.slice(0, 80)})` : `a call to ${title.slice(0, 80) || 'an unnamed tool'}`
    if (!ourToolKindOk(tool, update.kind)) return `a ${String(update.kind).slice(0, 40)} tool call (${title.slice(0, 80)})`
    ours.set(id, { tool, kind: update.kind })
    return null
  }
  if (kind === 'tool_call_update') {
    const id = typeof update.toolCallId === 'string' ? update.toolCallId : ''
    const call = ours.get(id)
    if (!call) return `an update of a tool call that is not ours (${id.slice(0, 80)})`
    if (typeof update.title === 'string' && ourTool(update.title, server, tools) !== call.tool) return `a tool call renamed ${update.title.slice(0, 80)}`
    if (update.kind !== undefined && update.kind !== null && update.kind !== 'other' && update.kind !== call.kind) return `a tool call that became ${String(update.kind).slice(0, 40)}`
    return null
  }
  if (kind === 'config_option_update') return restrictedConfigRefusal(update.configOptions, false)
  if (kind === 'current_mode_update') return typeof update.currentModeId === 'string' && AUTOPILOT.test(update.currentModeId) ? 'autopilot mode' : null
  if (QUIET_UPDATES.has(kind)) return null
  return kind ? `a ${kind.slice(0, 80)} update` : 'an update with no kind'
}

/** A tool call's content (ACP's `content` list) as text. */
function contentText(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .map((raw) => {
      const c = obj(raw)
      if (c.type === 'content') {
        const inner = obj(c.content)
        return inner.type === 'text' && typeof inner.text === 'string' ? inner.text : `[${String(inner.type ?? 'content')}]`
      }
      if (c.type === 'diff') return `[diff ${String(c.path ?? '')}]`
      return `[${String(c.type ?? 'content')}]`
    })
    .join('\n')
}

/** ACP's tool kinds, as the driver names them (`execute` is `shell`, as Codex's commands are). */
const KIND_NAMES: Readonly<Record<string, string>> = { execute: 'shell', edit: 'edit', read: 'read', delete: 'delete', move: 'move', search: 'search', fetch: 'fetch', think: 'think' }

/** How a tool call is named to the driver: ours as `mcp__<server>__<tool>`, Copilot's own by its kind, else its title. */
export function toolName(title: string, kind: unknown, server: string, ours?: ReadonlySet<string>): string {
  if (title.startsWith(`${server}-`) && (kind === undefined || kind === 'other' || ours?.has(title.slice(server.length + 1)))) return `mcp__${server}__${title.slice(server.length + 1)}`
  if (typeof kind === 'string' && KIND_NAMES[kind]) return KIND_NAMES[kind]
  return title.slice(0, 80) || 'tool'
}

/**
 * How every prompt starts: our own plain words, so no text of a person's or a
 * job's is ever the start of one (a leading `!` runs a shell command, a
 * leading `/` is a command: see the header).
 */
export const PROMPT_LEAD = 'Native Intelligence'

/**
 * The one text of a `session/prompt`: the lead-in, then the job's instructions
 * (before the first message of a launch) and the message. Throws if the
 * result does not start with PROMPT_LEAD (it always does: the check is there
 * so no change can drop it).
 */
export function composePrompt(instructions: string | null, text: string): string {
  const body = instructions
    ? `${PROMPT_LEAD}: the job's instructions, then the message.\n\n${instructions}\n\n---\n\nMessage:\n${text}`
    : `${PROMPT_LEAD}: the message.\n\nMessage:\n${text}`
  if (!body.startsWith(`${PROMPT_LEAD}: `)) throw new Error('a prompt must start with our own lead-in')
  return body
}

type Turn = { resolve: (r: StopReason) => void; reject: (e: Error) => void }

class CopilotAcp implements AgentLink {
  private proc: AgentProcess | null = null
  private rpc: RpcConnection | null = null
  private exited: Error | null = null
  private readonly tail = tailBuffer(2000)
  private sessionId: string | null = null
  private turn: Turn | null = null
  private cancelRequested = false
  /** Our MCP server's name: the tools are named for it on the command line, before a session says it. */
  private mcpName: string = MANAGER_SERVER
  /** The job's instructions, sent before the first message of this launch (ACP has no system prompt). */
  private pendingInstructions: string | null = null
  /** A `session/load` is replaying the session's history: nothing of it is shown. */
  private loading = false
  /** Tool calls already shown, with their names. */
  private readonly tools = new Map<string, string>()
  private restricted = false
  private violated = false
  private allowedTools: ReadonlySet<string> = new Set()
  /** A background job's tool calls of our own server, let through. */
  private readonly ours = new Map<string, OurCall>()

  constructor(
    private readonly launch: Launchers,
    private readonly ev: LinkEvents,
    private readonly ctx: LinkContext,
  ) {}

  /** A session asked for restricted on a process started without its limits: never run (the driver passes both or neither). */
  private sameLimits(p: SessionParams): SessionParams {
    if (p.restricted && !this.restricted) throw new SentenceError(`${this.ctx.label} was not started for a background job, so this one was not started.`)
    return this.restricted ? { ...p, restricted: true } : p
  }

  async initialize(): Promise<{ version: string }> {
    this.restricted = this.ctx.restricted === true
    const tools = [...new Set(this.ctx.mcpTools ?? [])]
    this.allowedTools = new Set(tools)
    const args = copilotArgs(this.restricted, this.mcpName, tools)
    if (!args) {
      this.ev.log('[worker] restricted session not started: no tool names to limit Copilot to')
      throw new SentenceError(`${this.ctx.label} could not be started with its own tools limited, so the job was not started.`)
    }
    const proc = this.launch.spawn(args)
    this.proc = proc
    proc.stderr.on('data', (chunk: Buffer | string) => this.tail.push(String(chunk)))
    const rpc = new RpcConnection(
      proc,
      {
        notification: (method, params) => this.onNotification(method, obj(params)),
        request: (method, params) => this.onRequest(method, obj(params)),
        other: (line) => {
          this.tail.push(`${line}\n`)
          this.ev.log(`[agent] ${line.slice(0, 500)}`)
        },
      },
      { jsonrpc: true },
    )
    this.rpc = rpc
    proc.once('close', (code, signal) => this.onClose(code, signal))
    let res: Record<string, unknown>
    try {
      res = obj(
        await within(
          rpc.request('initialize', {
            protocolVersion: 1,
            clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false, _meta: { 'github.com/copilot': { interactive: false } } },
            clientInfo: { name: 'native-intelligence', title: 'Native Intelligence', version: '1' },
          }),
          this.ctx.setupTimeoutMs,
          () => new SentenceError(`${this.ctx.label} did not answer in time`),
        ),
      )
    } catch (err) {
      if (err instanceof SentenceError) throw err
      const last = this.tail.text.split('\n').map((l) => l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()).filter(Boolean).at(-1)
      const said = last ? ` (${last.slice(0, 400)})` : ''
      if (this.exited) throw new SentenceError(`${this.ctx.label} on this Mac could not start${said}: update GitHub Copilot on this Mac (for example \`npm install -g @github/copilot@latest\`), then try again.`)
      throw new SentenceError(`${this.ctx.label} could not start: ${err instanceof Error ? err.message : String(err)}`)
    }
    const info = obj(res.agentInfo)
    const own = typeof info.version === 'string' ? info.version : null
    const version = own ?? 'unknown'
    if (this.restricted && !restrictedVersionOk(own)) {
      throw new SentenceError(`${this.ctx.label}${own ? ` ${own}` : ''} on this Mac is too old to run background jobs: update GitHub Copilot on this Mac (for example \`npm install -g @github/copilot@latest\`), then try again.`)
    }
    return { version }
  }

  private conn(): RpcConnection {
    if (this.exited) throw this.exited
    if (!this.rpc) throw new Error('not started')
    return this.rpc
  }

  /** Copilot's "Authentication required" as the sign-in sentence; anything else as it is. */
  private signIn(err: unknown): unknown {
    if (err instanceof RpcError && /authenticat/i.test(err.message)) return new AuthRequiredError(err.message)
    return err
  }

  private sessionParams(p: SessionParams) {
    return {
      cwd: p.cwd,
      mcpServers: [{ type: 'http', name: p.mcp.name, url: p.mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${p.mcp.token}` }] }],
    }
  }

  /** The setup's sign-in check: a session with no tools of ours, closed again. No message is sent. */
  async checkSignIn(p0: SessionParams): Promise<void> {
    const p = this.sameLimits(p0)
    let res: Record<string, unknown>
    try {
      res = obj(await this.conn().request('session/new', { cwd: p.cwd, mcpServers: [] }))
    } catch (err) {
      throw this.signIn(err)
    }
    if (typeof res.sessionId === 'string') this.rpc?.request('session/close', { sessionId: res.sessionId }).catch(() => {})
  }

  /** A background job's session must ask before anything and not be in autopilot: else nothing is sent to it. */
  private checkLimits(res: Record<string, unknown>) {
    const refusal = this.restricted ? restrictedConfigRefusal(res.configOptions, true) : null
    if (!refusal) return
    this.ev.log(`[worker] restricted session not started: ${this.ctx.label} answered ${refusal}`)
    throw new SentenceError(`${this.ctx.label} did not start with its own tools limited, so the job was not started.`)
  }

  private begin(p: SessionParams) {
    // The command line named our tools for MANAGER_SERVER: a background job's session must use that very server.
    if (this.restricted && p.mcp.name !== this.mcpName) throw new SentenceError(`${this.ctx.label} was not started for this job's tools, so the job was not started.`)
    this.mcpName = p.mcp.name
    this.pendingInstructions = p.instructions || null
    if (p.model || p.effort) this.ev.log(`[worker] ${this.ctx.label} keeps its own model: the one chosen is not passed`)
  }

  async start(p0: SessionParams): Promise<string> {
    const p = this.sameLimits(p0)
    this.begin(p)
    let res: Record<string, unknown>
    try {
      res = obj(await this.conn().request('session/new', this.sessionParams(p)))
    } catch (err) {
      throw this.signIn(err)
    }
    this.checkLimits(res)
    if (!isSessionId(res.sessionId)) throw new SentenceError(`${this.ctx.label} answered with a session id this app can't keep`)
    this.sessionId = res.sessionId
    return res.sessionId
  }

  async resume(sessionId: string, p0: SessionParams): Promise<void> {
    const p = this.sameLimits(p0)
    this.begin(p)
    this.sessionId = sessionId
    this.loading = true
    try {
      const res = obj(await this.conn().request('session/load', { sessionId, ...this.sessionParams(p) }))
      this.checkLimits(res)
    } catch (err) {
      this.sessionId = null
      throw this.signIn(err)
    } finally {
      this.loading = false
    }
  }

  async prompt(text: string): Promise<StopReason> {
    const rpc = this.conn()
    if (!this.sessionId || this.turn) throw new Error(this.turn ? 'a turn is already running' : 'no session yet')
    this.cancelRequested = false
    const body = composePrompt(this.pendingInstructions, text)
    this.pendingInstructions = null
    const done = new Promise<StopReason>((resolve, reject) => (this.turn = { resolve, reject }))
    // One text block, never more: nothing but our composed text reaches Copilot as input.
    rpc.request('session/prompt', { sessionId: this.sessionId, prompt: [{ type: 'text', text: body }] }).then(
      (res) => {
        const r = obj(res)
        const usage = obj(r.usage)
        if (Object.keys(usage).length) this.ev.log(`[worker] ${this.ctx.label} turn usage: ${JSON.stringify(usage).slice(0, 300)}`)
        const stop = typeof r.stopReason === 'string' ? r.stopReason : 'end_turn'
        this.endTurn((t) => t.resolve(this.cancelRequested && stop === 'end_turn' ? 'cancelled' : stop))
      },
      (err: unknown) => this.endTurn((t) => t.reject(this.signIn(err) as Error)),
    )
    return done
  }

  cancel(): void {
    if (!this.turn || this.exited) return
    this.cancelRequested = true
    this.rpc?.notify('session/cancel', { sessionId: this.sessionId })
  }

  private endTurn(settle: (t: Turn) => void) {
    const t = this.turn
    this.turn = null
    if (t) settle(t)
  }

  private onClose(code: number | null, signal: NodeJS.Signals | null) {
    const last = this.tail.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1)
    this.exited = new Error(`it exited (${signal ?? `exit code ${code}`})${last ? `: ${last.slice(0, 300)}` : ''}`)
    this.rpc?.close(this.exited)
    const cancelled = this.cancelRequested
    this.endTurn((t) => (cancelled ? t.resolve('cancelled') : t.reject(this.exited!)))
  }

  /** A restricted session did something of its own: the job is stopped at once (the process killed, the driver told). */
  private violation(detail: string) {
    if (this.violated) return
    this.violated = true
    this.ev.log(`[worker] restricted session stopped: ${detail}`)
    try {
      this.proc?.kill('SIGKILL')
    } catch {
      // already gone
    }
    this.ev.fatal?.(restrictedToolStop(this.ctx.label))
  }

  private onNotification(method: string, params: Record<string, unknown>) {
    if (this.violated || method !== 'session/update') return
    const update = obj(params.update)
    // A load replays the session's history (what an earlier launch already showed, and checked): none of it again.
    if (this.loading) return
    if (this.restricted) {
      const refusal =
        this.sessionId !== null && params.sessionId !== this.sessionId
          ? 'an update of another session'
          : restrictedUpdateRefusal(update, this.mcpName, this.allowedTools, this.ours)
      if (refusal) return this.violation(refusal)
    } else if (this.sessionId !== null && params.sessionId !== this.sessionId) {
      return
    }
    switch (update.sessionUpdate) {
      case 'agent_message_chunk': {
        const c = obj(update.content)
        if (c.type !== 'text' || typeof c.text !== 'string' || !c.text) return
        return this.ev.text(c.text, typeof update.messageId === 'string' ? update.messageId : null)
      }
      case 'tool_call':
      case 'tool_call_update':
        return this.onTool(update)
      default:
        // Thoughts, plans, usage, commands, settings and the rest: not shown.
        return
    }
  }

  private onTool(update: Record<string, unknown>) {
    const id = typeof update.toolCallId === 'string' ? update.toolCallId : null
    if (!id) return
    let name = this.tools.get(id)
    if (name === undefined) {
      name = toolName(typeof update.title === 'string' ? update.title : '', update.kind, this.mcpName, this.allowedTools)
      this.tools.set(id, name)
      this.ev.toolStart({ callId: id, name, input: update.rawInput ?? {} })
    }
    if (update.status === 'completed' || update.status === 'failed') {
      const output = contentText(update.content) || (update.rawOutput === undefined ? '' : JSON.stringify(update.rawOutput).slice(0, 10_000))
      this.ev.toolEnd({ callId: id, name, ok: update.status === 'completed', output })
    }
  }

  private onRequest(method: string, params: Record<string, unknown>): unknown {
    if (method === 'session/request_permission') {
      const call = obj(params.toolCall)
      const id = typeof call.toolCallId === 'string' ? call.toolCallId : ''
      const title = String(call.title ?? '').slice(0, 200)
      const options = (Array.isArray(params.options) ? params.options : []).map(obj)
      const pick = (kind: string) => options.find((o) => o.kind === kind)?.optionId
      if (this.restricted) {
        const tool = ourTool(title, this.mcpName, this.allowedTools)
        if (!this.ours.has(id) && !(tool && ourToolKindOk(tool, call.kind))) {
          this.violation(`a permission request for ${title || 'a tool'}`)
          return { outcome: { outcome: 'cancelled' } }
        }
        if (tool && !this.ours.has(id)) this.ours.set(id, { tool, kind: call.kind })
      }
      const yes = pick('allow_once') ?? pick('allow_always')
      this.ev.log(`[worker] ${this.ctx.label} asked for permission (${title}): ${yes ? 'allowed once' : 'no option to allow'}`)
      return yes ? { outcome: { outcome: 'selected', optionId: yes } } : { outcome: { outcome: 'cancelled' } }
    }
    if (this.restricted && (method.startsWith('fs/') || method.startsWith('terminal/'))) {
      this.violation(`a ${method} request`)
      throw new RpcError(method, METHOD_NOT_FOUND, `${method} is not supported by this client`)
    }
    this.ev.log(`[worker] ${this.ctx.label} asked ${method}: refused`)
    throw new RpcError(method, METHOD_NOT_FOUND, `${method} is not supported by this client`)
  }
}

export const copilotAcpLink: LinkFactory = (launchers, events, ctx) => new CopilotAcp(launchers, events, ctx)
