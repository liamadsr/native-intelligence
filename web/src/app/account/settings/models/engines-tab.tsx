'use client'

/**
 * Settings › Models › Engines (docs/plans/models-and-jobs.md, phase 2): what
 * the person's jobs can run on, one card each, from GET
 * /api/account/ai-jobs/engines (src/lib/ai/jobs/engines.ts).
 *
 *  - Our models: their cost over the last 30 days. An admin also sees calls
 *    meant for our own key that were billed to credits; nobody else does.
 *  - Your ChatGPT plan: Connect (the same consent as "Continue with
 *    ChatGPT", in connect mode) and Disconnect, for a paid account. A free
 *    account runs on its plan already: one line. Otherwise, no card.
 *  - Each computer: online, or when it was last seen; its coding agents and
 *    whether each is set up there; its local model servers, their models and
 *    the one in use; on Windows, what isn't available there. A server on
 *    another machine on the network is labelled "for the agent on this
 *    computer only": a background job's model calls only go to a model
 *    server on the computer itself (S1), and a model picked there says so.
 *
 * Changing a computer's local model only ASKS it (POST
 * /api/account/local-models): the computer shows its own confirm, and only
 * a yes there changes anything. The page follows the request and says how
 * it went. A computer whose app can't be asked offers no change.
 *
 * Phase 5: per computer, per coding agent, whether it may run background
 * jobs ("Background jobs: On/Off"). Turning it on only asks the computer too
 * (POST /api/account/local-models with `backgroundAgent`, followed the same
 * way): its own confirm, and only a yes there counts. Turning it off needs no
 * confirm there. An agent that can't (Codex) shows its reason only; a
 * computer with nothing to say about it shows nothing.
 */
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { AlertTriangle, Check, Loader2, Monitor, Plus } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import type { EngineBackgroundAgent, EngineComputer, EnginesResponse } from '@/lib/ai/jobs/engines'
import { chosenServerOnThisComputer, NETWORK_SERVER_NOT_FOR_JOBS, type LocalModelServerView } from '@/lib/local-agent/local-models-view'
import { formatUsd, timeAgo } from './format'

export const ENGINES_URL = '/api/account/ai-jobs/engines'
export const LOCAL_MODELS_URL = '/api/account/local-models'
export const CHATGPT_CONNECT_HREF = '/auth/chatgpt?connect=1'
const CHATGPT_CONNECTION_URL = '/api/account/chatgpt-connection'

type Load = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; data: EnginesResponse }

function isEngines(body: unknown): body is EnginesResponse {
  const b = body as Partial<EnginesResponse> | null
  return !!b && Array.isArray(b.computers) && !!b.ours && !!b.chatgpt
}

const CARD = 'rounded-xl border border-border bg-card'
const HEADER = 'flex items-center justify-between gap-3 px-5 pt-4'
const BODY = 'px-5 pb-4 pt-2'
/** Every control in a card's header is 24px tall. */
const HEADER_BUTTON =
  'inline-flex h-6 items-center gap-1 rounded-md border border-border px-2 text-xs text-foreground/90 hover:bg-accent disabled:opacity-60'
const BADGE = 'rounded-full border border-border px-1.5 py-px text-[10px] text-muted-foreground'

export function EnginesTab({ initial }: { initial?: EnginesResponse }) {
  const [load, setLoad] = useState<Load>(initial ? { kind: 'ready', data: initial } : { kind: 'loading' })

  const read = useCallback(async () => {
    try {
      const res = await fetch(ENGINES_URL, { cache: 'no-store' })
      const body: unknown = res.ok ? await res.json() : null
      setLoad(isEngines(body) ? { kind: 'ready', data: body } : { kind: 'failed' })
    } catch {
      setLoad({ kind: 'failed' })
    }
  }, [])

  useEffect(() => {
    if (!initial) void read()
  }, [initial, read])

  if (load.kind === 'loading') {
    return (
      <div className="space-y-2" aria-label="Loading">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-20 w-full rounded-xl" />
        ))}
      </div>
    )
  }
  if (load.kind === 'failed') {
    return (
      <p data-engines-note="failed" className="text-sm text-muted-foreground">
        Engines can’t be shown right now.
      </p>
    )
  }
  const data = load.data
  return (
    <div className="space-y-6">
      <OurModelsCard ours={data.ours} />
      <ChatGptCard data={data} onChanged={() => void read()} />
      {data.computers.length > 0 && (
        <section data-engines-computers="" className="space-y-3">
          <h3 className="text-sm font-medium text-muted-foreground">Your computers</h3>
          {data.computers.map((c) => (
            <ComputerCard key={c.deviceId} computer={c} onChanged={() => void read()} />
          ))}
        </section>
      )}
    </div>
  )
}

