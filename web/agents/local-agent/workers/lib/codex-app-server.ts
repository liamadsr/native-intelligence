/**
 * The `codex-app-server` link (agent-link.ts): the person's own Codex CLI,
 * started directly as `codex app-server`, line JSON-RPC over its stdio
 * (jsonrpc.ts; Codex leaves out the `"jsonrpc"` member). One process per
 * launch of a job, one thread in it. Shapes seen with Codex 0.169.0 (its own
 * generated protocol types, `codex app-server generate-ts`).
 *
 *   - **Setup:** `initialize` (`clientInfo`; the answer's `userAgent` carries
 *     Codex's version), then the `initialized` notification. A Codex with no
 *     `app-server` (0.34.0 here takes the word as a prompt for its terminal
 *     UI and exits: "Device not configured") fails with a sentence that says
 *     to update Codex on this Mac; one that has it (`app-server --help` names
 *     it) and still exits says what it wrote instead.
 *   - **Session:** `account/read` first (no login: `account: null`, with
 *     `requiresOpenaiAuth`: the sign-in sentence), then `thread/start` (or
 *     `thread/resume` with `excludeTurns`) with the folder as `cwd`,
 *     `approvalPolicy: "never"`, `sandbox: "danger-full-access"` (Codex's own
 *     sandbox cannot nest inside our Seatbelt profile: the profile is the
 *     fence), the job's instructions as `developerInstructions`, and our MCP
 *     server in `config.mcp_servers` (Streamable HTTP with the bearer). The
 *     thread's id is the session id. Both answer the thread's `model` and
 *     `reasoningEffort` (null when Codex leaves it to the model): shown as
 *     they are, never set here.
 *   - **A turn:** `turn/start`; it ends with `turn/completed` (`completed`,
 *     `interrupted`, or `failed` with an error; `unauthorized` is the
 *     sign-in sentence). Text from `item/agentMessage/delta`; tools from
 *     `item/started` / `item/completed` of `commandExecution`, `fileChange`
 *     and `mcpToolCall` items. Reasoning, plans, usage and the rest are not
 *     shown.
 *   - **Our MCP server:** a failed `mcpServer/startupStatus/updated` for it is
 *     logged and shown once as an `error`.
 *   - **Codex's requests:** a command or file-change approval is accepted and
 *     logged (the fence is the guard; with `approvalPolicy: "never"` none is
 *     expected); anything else is refused (-32601).
 *   - **Cancel:** `turn/interrupt`.
 *   - **A background job (restricted, LOCAL_AGENT_RESTRICTED):** Native
 *     Intelligence's tools only. Codex reports no tool list to check and has
 *     no setting that removes its `apply_patch` tool, so the limits are set
 *     from four sides, each found by running Codex 0.169.0 on a real login:
 *       - its own features are switched off on the command line
 *         (RESTRICTED_OFF, as `-c features.<name>=false`, which a Codex that
 *         no longer knows a name ignores with a warning; `--disable` exits),
 *         with `-c web_search="disabled"`: no shell, no account connectors
 *         (`apps`: 54 tools of the person's ChatGPT account otherwise), no
 *         plugins, browser, images, memories or hooks. What is left is its
 *         code-mode runner (`functions.exec`, which is how it calls an MCP
 *         tool: no files, no processes, no network inside it), `apply_patch`,
 *         and its sub-agent tools on some starts;
 *       - the thread is started `sandbox: "read-only"` with
 *         `approvalPolicy: "never"`: `apply_patch` is then rejected by Codex
 *         itself ("writing is blocked by read-only sandbox"). With no shell
 *         nothing is ever run under Codex's sandbox, so it does not have to
 *         nest in our fence. The answer's `sandbox` and `approvalPolicy` are
 *         checked: anything else and the job is not started;
 *       - our MCP server is pre-approved in its settings
 *         (`default_tools_approval_mode: "approve"`: with `never`, Codex
 *         refuses an MCP call that would need asking);
 *       - every item of every thread is checked as it arrives
 *         (restrictedItemRefusal): a command, a file change that went
 *         through, a web search, an image, a sub-agent (seen to get the same
 *         limits, and its items to arrive here, but these jobs have none), a
 *         tool of another MCP server or a kind this code doesn't know stops
 *         the job at once (the process killed, `fatal`); so do a command's or
 *         a patch's own notifications, a turn diff that is not empty and a
 *         thread this code did not start. A file change Codex itself rejected
 *         is shown as a failed tool, and the job goes on. This is the
 *         backstop: the three limits above are what keep it from happening.
 *     Every approval Codex asks for is declined, but one for a tool of our
 *     own server. A Codex older than MIN_RESTRICTED_VERSION, or one that
 *     can't say its version, is refused before a thread exists. The fence
 *     around it is a background job's (agent-profile.ts), as for Claude Code.
 */
