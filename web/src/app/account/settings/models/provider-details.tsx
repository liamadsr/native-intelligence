'use client'

/**
 * What a configured provider shows when it is opened ("Manage") in the
 * providers list of Settings › Model providers (./providers-section.tsx),
 * from GET /api/account/ai-jobs/engines (src/lib/ai/jobs/engines.ts). Until
 * 2026-12-08 these were the cards of the Engines tab (docs/plans/models-and-jobs.md,
 * phase 2); everything those cards could do is here.
 *
 *  - Our models: an admin also sees calls meant for our own key that were
 *    billed to credits (`OwnKeyWarning`); nobody else does.
 *  - Your ChatGPT plan (`ChatGptDetail`): what can run on it, and
 *    Disconnect, for a paid account that connected it.
 *  - A model server on a computer (`ServerDetail`): its state, its models
 *    (on disk too, for an installed one that isn't running), whether jobs may
 *    use them (Allow asks the computer: its confirm, one per server; Turn off
 *    takes the yes back there with no confirm), the model the agent on that
 *    computer uses when it is this server's (and "Use our models" for it),
 *    the jobs thinking on the computer's models. A server on another machine
 *    on the network is labelled "for the agent on this computer only": a
 *    background job's model calls only go to a model server on the computer
 *    itself (S1), and a model picked there says so. Picking one of its models
 *    for the agent on that computer only ASKS the computer too.
 *  - A coding agent on a computer (`AgentsDetail`, phase 5): the computer's
 *    coding agents and whether each is set up there, and per agent whether
 *    it may run background jobs ("Background jobs: On/Off"). Turning it on
 *    only asks the computer (POST /api/account/local-models with
 *    `backgroundAgent`); turning it off needs no confirm there. An agent that
 *    can't (Codex on an app older than 0.2.123, GitHub Copilot older than
 *    0.2.125) shows its reason only.
 *  - Adding a server by address (`AddServerForm`), offered by Add provider.
 *
 * Every change to a computer is only ASKED (POST /api/account/local-models,
 * ./use-computer-ask.ts): the computer shows its own confirm, and only a yes
 * there changes anything. The page follows the request and says how it went;
 * a yes reads the providers and the jobs again (`onChanged`). A computer
 * whose app can't be asked offers no change.
 */