// ── Our models ──────────────────────────────────────────────────────────────

function OurModelsCard({ ours }: { ours: EnginesResponse['ours'] }) {
  return (
    <div data-engine-card="ours" className={CARD}>
      <div className={HEADER}>
        <p className="text-sm font-medium">Our models</p>
        {ours.costUsd !== null && ours.costUsd > 0 && (
          <span data-engine-cost="" className="text-xs text-muted-foreground">
            {formatUsd(ours.costUsd)} in the last 30 days
          </span>
        )}
      </div>
      <div className={BODY}>
        <p className="text-[13px] text-muted-foreground">Every job runs here unless you choose another engine for it.</p>
        {ours.ownKeyWarning && (
          <div data-engine-own-key-warning="" role="status" className="mt-3 rounded-lg border border-amber-500/30 bg-amber-500/5 px-3 py-2">
            <p className="flex items-center gap-1.5 text-xs font-medium text-amber-700 dark:text-amber-400">
              <AlertTriangle className="h-3.5 w-3.5" /> Admin: calls billed to credits instead of our own key (7 days)
            </p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
              {ours.ownKeyWarning.map((w) => (
                <li key={w.vendor}>
                  {w.vendor}: {w.creditCalls} {w.creditCalls === 1 ? 'call' : 'calls'} on credits ({formatUsd(w.creditCostUsd)}), {w.ownKeyCalls} on our key
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}

// ── ChatGPT plan ────────────────────────────────────────────────────────────

function ChatGptCard({ data, onChanged }: { data: EnginesResponse; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const conn = data.chatgpt.connection
  const free = data.plan === 'chatgpt'
  // Nothing to show: not a free account, and not one that can connect.
  if (!free && !data.chatgpt.canManage) return null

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

  const connected = !!conn && conn.status !== 'revoked' && conn.planEnabled
  return (
    <div data-engine-card="chatgpt" className={CARD}>
      <div className={HEADER}>
        <p className="flex items-center gap-2 text-sm font-medium">
          Your ChatGPT plan
          {connected && <span className={BADGE}>Connected</span>}
          {conn?.status === 'exhausted' && <span className={BADGE}>Limit reached</span>}
        </p>
        {data.chatgpt.canManage &&
          (connected ? (
            <button type="button" data-engine-chatgpt="disconnect" disabled={busy} onClick={() => void disconnect()} className={HEADER_BUTTON}>
              {busy && <Loader2 className="h-3 w-3 animate-spin" />}
              Disconnect
            </button>
          ) : (
            <a data-engine-chatgpt="connect" href={CHATGPT_CONNECT_HREF} className={HEADER_BUTTON}>
              Connect
            </a>
          ))}
      </div>
      <div className={BODY}>
        <p className="text-[13px] text-muted-foreground">
          {free
            ? 'Your assistant runs on your ChatGPT plan.'
            : connected
              ? `${conn?.email ? `${conn.email}. ` : ''}Choose it for a job on the Jobs tab: drafts, memory, notes from recordings, briefings and helpers can run on it. Coding can’t.`
              : 'Connect your ChatGPT plan to run some jobs on it, at no cost here.'}
        </p>
        {error && (
          <p role="alert" className="mt-2 text-xs text-destructive">
            {error}
          </p>
        )}
      </div>
    </div>
  )
}

// ── A computer ──────────────────────────────────────────────────────────────

/** Online, or when it was last seen. */
export function seenLine(c: Pick<EngineComputer, 'online' | 'lastSeenAt'>, now = Date.now()): string {
  if (c.online) return 'Online'
  return c.lastSeenAt ? `Last seen ${timeAgo(c.lastSeenAt, now)}` : 'Not seen yet'
}

type Ask = { kind: 'asking' } | { kind: 'waiting'; id: string } | { kind: 'done'; status: string; message: string | null } | { kind: 'error'; message: string }

/** What a request to a computer asks for: a local model, or an agent's yes for background jobs. */
type AskBody = { server: string; model: string | null } | { backgroundAgent: { worker: string; allow: boolean } }

const ASK_WORDS: Record<string, string> = {
  confirmed: 'Done. Your computer said yes.',
  declined: 'Your computer said no, so nothing changed.',
  expired: 'Your computer didn’t answer in time. Is the Native Intelligence app open on it?',
  failed: 'Your computer couldn’t make that change.',
}

/** Ask the computer, then follow the request until it's answered (or two minutes pass). */
function useLocalModelAsk(deviceId: string, onDone: () => void) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const done = useRef(onDone)
  done.current = onDone

  useEffect(() => {
    if (ask?.kind !== 'waiting') return
    let live = true
    let tries = 0
    const tick = async () => {
      if (!live) return
      tries++
      try {
        const res = await fetch(`${LOCAL_MODELS_URL}/${ask.id}`, { cache: 'no-store' })
        const body = (await res.json().catch(() => null)) as { request?: { status: string; message: string | null } } | null
        const status = body?.request?.status
        if (status && status !== 'pending' && status !== 'delivered') {
          if (!live) return
          setAsk({ kind: 'done', status, message: body?.request?.message ?? null })
          if (status === 'confirmed') done.current()
          return
        }
      } catch {
        // Keep following: a blip isn't an answer.
      }
      if (live && tries < 60) setTimeout(() => void tick(), 2000)
      else if (live) setAsk({ kind: 'done', status: 'expired', message: null })
    }
    void tick()
    return () => {
      live = false
    }
  }, [ask])

  async function post(what: AskBody) {
    setAsk({ kind: 'asking' })
    try {
      const res = await fetch(LOCAL_MODELS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, ...what }),
      })
      const body = (await res.json().catch(() => null)) as { request?: { id: string }; error?: string } | null
      if (!res.ok || !body?.request) return setAsk({ kind: 'error', message: body?.error ?? 'Couldn’t ask your computer.' })
      setAsk({ kind: 'waiting', id: body.request.id })
    } catch {
      setAsk({ kind: 'error', message: 'Couldn’t ask your computer.' })
    }
  }
  const send = (server: string, model: string | null) => post({ server, model })
  return { ask, send, post }
}

function AskLine({ ask, name }: { ask: Ask | null; name: string }) {
  if (!ask) return null
  if (ask.kind === 'asking' || ask.kind === 'waiting') {
    return (
      <p role="status" data-engine-ask="waiting" className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Loader2 className="h-3 w-3 animate-spin" /> Asked {name}. Say yes there to make the change.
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

function ComputerCard({ computer, onChanged }: { computer: EngineComputer; onChanged: () => void }) {
  const { ask, send } = useLocalModelAsk(computer.deviceId, onChanged)
  const [adding, setAdding] = useState(false)
  const lm = computer.localModels
  const canChange = computer.canChangeLocalModel && computer.online
  const busy = ask?.kind === 'asking' || ask?.kind === 'waiting'
  const chosen = lm?.chosen ?? null
  const onOurs = !chosen || chosen.server === null
  const servers = lm?.servers ?? []
  const allowedAgents = computer.codingAgents

  return (
    <div data-engine-card="computer" data-engine-computer={computer.deviceId} className={CARD}>
      <div className={HEADER}>
        <p className="flex min-w-0 items-center gap-2 text-sm font-medium">
          <Monitor className="h-4 w-4 shrink-0 text-muted-foreground" />
          <span className="truncate">{computer.name}</span>
          {computer.platform === 'windows' && <span className={BADGE}>Windows</span>}
          <span data-engine-seen="" className="flex items-center gap-1.5 text-xs font-normal text-muted-foreground">
            <span className={cn('size-1.5 rounded-full', computer.online ? 'bg-emerald-500' : 'bg-muted-foreground/40')} aria-hidden />
            {seenLine(computer)}
          </span>
        </p>
        {canChange && !onOurs && (
          <button type="button" data-engine-use-ours="" disabled={busy} onClick={() => void send('relay', null)} className={HEADER_BUTTON}>
            Use our models
          </button>
        )}
      </div>

      <div className={cn(BODY, 'space-y-4')}>
        {allowedAgents.length > 0 && (
          <div>
            <p className="text-xs font-medium text-muted-foreground">Coding agents</p>
            <ul className="mt-1.5 flex flex-wrap gap-1.5">
              {allowedAgents.map((a) => (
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

        {lm && (
          <div>
            <p className="text-xs font-medium text-muted-foreground">Local models</p>
            <p data-engine-local-in-use="" className="mt-1 text-[13px]">
              {onOurs ? 'Its agents think with our models.' : `In use: ${chosen?.model} on ${serverName(servers, chosen?.server ?? null)}`}
            </p>
            {!onOurs && chosen?.model && !chosenServerOnThisComputer(lm) && (
              <p data-engine-network-model="" className="mt-1 text-xs text-muted-foreground">
                {NETWORK_SERVER_NOT_FOR_JOBS}
              </p>
            )}
            {servers.length > 0 && (
              <ul className="mt-2 divide-y divide-dashed divide-border rounded-lg border border-border">
                {servers.map((s) => (
                  <ServerRow key={s.id} server={s} chosen={chosen} canChange={canChange && !busy} onUse={(model) => void send(s.id, model)} />
                ))}
              </ul>
            )}
            {canChange &&
              (adding ? (
                <AddServerForm
                  disabled={busy}
                  onCancel={() => setAdding(false)}
                  onSubmit={(url, model) => {
                    setAdding(false)
                    void send(url, model)
                  }}
                />
              ) : (
                <button
                  type="button"
                  data-engine-add-server=""
                  onClick={() => setAdding(true)}
                  disabled={busy}
                  className="mt-2 inline-flex items-center gap-1 text-xs text-foreground/80 hover:text-foreground disabled:opacity-60"
                >
                  <Plus className="h-3.5 w-3.5" /> Add a server by address
                </button>
              ))}
            {!computer.canChangeLocalModel && (
              <p className="mt-2 text-xs text-muted-foreground">Update the Native Intelligence app on this computer to change its model from here.</p>
            )}
          </div>
        )}

        <AskLine ask={ask} name={computer.name} />

        <BackgroundJobs computer={computer} onChanged={onChanged} />

        {computer.localJobs.length > 0 && (
          <p data-engine-local-jobs="" className="text-xs text-muted-foreground">
            Thinking on its model: {computer.localJobs.join(', ')}.
          </p>
        )}

        {computer.notes.length > 0 && (
          <ul data-engine-notes="" className="space-y-0.5 text-xs text-muted-foreground">
            {computer.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

// ── Background jobs on a computer's own agent (phase 5) ────────────────────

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

/** The computer's coding agents and whether each may run background jobs; nothing when there's nothing to say. */
function BackgroundJobs({ computer, onChanged }: { computer: EngineComputer; onChanged: () => void }) {
  const agents = computer.backgroundAgents ?? []
  if (agents.length === 0) return null
  return (
    <div data-engine-background="">
      <p className="text-xs font-medium text-muted-foreground">Background jobs</p>
      <ul className="mt-1.5 space-y-2">
        {agents.map((a) => (
          <BackgroundAgentRow key={a.id} computer={computer} agent={a} onChanged={onChanged} />
        ))}
      </ul>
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

function serverName(servers: LocalModelServerView[], id: string | null): string {
  const s = servers.find((x) => x.id === id)
  if (!s) return 'its server'
  return s.addedByYou ? `${s.name} at ${s.url}` : s.name
}

function ServerRow({
  server,
  chosen,
  canChange,
  onUse,
}: {
  server: LocalModelServerView
  chosen: { server: string | null; model: string | null } | null
  canChange: boolean
  onUse: (model: string) => void
}) {
  return (
    <li data-engine-server={server.id} className="px-3 py-2">
      <p className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="font-medium">{server.name}</span>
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
        <span className="text-xs text-muted-foreground">{server.refused ?? (server.running ? 'Running' : 'Not running')}</span>
      </p>
      {server.models.length > 0 && (
        <ul className="mt-1.5 flex flex-wrap gap-1.5">
          {server.models.map((m) => {
            const inUse = chosen?.server === server.id && chosen.model === m
            return (
              <li key={m}>
                <button
                  type="button"
                  data-engine-model={m}
                  data-in-use={inUse ? 'yes' : 'no'}
                  disabled={!canChange || inUse}
                  onClick={() => onUse(m)}
                  className={cn(
                    'rounded-md border px-2 py-0.5 font-mono text-[11px]',
                    inUse ? 'border-foreground/40 bg-accent text-foreground' : 'border-border text-muted-foreground',
                    canChange && !inUse && 'hover:text-foreground',
                  )}
                >
                  {m}
                  {inUse && <span className="ml-1 font-sans">· in use</span>}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </li>
  )
}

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
    <form data-engine-add-form="" onSubmit={submit} className="mt-2 space-y-2 rounded-lg border border-border p-3">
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