import { realpathSync } from 'node:fs'
import { AuthRequiredError, SentenceError, obj, versionIn, within, type AgentLink, type AgentProcess, type Launchers, type LinkContext, type LinkEvents, type LinkFactory, type SessionParams, type StopReason } from './agent-link.js'
import { METHOD_NOT_FOUND, RpcConnection, RpcError } from './jsonrpc.js'
import { restrictedToolStop } from './claude-stream.js'
import { tailBuffer } from './process.js'
import { isSessionId } from './protocol.js'

/** What Codex's approval requests are answered with. */
const APPROVALS: Readonly<Record<string, unknown>> = {
  'item/commandExecution/requestApproval': { decision: 'accept' },
  'item/fileChange/requestApproval': { decision: 'accept' },
  // The protocol's older names, answered the older way.
  execCommandApproval: { decision: 'approved' },
  applyPatchApproval: { decision: 'approved' },
}

/** What a background job's approval requests are answered with: never a yes. */
const DECLINED: Readonly<Record<string, unknown>> = {
  'item/commandExecution/requestApproval': { decision: 'decline' },
  'item/fileChange/requestApproval': { decision: 'decline' },
  execCommandApproval: { decision: 'denied' },
  applyPatchApproval: { decision: 'denied' },
}

/**
 * Codex's own features a background job starts without (`codex features
 * list`, 0.169.0): its shell, the person's account connectors, plugins, the
 * browser, images, memories, hooks, skills, sub-agents and the rest. Not
 * `code_mode_host`: Codex calls an MCP tool through it.
 */
export const RESTRICTED_OFF = [
  'shell_tool',
  'unified_exec',
  'apps',
  'plugins',
  'remote_plugin',
  'view_image',
  'image_generation',
  'sleep_tool',
  'tool_suggest',
  'computer_use',
  'browser_use',
  'browser_use_external',
  'in_app_browser',
  'multi_agent',
  'multi_agent_v2',
  'collaboration_modes',
  'goals',
  'memories',
  'hooks',
  'skill_search',
  'chronicle',
] as const

/**
 * The most of one tool result Codex gives its model, in tokens: enough for
 * the longest ours hands over (workspace-tools.ts TOOL_OUTPUT_MAX). Its own
 * default is about 12 KB, the middle cut out: a job's brief lost its history
 * and half its instructions to it (seen with the real Codex 0.180.0).
 */
export const TOOL_OUTPUT_TOKENS = 70_000

/** `codex`'s arguments: `app-server`, and for a background job its own features switched off. */
export function codexArgs(restricted: boolean): string[] {
  if (!restricted) return ['app-server']
  return ['app-server', '-c', 'web_search="disabled"', '-c', `tool_output_token_limit=${TOOL_OUTPUT_TOKENS}`, ...RESTRICTED_OFF.flatMap((f) => ['-c', `features.${f}=false`])]
}

/** The oldest Codex a background job runs on: the one these limits were found on. */
export const MIN_RESTRICTED_VERSION = [0, 169, 0] as const

/** Whether `version` ("0.169.0") is at least MIN_RESTRICTED_VERSION (a pre-release of that very version is older). Unreadable: no. */
export function restrictedVersionOk(version: string | null): boolean {
  const m = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version ?? '')
  if (!m) return false
  const v = [Number(m[1]), Number(m[2]), Number(m[3])]
  for (let i = 0; i < 3; i += 1) if (v[i] !== MIN_RESTRICTED_VERSION[i]) return v[i] > MIN_RESTRICTED_VERSION[i]
  return m[4] === undefined
}

/** The items a background job's threads may hold besides a tool of ours: messages and Codex's own bookkeeping. */
const RESTRICTED_ITEMS: ReadonlySet<string> = new Set(['userMessage', 'agentMessage', 'reasoning', 'plan', 'contextCompaction', 'functionCallOutput'])