import { useState, type FormEvent } from 'react'
import { AlertTriangle, Check, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { EngineBackgroundAgent, EngineComputer, EnginesResponse } from '@/lib/ai/jobs/engines'
import { chosenServerOnThisComputer, NETWORK_SERVER_NOT_FOR_JOBS, type LocalModelServerView } from '@/lib/local-agent/local-models-view'
import { CHATGPT_CONNECT_HREF, formatUsd, timeAgo } from './format'
import { useComputerAsk, LOCAL_MODELS_URL, type Ask, type AskBody } from './use-computer-ask'

export const ENGINES_URL = '/api/account/ai-jobs/engines'
export { LOCAL_MODELS_URL, CHATGPT_CONNECT_HREF }
export const CHATGPT_CONNECTION_URL = '/api/account/chatgpt-connection'

export function isEngines(body: unknown): body is EnginesResponse {
  const b = body as Partial<EnginesResponse> | null
  return !!b && Array.isArray(b.computers) && !!b.ours && !!b.chatgpt
}

/** Every control in a row's header is 24px tall. */
export const HEADER_BUTTON =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md border border-border px-2 text-xs text-foreground/90 hover:bg-accent disabled:opacity-60'
export const BADGE = 'rounded-full border border-border px-1.5 py-px text-[10px] text-muted-foreground'

/** Online, or when it was last seen. */
export function seenLine(c: Pick<EngineComputer, 'online' | 'lastSeenAt'>, now = Date.now()): string {
  if (c.online) return 'Online'
  return c.lastSeenAt ? `Last seen ${timeAgo(c.lastSeenAt, now)}` : 'Not seen yet'
}

/** A server's state, in a few words. */
export function serverState(server: LocalModelServerView): string {
  if (server.refused) return server.refused
  if (server.running) return 'Running'
  return server.installed ? 'Installed, not running' : 'Not running'
}

/** A server jobs could use (S1): on the computer itself, not refused, with models (running, or on disk). */
export function serverOfferedToJobs(computer: Pick<EngineComputer, 'localModelPerJob'>, server: LocalModelServerView): boolean {
  return (
    computer.localModelPerJob &&
    server.onThisComputer &&
    !server.refused &&
    (server.running ? server.models.length > 0 : server.installed && server.diskModels.length > 0)
  )
}

/** The models a server has to offer now: the running ones, else the ones on disk. */
export function serverModels(server: LocalModelServerView): string[] {
  return server.running ? server.models : server.installed ? server.diskModels : []
}

/** The computer can be asked for a change now. */
export function canAskComputer(computer: Pick<EngineComputer, 'canChangeLocalModel' | 'online'>): boolean {
  return computer.canChangeLocalModel && computer.online
}

// ── Our models ──────────────────────────────────────────────────────────────

export function OwnKeyWarning({ warning }: { warning: NonNullable<EnginesResponse['ours']['ownKeyWarning']> }) {
  return (
    <div data-engine-own-key-warning="" role="status" className="rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">
      <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
        <AlertTriangle className="h-3.5 w-3.5" /> Admin: calls billed to credits instead of our own key (7 days)
      </p>
      <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
        {warning.map((w) => (
          <li key={w.vendor}>
            {w.vendor}: {w.creditCalls} {w.creditCalls === 1 ? 'call' : 'calls'} on credits ({formatUsd(w.creditCostUsd)}), {w.ownKeyCalls} on our key
          </li>
        ))}
      </ul>
    </div>
  )
}

// ── ChatGPT plan ────────────────────────────────────────────────────────────

/** The plan is connected and enabled (a revoked or switched-off one is not). */
export function chatgptConnected(data: EnginesResponse): boolean {
  const conn = data.chatgpt.connection
  return !!conn && conn.status !== 'revoked' && conn.planEnabled
}

/** A connected plan, for a paid account that manages it: what runs there, and Disconnect. */
export function ChatGptDetail({ onChanged }: { onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function disconnect() {
    setBusy(true)
    setError(null)
    try {
      const res = await fetch(CHATGPT_CONNECTION_URL, { method: 'DELETE' })
      if (!res.ok) setError('Couldn’t disconnect. Try again in a moment.')
      else onChanged()
    } catch {
      setError('Couldn’t disconnect. Try again in a moment.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-start justify-between gap-3">
        <p className="text-[13px] text-muted-foreground">
          Choose it for a job below: drafts, memory, notes from recordings, briefings and helpers can run on it. Coding can’t.
        </p>
        <button type="button" data-engine-chatgpt="disconnect" disabled={busy} onClick={() => void disconnect()} className={HEADER_BUTTON}>
          {busy && <Loader2 className="h-3 w-3 animate-spin" />}
          Disconnect
        </button>
      </div>
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

// ── Asking a computer ───────────────────────────────────────────────────────

const ASK_WORDS: Record<string, string> = {
  confirmed: 'Done. Your computer said yes.',
  declined: 'Your computer said no, so nothing changed.',
  expired: 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?',
  failed: 'Your computer couldn’t make that change.',
}

/** Ask this computer (the shared hook, ./use-computer-ask.ts); `onDone` runs on a yes. */
export function useLocalModelAsk(deviceId: string, onDone: () => void) {
  const { ask, post: postTo } = useComputerAsk((status) => {
    if (status === 'confirmed') onDone()
  })
  const post = (what: AskBody) => postTo(deviceId, what)
  const send = (server: string, model: string | null) => post({ server, model })
  return { ask, send, post }
}

/** How an ask is going: "Confirm on <computer>…" (`waiting`, else "Asked <computer>…"), then its answer. */
export function AskLine({ ask, name, waiting }: { ask: Ask | null; name: string; waiting?: string }) {
  if (!ask) return null
  if (ask.kind === 'asking' || ask.kind === 'waiting') {
    return (
      <p role="status" data-engine-ask="waiting" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> {waiting ?? `Asked ${name}. Say yes there to make the change.`}
      </p>
    )
  }
  if (ask.kind === 'error') {
    return (
      <p role="alert" data-engine-ask="error" className="text-xs text-destructive">
        {ask.message}
      </p>
    )
  }
  return (
    <p role="status" data-engine-ask={ask.status} className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {ask.status === 'confirmed' && <Check className="h-3.5 w-3.5 text-emerald-500" />}
      {ASK_WORDS[ask.status] ?? ASK_WORDS.failed}
      {ask.status === 'failed' && ask.message ? ` ${ask.message}` : ''}
    </p>
  )
}

// ── A model server on a computer ────────────────────────────────────────────

function serverName(servers: LocalModelServerView[], id: string | null): string {
  const s = servers.find((x) => x.id === id)
  if (!s) return 'its server'
  return s.addedByYou ? `${s.name} at ${s.url}` : s.name
}

/** One model server, opened: everything about it on that computer, and what can be asked of it there. */
export function ServerDetail({ computer, server, onChanged }: { computer: EngineComputer; server: LocalModelServerView; onChanged: () => void }) {
  const { ask, send, post } = useLocalModelAsk(computer.deviceId, onChanged)
  const lm = computer.localModels
  const canChange = canAskComputer(computer)
  const busy = ask?.kind === 'asking' || ask?.kind === 'waiting'
  const chosen = lm?.chosen ?? null
  const servers = lm?.servers ?? []
  const agentHere = !!chosen && chosen.server === server.id
  const forJobs = serverOfferedToJobs(computer, server)
  const onDisk = !server.running && server.installed ? server.diskModels : []
  // The jobs thinking on the computer's model: said once, on the server its agent uses (else on a server jobs may use).
  const localJobsHere = computer.localJobs.length > 0 && (agentHere || (server.allowed && !servers.some((x) => x.id === chosen?.server)))

  return (
    <div data-engine-computer={computer.deviceId} data-engine-server={server.id} className="space-y-3">
      <div
        data-state={server.refused ? 'refused' : server.running ? 'running' : server.installed ? 'installed' : 'stopped'}
        className="space-y-2"
      >
        <p className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="font-mono text-xs text-muted-foreground">{server.url}</span>
          {server.addedByYou && (
            <span data-engine-added-by-you="" className={BADGE}>
              Added by you
            </span>
          )}
          {!server.onThisComputer && (
            <span data-engine-on-network="" className={BADGE}>
              On your network: for the agent on this computer only
            </span>
          )}
          <span data-engine-server-state="" className="text-xs text-muted-foreground">
            {serverState(server)}
          </span>
          {forJobs && (
            <span className="ml-auto flex items-center gap-2">
              <span data-engine-server-jobs={server.allowed ? 'allowed' : 'not-allowed'} className="text-xs text-muted-foreground">
                {server.allowed ? 'Jobs may use its models' : 'Not allowed for jobs yet'}
              </span>
              {server.allowed ? (
                <button
                  type="button"
                  data-engine-server-jobs-off=""
                  disabled={!canChange || busy}
                  onClick={() => void post({ serverForJobs: { server: server.id, jobs: false } })}
                  className={HEADER_BUTTON}
                >
                  Turn off
                </button>
              ) : (
                <button
                  type="button"
                  data-engine-server-jobs-allow=""
                  disabled={!canChange || busy}
                  onClick={() => void post({ serverForJobs: { server: server.id, jobs: true } })}
                  className={HEADER_BUTTON}
                >
                  Allow
                </button>
              )}
            </span>
          )}
        </p>
        {onDisk.length > 0 && (
          <ul data-engine-disk-models="" className="flex flex-wrap gap-1.5">
            {onDisk.map((m) => (
              <li key={m} className="rounded-md border border-dashed border-border px-2 py-0.5 font-mono text-[11px] text-muted-foreground">
                {m}
                {server.contextWindows[m] ? <span className="ml-1 font-sans">· {Math.round(server.contextWindows[m] / 1024)}K</span> : null}
              </li>
            ))}
          </ul>
        )}
        {server.models.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {server.models.map((m) => {
              const inUse = chosen?.server === server.id && chosen.model === m
              return (
                <li key={m}>
                  <button
                    type="button"
                    data-engine-model={m}
                    data-in-use={inUse ? 'yes' : 'no'}
                    title={inUse ? undefined : 'Use it for the agent on this computer'}
                    disabled={!canChange || busy || inUse}
                    onClick={() => void send(server.id, m)}
                    className={cn(
                      'rounded-md border px-2 py-0.5 font-mono text-[11px]',
                      inUse ? 'border-foreground/40 bg-accent text-foreground' : 'border-border text-muted-foreground',
                      canChange && !inUse && 'hover:text-foreground',
                    )}
                  >
                    {m}
                    {server.contextWindows[m] ? <span className="ml-1 font-sans">· {Math.round(server.contextWindows[m] / 1024)}K</span> : null}
                    {inUse && <span className="ml-1 font-sans">· this computer’s agent</span>}
                  </button>
                </li>
              )
            })}
          </ul>
        )}
      </div>

      {agentHere && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p data-engine-local-in-use="" className="text-[13px]">
            The agent on this computer: {chosen?.model} on {serverName(servers, chosen?.server ?? null)}
          </p>
          {canChange && (
            <button type="button" data-engine-use-ours="" disabled={busy} onClick={() => void send('relay', null)} className={HEADER_BUTTON}>
              Use our models
            </button>
          )}
        </div>
      )}
      {agentHere && chosen?.model && !chosenServerOnThisComputer(lm) && (
        <p data-engine-network-model="" className="text-xs text-muted-foreground">
          {NETWORK_SERVER_NOT_FOR_JOBS}
        </p>
      )}
      {localJobsHere && (
        <p data-engine-local-jobs="" className="text-xs text-muted-foreground">
          Thinking on its model: {computer.localJobs.join(', ')}.
        </p>
      )}
      {!computer.canChangeLocalModel && (
        <p className="text-xs text-muted-foreground">Update the Native Intelligence app on this computer to change its model from here.</p>
      )}
      <AskLine ask={ask} name={computer.name} />
    </div>
  )
}

// ── Coding agents and background jobs on a computer (phase 5) ──────────────

const BACKGROUND_DONE: Record<'on' | 'off', Record<string, string>> = {
  on: {
    confirmed: 'Done. Your computer said yes.',
    declined: 'Your computer said no, so nothing changed.',
    expired: 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?',
    failed: 'Your computer couldn’t make that change.',
  },
  off: {
    confirmed: 'Turned off.',
    declined: 'Your computer kept it on.',
    expired: 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?',
    failed: 'Your computer couldn’t turn it off.',
  },
}

/** A computer's coding agents, opened: each one and whether it is set up there, and per agent its background jobs. */
export function AgentsDetail({ computer, onChanged }: { computer: EngineComputer; onChanged: () => void }) {
  const agents = computer.backgroundAgents ?? []
  return (
    <div data-engine-computer={computer.deviceId} className="space-y-3">
      {agents.length > 0 && (
        <ul data-engine-background="" className="space-y-2">
          {agents.map((a) => (
            <BackgroundAgentRow key={a.id} computer={computer} agent={a} onChanged={onChanged} />
          ))}
        </ul>
      )}
      {computer.codingAgents.length > 0 && (
        <div>
          <p className="text-xs font-medium text-muted-foreground">Coding agents on {computer.name}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {computer.codingAgents.map((a) => (
              <li
                key={a.id}
                data-engine-agent={a.id}
                data-allowed={a.allowed ? 'yes' : 'no'}
                className={cn('rounded-lg border px-2 py-1 text-xs', a.allowed ? 'border-border text-foreground' : 'border-dashed border-border text-muted-foreground')}
              >
                {a.label}
                <span className="ml-1 text-muted-foreground">{a.allowed ? '· allowed' : '· not set up'}</span>
                {computer.worker === a.id && <span className="ml-1 text-muted-foreground">· starts new coding</span>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  )
}

function BackgroundAgentRow({ computer, agent, onChanged }: { computer: EngineComputer; agent: EngineBackgroundAgent; onChanged: () => void }) {
  const { ask, post } = useLocalModelAsk(computer.deviceId, onChanged)
  const [asked, setAsked] = useState<'on' | 'off'>('on')
  const busy = ask?.kind === 'asking' || ask?.kind === 'waiting'

  if (agent.state === 'unavailable') {
    return (
      <li data-engine-background-agent={agent.id} data-state="unavailable" className="text-xs text-muted-foreground">
        {agent.reason ?? `${agent.label} can’t run background jobs on this computer.`}
      </li>
    )
  }

  const request = (allow: boolean) => {
    setAsked(allow ? 'on' : 'off')
    void post({ backgroundAgent: { worker: agent.id, allow } })
  }
  const on = agent.state === 'on'
  return (
    <li data-engine-background-agent={agent.id} data-state={agent.state} className="space-y-1">
      <div className="flex min-h-6 items-center justify-between gap-3">
        <p className="text-[13px]">
          {agent.label} <span className="text-muted-foreground">· Background jobs: {on ? 'On' : 'Off'}</span>
        </p>
        {on ? (
          <button type="button" data-engine-background-off="" disabled={busy || !computer.online} onClick={() => request(false)} className={HEADER_BUTTON}>
            Turn off
          </button>
        ) : (
          agent.canAsk && (
            <button type="button" data-engine-background-ask="" disabled={busy || !computer.online} onClick={() => request(true)} className={HEADER_BUTTON}>
              Ask
            </button>
          )
        )}
      </div>
      {agent.jobs.length > 0 && (
        <p data-engine-background-jobs="" className="text-xs text-muted-foreground">
          Used by: {agent.jobs.join(', ')}
        </p>
      )}
      <BackgroundAskLine ask={ask} name={computer.name} allow={asked === 'on'} />
    </li>
  )
}

function BackgroundAskLine({ ask, name, allow }: { ask: Ask | null; name: string; allow: boolean }) {
  if (!ask) return null
  if (ask.kind === 'asking' || ask.kind === 'waiting') {
    return (
      <p role="status" data-engine-ask="waiting" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> {allow ? `Confirm on ${name}…` : `Turning it off on ${name}…`}
      </p>
    )
  }
  if (ask.kind === 'error') {
    return (
      <p role="alert" data-engine-ask="error" className="text-xs text-destructive">
        {ask.message}
      </p>
    )
  }
  const words = BACKGROUND_DONE[allow ? 'on' : 'off']
  return (
    <p role="status" data-engine-ask={ask.status} className="flex items-center gap-1.5 text-xs text-muted-foreground">
      {ask.status === 'confirmed' && <Check className="h-3.5 w-3.5 text-emerald-500" />}
      {words[ask.status] ?? words.failed}
      {ask.status === 'failed' && ask.message ? ` ${ask.message}` : ''}
    </p>
  )
}

// ── Adding a server by address ──────────────────────────────────────────────

/** The add-a-server form's check of the address: the computer checks it again (and resolves it). Pure. */
export function addressProblem(raw: string): string | null {
  const t = raw.trim()
  if (!t) return 'Type the server’s address.'
  let url: URL
  try {
    url = new URL(t)
  } catch {
    return 'That isn’t an address. It looks like http://192.168.1.20:11434.'
  }
  if (url.protocol !== 'http:') return 'Use an http:// address on your own network.'
  if (url.username || url.password) return 'Leave the name and password out of the address.'
  if (url.search || url.hash || !['/', '', '/v1', '/v1/'].includes(url.pathname)) return 'Just the server’s address and port, nothing after them.'
  return null
}

export function AddServerForm({
  onSubmit,
  onCancel,
  disabled,
}: {
  onSubmit: (url: string, model: string | null) => void
  onCancel: () => void
  disabled?: boolean
}) {
  const [url, setUrl] = useState('')
  const [model, setModel] = useState('')
  const [touched, setTouched] = useState(false)
  const problem = addressProblem(url)

  function submit(e: FormEvent) {
    e.preventDefault()
    setTouched(true)
    if (problem) return
    onSubmit(url.trim().replace(/\/+$/, '').replace(/\/v1$/, ''), model.trim() || null)
  }

  return (
    <form data-engine-add-form="" onSubmit={submit} className="space-y-2">
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Address</span>
        <input
          data-engine-add-url=""
          value={url}
          onChange={(e) => setUrl(e.target.value)}
          placeholder="http://192.168.1.20:11434"
          spellCheck={false}
          autoCapitalize="off"
          aria-invalid={touched && !!problem}
          className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs"
        />
      </label>
      <label className="block space-y-1">
        <span className="text-xs text-muted-foreground">Model (optional)</span>
        <input
          data-engine-add-model=""
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="qwen3:32b"
          spellCheck={false}
          autoCapitalize="off"
          className="h-8 w-full rounded-md border border-border bg-background px-2 font-mono text-xs"
        />
      </label>
      {touched && problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
      <p className="text-xs text-muted-foreground">
        An Ollama or LM Studio server on this computer or your own network. The computer checks it and asks you there before it’s
        used; it’s marked “Added by you”.
      </p>
      <div className="flex items-center justify-end gap-2">
        <button type="button" onClick={onCancel} className="h-7 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground">
          Cancel
        </button>
        <button type="submit" data-engine-add-submit="" disabled={disabled} className="h-7 rounded-md bg-foreground px-3 text-xs text-background disabled:opacity-60">
          Ask the computer
        </button>
      </div>
    </form>
  )
}