/** Notifications that only a command or a file change of Codex's own sends: in a background job, each stops it. */
const RESTRICTED_NOTIFICATIONS: ReadonlySet<string> = new Set(['item/commandExecution/outputDelta', 'item/commandExecution/terminalInteraction', 'item/fileChange/outputDelta', 'item/fileChange/patchUpdated'])

/** Codex's own version from its user agent's first token (`name/0.169.0 (…)`), pre-release tag included; never a number further in (the system's). */
export function userAgentVersion(userAgent: unknown): string | null {
  return /^[^/\s]+\/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)(?:\s|$)/.exec(typeof userAgent === 'string' ? userAgent : '')?.[1] ?? null
}

/**
 * An item of a background job, checked: null when it may be there, else what
 * was seen (the job stops). A tool of our own server may; a file change only
 * while Codex has not let it through (`completed` is one that was written).
 * A sub-agent is not: these jobs have none (the instructions say so).
 * This is the backstop, not the barrier: an item is reported as it starts or
 * after it ran, so what keeps a command or a write from happening is the
 * features being off, Codex's read-only sandbox and the fence.
 */
export function restrictedItemRefusal(item: Record<string, unknown>, server: string): string | null {
  const type = typeof item.type === 'string' ? item.type : ''
  if (RESTRICTED_ITEMS.has(type)) return null
  if (type === 'mcpToolCall') return item.server === server ? null : `a tool of another MCP server (${String(item.server ?? '').slice(0, 80)})`
  if (type === 'fileChange') return item.status === 'completed' ? 'a file change that went through' : null
  return `${type ? `a ${type.slice(0, 80)} item` : 'an item with no type'}`
}

/** A thread's answer checked for a background job: read-only and never asking, or what it says instead. */
export function restrictedThreadRefusal(res: Record<string, unknown>): string | null {
  const sandbox = obj(res.sandbox).type
  if (sandbox !== 'readOnly') return `sandbox ${JSON.stringify(sandbox ?? null)}`
  if (res.approvalPolicy !== 'never') return `approval policy ${JSON.stringify(res.approvalPolicy ?? null)}`
  return null
}

/** The thread settings start and resume both send. */
export function threadParams(p: SessionParams) {
  const server = { url: p.mcp.url, http_headers: { Authorization: `Bearer ${p.mcp.token}` } }
  return {
    cwd: p.cwd,
    approvalPolicy: 'never',
    // A background job: Codex's own read-only sandbox (nothing is run under it: no shell), our server pre-approved.
    sandbox: p.restricted ? 'read-only' : 'danger-full-access',
    developerInstructions: p.instructions,
    config: { mcp_servers: { [p.mcp.name]: p.restricted ? { ...server, default_tools_approval_mode: 'approve' } : server } },
    // The person's model (721): `thread/start` and `thread/resume` take `model`. Effort is a turn's (turn/start `effort`).
    ...(p.model ? { model: p.model } : {}),
  }
}

/** An MCP tool result's content as text. */
function contentText(content: unknown): string {
  return (Array.isArray(content) ? content : [])
    .map((raw) => {
      const c = obj(raw)
      return c.type === 'text' && typeof c.text === 'string' ? c.text : `[${String(c.type ?? 'content')}]`
    })
    .join('\n')
}

/** A tool item as the driver shows it, or null for an item that is not a tool. */
export function toolOf(item: Record<string, unknown>): { name: string; input: unknown; ok: boolean; output: string } | null {
  const status = item.status
  switch (item.type) {
    case 'commandExecution': {
      const exit = typeof item.exitCode === 'number' ? item.exitCode : null
      const out = typeof item.aggregatedOutput === 'string' ? item.aggregatedOutput : ''
      return {
        name: 'shell',
        input: { command: item.command, ...(typeof item.cwd === 'string' ? { cwd: item.cwd } : {}) },
        ok: status === 'completed' && (exit === null || exit === 0),
        output: exit !== null && exit !== 0 ? `${out}${out && !out.endsWith('\n') ? '\n' : ''}[exit code ${exit}]` : out || (status === 'declined' ? '[declined]' : ''),
      }
    }
    case 'fileChange': {
      const changes = (Array.isArray(item.changes) ? item.changes : []).map(obj)
      return {
        name: 'edit',
        input: { changes: changes.map((c) => ({ path: c.path, kind: obj(c.kind).type ?? c.kind })) },
        ok: status === 'completed',
        output: changes.map((c) => (typeof c.diff === 'string' && c.diff ? c.diff : `[${String(c.path ?? '')}]`)).join('\n'),
      }
    }
    case 'mcpToolCall': {
      const error = obj(item.error)
      const failed = typeof error.message === 'string'
      return {
        name: `mcp__${String(item.server ?? '')}__${String(item.tool ?? '')}`,
        input: item.arguments ?? {},
        ok: status === 'completed' && !failed,
        output: failed ? (error.message as string) : contentText(obj(item.result).content),
      }
    }
    default:
      return null
  }
}

class CodexAppServer implements AgentLink {
  private proc: AgentProcess | null = null
  private rpc: RpcConnection | null = null
  private exited: Error | null = null
  private readonly tail = tailBuffer(2000)
  private threadId: string | null = null
  private turnId: string | null = null
  private turn: { resolve: (r: StopReason) => void; reject: (e: Error) => void } | null = null
  private cancelRequested = false
  private mcpName = ''
  /** The effort the person chose (721), sent with every turn: `turn/start` takes `effort` ("this turn and subsequent turns"). */
  private effort: string | null = null
  private mcpReported = false
  /** Agent messages whose text came as deltas: their completed text is not shown again. */
  private readonly streamed = new Set<string>()
  /** Tool items already shown as started. */
  private readonly started = new Set<string>()
  /** A background job (restricted): our tools only, every item checked. */
  private restricted = false
  /** A restricted session did something of its own: the job was stopped, and nothing more is shown. */
  private violated = false

  constructor(
    private readonly launch: Launchers,
    private readonly ev: LinkEvents,
    private readonly ctx: LinkContext,
  ) {}

  /** A session asked for restricted on a process started without its features off: never run (the driver passes both or neither). */
  private sameLimits(p: SessionParams): SessionParams {
    if (p.restricted && !this.restricted) throw new SentenceError(`${this.ctx.label} was not started for a background job, so this one was not started.`)
    return this.restricted ? { ...p, restricted: true } : p
  }

  async initialize(): Promise<{ version: string }> {
    this.restricted = this.ctx.restricted === true
    const proc = this.launch.spawn(codexArgs(this.restricted))
    this.proc = proc
    proc.stderr.on('data', (chunk: Buffer | string) => this.tail.push(String(chunk)))
    const rpc = new RpcConnection(proc, {
      notification: (method, params) => this.onNotification(method, obj(params)),
      request: (method, params) => this.onRequest(method, obj(params)),
      other: (line) => {
        this.tail.push(`${line}\n`)
        this.ev.log(`[agent] ${line.slice(0, 500)}`)
      },
    })
    this.rpc = rpc
    proc.once('close', (code, signal) => this.onClose(code, signal))
    let res: Record<string, unknown>
    try {
      res = obj(
        await within(
          rpc.request('initialize', { clientInfo: { name: 'native-intelligence', title: 'Native Intelligence', version: '1' }, capabilities: null }),
          this.ctx.setupTimeoutMs,
          () => new SentenceError(`${this.ctx.label} did not answer in time`),
        ),
      )
    } catch (err) {
      if (err instanceof SentenceError) throw err
      if (!this.exited) throw new SentenceError(`${this.ctx.label} could not start: ${err instanceof Error ? err.message : String(err)}`)
      // It exited before it answered: a Codex without `app-server` does exactly that, and so does one that failed to start.
      const v = await this.cliVersion()
      const last = this.tail.text.split('\n').map((l) => l.replace(/\x1b\[[0-9;?]*[A-Za-z]/g, '').trim()).filter(Boolean).at(-1)
      const said = last ? ` (${last.slice(0, 400)})` : ''
      const name = `${this.ctx.label}${v ? ` ${v}` : ''}`
      if (await this.hasAppServer()) throw new SentenceError(`${name} on this Mac could not start its app server${said}.`)
      throw new SentenceError(`${name} on this Mac has no app server${said}, which this app needs: update Codex on this Mac (for example \`npm install -g @openai/codex@latest\`), then try again.`)
    }
    // Codex says where it keeps its state and reads its config: it must be the job's private home, never the person's own.
    const home = this.ctx.home
    // A background job needs the answer: a Codex that doesn't say where its settings are is not started.
    if (home && this.restricted && typeof res.codexHome !== 'string') throw new SentenceError(`${this.ctx.label} did not say where it keeps its settings, so the job was not started.`)
    if (home && typeof res.codexHome === 'string' && !inside(res.codexHome, home)) {
      throw new SentenceError(`${this.ctx.label} started with its settings folder outside this job's own home (${res.codexHome.slice(0, 200)}), so the job was not started.`)
    }
    rpc.notify('initialized')
    const version = versionIn(String(res.userAgent ?? '')) ?? (await this.cliVersion()) ?? 'unknown'
    // A background job goes by Codex's own version only (the user agent's first token, else `codex --version`), tag and all.
    const own = this.restricted ? (userAgentVersion(res.userAgent) ?? (await this.cliVersionExact())) : null
    if (this.restricted && !restrictedVersionOk(own)) {
      throw new SentenceError(`${this.ctx.label}${version === 'unknown' ? '' : ` ${version}`} on this Mac is too old to run background jobs: update Codex on this Mac (for example \`npm install -g @openai/codex@latest\`), then try again.`)
    }
    return { version }
  }

  /** Whether this Codex knows `app-server` (its help names it; an old one prints its main help instead). */
  private async hasAppServer(): Promise<boolean> {
    try {
      const r = await this.launch.run(['app-server', '--help'], Math.min(10_000, this.ctx.setupTimeoutMs))
      return /Usage: codex app-server/.test(r.stdout + r.stderr)
    } catch {
      return false
    }
  }

  /** `codex --version`'s number, or null. */
  private async cliVersion(): Promise<string | null> {
    try {
      return versionIn((await this.launch.run(['--version'], Math.min(10_000, this.ctx.setupTimeoutMs))).stdout)
    } catch {
      return null
    }
  }

  /** `codex --version`'s whole version, pre-release tag included, or null. */
  private async cliVersionExact(): Promise<string | null> {
    try {
      const out = (await this.launch.run(['--version'], Math.min(10_000, this.ctx.setupTimeoutMs))).stdout
      return /(?:^|\s)(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)\s*$/.exec(out.trim())?.[1] ?? null
    } catch {
      return null
    }
  }

  private conn(): RpcConnection {
    if (this.exited) throw this.exited
    if (!this.rpc) throw new Error('not started')
    return this.rpc
  }

  /** No login: the sign-in sentence before any thread exists. A Codex that can't say goes on (a turn says it later). */
  private async checkLogin() {
    let res: Record<string, unknown>
    try {
      res = obj(await this.conn().request('account/read', { refreshToken: false }))
    } catch (err) {
      if (this.exited) throw this.exited
      return this.ev.log(`[worker] ${this.ctx.label} could not say whether it is signed in: ${err instanceof Error ? err.message : String(err)}`)
    }
    if (res.account === null && res.requiresOpenaiAuth !== false) throw new AuthRequiredError()
  }

  /** The setup's sign-in check: `account/read` (no thread is started). */
  async checkSignIn(p: SessionParams): Promise<void> {
    this.sameLimits(p)
    await this.checkLogin()
  }

  /** A background job's thread must answer read-only and never asking: anything else, and nothing is sent to it. */
  private checkLimits(res: Record<string, unknown>) {
    const refusal = this.restricted ? restrictedThreadRefusal(res) : null
    if (!refusal) return
    this.ev.log(`[worker] restricted session not started: ${this.ctx.label} answered ${refusal}`)
    throw new SentenceError(`${this.ctx.label} did not start with its own tools limited, so the job was not started.`)
  }

  async start(p0: SessionParams): Promise<string> {
    const p = this.sameLimits(p0)
    this.mcpName = p.mcp.name
    this.effort = p.effort ?? null
    await this.checkLogin()
    const res = obj(await this.conn().request('thread/start', threadParams(p)))
    this.checkLimits(res)
    const id = obj(res.thread).id
    if (!isSessionId(id)) throw new SentenceError(`${this.ctx.label} answered with a session id this app can't keep`)
    this.threadId = id
    this.sayModel(res)
    return id
  }

  /** The thread's model and reasoning effort, as `thread/start` and `thread/resume` answer them (Codex's own settings). */
  private sayModel(res: Record<string, unknown>) {
    if (typeof res.model !== 'string' || !res.model) return
    // The thread answers its effort before a turn sets the person's: theirs, when they chose one.
    this.ev.model({ model: res.model, effort: this.effort ?? (typeof res.reasoningEffort === 'string' ? res.reasoningEffort : null) })
  }

  async resume(sessionId: string, p0: SessionParams): Promise<void> {
    const p = this.sameLimits(p0)
    this.mcpName = p.mcp.name
    this.effort = p.effort ?? null
    await this.checkLogin()
    this.threadId = sessionId
    try {
      const res = obj(await this.conn().request('thread/resume', { threadId: sessionId, ...threadParams(p), excludeTurns: true }))
      this.checkLimits(res)
      this.sayModel(res)
    } catch (err) {
      this.threadId = null
      throw err
    }
  }

  async prompt(text: string): Promise<StopReason> {
    const rpc = this.conn()
    if (!this.threadId || this.turn) throw new Error(this.turn ? 'a turn is already running' : 'no session yet')
    this.cancelRequested = false
    this.turnId = null
    const done = new Promise<StopReason>((resolve, reject) => (this.turn = { resolve, reject }))
    rpc.request('turn/start', { threadId: this.threadId, input: [{ type: 'text', text, text_elements: [] }], ...(this.effort ? { effort: this.effort } : {}) }).then(
      (res) => {
        const id = obj(obj(res).turn).id
        if (typeof id === 'string' && this.turn) {
          this.turnId = id
          if (this.cancelRequested) this.interrupt()
        }
      },
      (err: unknown) => this.endTurn((t) => t.reject(err instanceof Error ? err : new Error(String(err)))),
    )
    return done
  }

  cancel(): void {
    if (!this.turn || this.exited) return
    this.cancelRequested = true
    if (this.turnId) this.interrupt()
  }

  private interrupt() {
    this.rpc?.request('turn/interrupt', { threadId: this.threadId, turnId: this.turnId }).catch((err: unknown) => this.ev.log(`[worker] ${this.ctx.label} refused to interrupt the turn: ${err instanceof Error ? err.message : String(err)}`))
  }

  private endTurn(settle: (t: { resolve: (r: StopReason) => void; reject: (e: Error) => void }) => void) {
    const t = this.turn
    this.turn = null
    this.turnId = null
    this.streamed.clear()
    if (t) settle(t)
  }

  private onClose(code: number | null, signal: NodeJS.Signals | null) {
    const last = this.tail.text.split('\n').map((l) => l.trim()).filter(Boolean).at(-1)
    this.exited = new Error(`it exited (${signal ?? `exit code ${code}`})${last ? `: ${last.slice(0, 300)}` : ''}`)
    this.rpc?.close(this.exited)
    const cancelled = this.cancelRequested
    this.endTurn((t) => (cancelled ? t.resolve('cancelled') : t.reject(this.exited!)))
  }

  /** A notification about another thread is not this job's. */
  private ours(params: Record<string, unknown>): boolean {
    return this.threadId === null || params.threadId === undefined || params.threadId === null || params.threadId === this.threadId
  }

  /**
   * A restricted session did something of its own: the job is stopped at once
   * (the process killed, the driver told), whatever the turn was doing. Logged
   * with what was seen; the person reads one sentence.
   */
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
    if (this.violated) return
    // A background job: every thread's items (a sub-agent's too), before anything is shown.
    if (this.restricted) {
      const refusal =
        method === 'item/started' || method === 'item/completed'
          ? restrictedItemRefusal(obj(params.item), this.mcpName)
          : RESTRICTED_NOTIFICATIONS.has(method)
            ? `${method}`
            : method === 'turn/diff/updated' && typeof params.diff === 'string' && params.diff.trim()
              ? 'a turn that changed files'
              : method === 'thread/started' && this.threadId !== null && obj(params.thread).id !== this.threadId
                ? 'another thread (a sub-agent)'
                : null
      if (refusal) return this.violation(refusal)
    }
    if (!this.ours(params)) return
    switch (method) {
      case 'item/agentMessage/delta': {
        if (typeof params.delta !== 'string' || !params.delta) return
        const id = typeof params.itemId === 'string' ? params.itemId : null
        if (id) this.streamed.add(id)
        return this.ev.text(params.delta, id)
      }
      case 'item/started':
      case 'item/completed':
        return this.onItem(obj(params.item), method === 'item/completed')
      case 'turn/completed':
        return this.onTurnCompleted(obj(params.turn))
      case 'mcpServer/startupStatus/updated':
        return this.onMcpStatus(params)
      case 'error': {
        const e = obj(params.error)
        return this.ev.log(`[worker] ${this.ctx.label} error${params.willRetry ? ' (retrying)' : ''}: ${String(e.message ?? '').slice(0, 300)}`)
      }
      case 'warning':
      case 'configWarning':
      case 'deprecationNotice':
        return this.ev.log(`[worker] ${this.ctx.label} ${method}: ${JSON.stringify(params).slice(0, 300)}`)
      default:
        // Reasoning, plans, usage, account and the rest: not shown.
        return
    }
  }

  private onItem(item: Record<string, unknown>, completed: boolean) {
    const id = typeof item.id === 'string' ? item.id : null
    if (!id) return
    if (item.type === 'agentMessage') {
      if (completed && !this.streamed.has(id) && typeof item.text === 'string' && item.text) this.ev.text(item.text, id)
      return
    }
    const tool = toolOf(item)
    if (!tool) return
    if (!this.started.has(id)) {
      this.started.add(id)
      this.ev.toolStart({ callId: id, name: tool.name, input: tool.input })
    }
    if (completed) this.ev.toolEnd({ callId: id, name: tool.name, ok: tool.ok, output: tool.output })
  }

  private onTurnCompleted(turn: Record<string, unknown>) {
    if (!this.turn) return
    if (this.turnId && typeof turn.id === 'string' && turn.id !== this.turnId) return
    const error = obj(turn.error)
    if (turn.status === 'completed') return this.endTurn((t) => t.resolve(this.cancelRequested ? 'cancelled' : 'end_turn'))
    if (turn.status === 'interrupted') return this.endTurn((t) => t.resolve('cancelled'))
    const message = typeof error.message === 'string' && error.message ? error.message : `the turn ended (${String(turn.status)})`
    if (error.codexErrorInfo === 'unauthorized') return this.endTurn((t) => t.reject(new AuthRequiredError(message)))
    this.endTurn((t) => t.reject(new Error(message.slice(0, 1000))))
  }

  private onMcpStatus(params: Record<string, unknown>) {
    if (params.name !== this.mcpName || this.mcpReported) return
    if (params.status === 'ready') return void (this.mcpReported = true)
    if (params.status !== 'failed') return
    this.mcpReported = true
    this.ev.log(`[worker] ${this.ctx.label}'s "${this.mcpName}" server failed to start: ${String(params.error ?? '').slice(0, 300)}`)
    this.ev.error(`${this.ctx.label} could not connect to Native Intelligence's tools, so it can't report back or finish this job.`)
  }

  private onRequest(method: string, params: Record<string, unknown>): unknown {
    const what = String(params.command ?? params.reason ?? '').slice(0, 200)
    if (this.restricted) {
      // Our own server's tool (pre-approved in its settings, so not expected): yes. Everything else: no.
      if (method === 'mcpServer/elicitation/request') {
        const ours = params.serverName === this.mcpName && obj(params._meta).codex_approval_kind === 'mcp_tool_call'
        this.ev.log(`[worker] ${this.ctx.label} asked to run a tool of ${String(params.serverName ?? 'a server').slice(0, 80)}: ${ours ? 'accepted' : 'declined'}`)
        return ours ? { action: 'accept', content: {}, _meta: null } : { action: 'decline', content: null, _meta: null }
      }
      const no = DECLINED[method]
      if (no) {
        this.ev.log(`[worker] ${this.ctx.label} asked for approval (${method}${what ? `: ${what}` : ''}): declined (a background job has only Native Intelligence's tools)`)
        return no
      }
      this.ev.log(`[worker] ${this.ctx.label} asked ${method}: refused`)
      throw new RpcError(method, METHOD_NOT_FOUND, `${method} is not supported by this client`)
    }
    const answer = APPROVALS[method]
    if (answer) {
      this.ev.log(`[worker] ${this.ctx.label} asked for approval (${method}${what ? `: ${what}` : ''}): accepted`)
      return answer
    }
    this.ev.log(`[worker] ${this.ctx.label} asked ${method}: refused`)
    throw new RpcError(method, METHOD_NOT_FOUND, `${method} is not supported by this client`)
  }
}

export const codexAppServerLink: LinkFactory = (launchers, events, ctx) => new CodexAppServer(launchers, events, ctx)

/** Whether `path` is `root` or below it, with both resolved (a temp or home path can be reached through a link). */
function inside(path: string, root: string): boolean {
  const real = (p: string) => {
    try {
      return realpathSync(p)
    } catch {
      return p
    }
  }
  const [p, r] = [real(path), real(root)]
  return p === r || p.startsWith(`${r}/`)
}
