'use client'

/**
 * "Configured providers", at the top of Settings › Model providers (the
 * owner's ask, 2026-12-08, after GitHub Copilot's model providers page):
 * where the person's jobs can run, one bordered row each, and an Add
 * provider menu for what isn't there yet. Built from GET
 * /api/account/ai-jobs/engines (src/lib/ai/jobs/engines.ts), which the page
 * reads beside the jobs (./models-view.tsx) and never waits on: while it
 * loads, one placeholder row; when it fails, one quiet line and nothing else.
 *
 * The rows (icon, name, one muted line, a badge, and "Manage" where there is
 * more: it opens the detail in place, ./provider-details.tsx):
 *  - Our models, always: the cost over 30 days when there is some. An admin
 *    opens the own-key warning here.
 *  - Your ChatGPT plan, when a paid account connected it (Manage: what runs
 *    there, Disconnect) or a free account runs on it (one line).
 *  - Per computer, each model server that jobs may use, that the agent on
 *    that computer uses, or that the person added ("Ollama on Studio
 *    computer": its models and whether the computer is online), and each
 *    coding agent whose background jobs are on ("Claude Code on …", "Codex on …",
 *    "GitHub Copilot on …").
 *
 * Add provider (a popover menu, searchable past six entries) lists what
 * isn't configured, each with what picking it does:
 *  - Your ChatGPT plan → the connect consent (CHATGPT_CONNECT_HREF), for a
 *    paid account that hasn't connected it;
 *  - per computer, each model server found there that jobs may not use yet
 *    → asks the computer (`serverForJobs`), and a coding agent whose
 *    background jobs are off → asks the computer (`backgroundAgent`); the row
 *    list then shows "Confirm on <computer>…" and the answer, and a yes reads
 *    the providers and the jobs again. An agent that can't (Codex on an app
 *    older than 0.2.123, GitHub Copilot older than 0.2.127), or a
 *    computer that is offline, is listed but can't be picked, with why;
 *    so is a coding agent the computer doesn't offer (not installed or
 *    allowed there, or an older app on a local model), with how to set it up;
 *  - per computer that can be asked, "A model server on <computer>" opens
 *    the add-by-address form in the list;
 *  - a computer with nothing of the above and no row still says why (its
 *    Windows notes, offline, or no server found), so every computer is
 *    reachable;
 *  - no computer at all: "A computer of yours", the desktop app's download.
 * With nothing left to add, the menu says so in one line.
 */
import { usePlans } from '@/hooks/use-plans'
import { fromPrice } from '@/lib/billing/plans'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, Cpu, Download, MessageCircle, Monitor, Network, Plus, Sparkles, Terminal, type LucideIcon } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Skeleton } from '@/components/ui/skeleton'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import type { EngineComputer, EnginesResponse } from '@/lib/ai/jobs/engines'
import type { LocalModelServerView } from '@/lib/local-agent/local-models-view'
import { backgroundWorkerVersionRefusal, codingAgentMissingWords } from '@/lib/environments/types'
import { formatUsd } from './format'
import {
  AddServerForm,
  AgentsDetail,
  AskLine,
  BADGE,
  canAskComputer,
  CHATGPT_CONNECT_HREF,
  ChatGptDetail,
  chatgptConnected,
  HEADER_BUTTON,
  OwnKeyWarning,
  seenLine,
  ServerDetail,
  serverModels,
  serverOfferedToJobs,
  useLocalModelAsk,
} from './provider-details'
import { useComputerAsk, type AskBody } from './use-computer-ask'

export type EnginesLoad = { kind: 'loading' } | { kind: 'failed' } | { kind: 'ready'; data: EnginesResponse }

/** The desktop app's download (src/app/api/download/route.ts). */
export const DESKTOP_DOWNLOAD_HREF = '/api/download'
/** Past this many entries the Add provider menu has a search box. */
export const ADD_SEARCH_AFTER = 6
export const NOTHING_TO_ADD = 'Everything you can add is already here.'

// ── What is configured ─────────────────────────────────────────────────────

/** A computer's servers that count as configured: jobs may use them, its agent uses one, or the person added it. */
export function configuredServers(computer: EngineComputer): LocalModelServerView[] {
  const lm = computer.localModels
  if (!lm) return []
  return lm.servers.filter((s) => s.allowed || lm.chosen?.server === s.id || s.addedByYou)
}

/**
 * What a computer's agent is set to when no server row here can say it: the
 * model's app is gone from it, or the choice can't be read. Its agent can't
 * start until that changes, so it gets a row with "Use our models". Null: a
 * listed server shows it, it uses our models, or the computer says nothing.
 */
export function strandedModel(computer: EngineComputer): string | null {
  const lm = computer.localModels
  if (!lm?.canRunLocal) return null
  if (!lm.chosen) return 'The model its agent uses can’t be read any more'
  const { server, model } = lm.chosen
  if (!server || !model || lm.servers.some((s) => s.id === server)) return null
  const app = server === 'ollama' ? 'Ollama' : server === 'lmstudio' ? 'LM Studio' : null
  return `Its agent uses ${model}, and ${app ? `${app} isn’t on` : `the server at ${server} isn’t set up on`} this Mac any more`
}

function modelsWords(n: number): string {
  return `${n} ${n === 1 ? 'model' : 'models'}`
}

/** How a coding agent this computer doesn't offer gets there (an app too old for it first). */
function agentSetupWords(computer: EngineComputer, id: string, label: string): string {
  return backgroundWorkerVersionRefusal(id, computer.name, computer.appVersion) ?? codingAgentMissingWords(computer.name, label, computer.appVersion, id)
}

// ── What can be added ──────────────────────────────────────────────────────

export type AddAction =
  | { kind: 'link'; href: string }
  | { kind: 'ask'; deviceId: string; computer: string; body: AskBody }
  | { kind: 'add_server'; deviceId: string }

export interface AddEntry {
  id: string
  icon: LucideIcon
  name: string
  description: string
  /** Shown, not pickable (`description` says why). */
  disabled?: boolean
  action: AddAction | null
}

/** Everything the Add provider menu lists, in order: the plan, then each computer's. Pure. */
export function addEntries(data: EnginesResponse): AddEntry[] {
  const entries: AddEntry[] = []
  if (data.chatgpt.canManage && data.plan !== 'chatgpt' && !chatgptConnected(data)) {
    entries.push({
      id: 'chatgpt',
      icon: MessageCircle,
      name: 'Your ChatGPT plan',
      description: 'Run some jobs on your plan, at no cost here.',
      action: { kind: 'link', href: CHATGPT_CONNECT_HREF },
    })
  }
  if (data.computers.length === 0) {
    entries.push({
      id: 'computer',
      icon: Download,
      name: 'A computer of yours',
      description: 'The desktop app adds your computer’s local models and its Claude Code, Codex or GitHub Copilot. Get the app.',
      action: { kind: 'link', href: DESKTOP_DOWNLOAD_HREF },
    })
    return entries
  }
  for (const c of data.computers) {
    const own: AddEntry[] = []
    const canAsk = canAskComputer(c)
    const offline = `${c.name} is offline. Open the Native Intelligence app on it to add this.`
    for (const s of c.localModels?.servers ?? []) {
      if (s.allowed || !serverOfferedToJobs(c, s)) continue
      own.push({
        id: `server:${c.deviceId}:${s.id}`,
        icon: Cpu,
        name: `${s.name} on ${c.name}`,
        description: canAsk ? `Let jobs use its ${modelsWords(serverModels(s).length)}. ${c.name} asks you to confirm.` : offline,
        disabled: !canAsk,
        action: { kind: 'ask', deviceId: c.deviceId, computer: c.name, body: { serverForJobs: { server: s.id, jobs: true } } },
      })
    }
    for (const a of c.backgroundAgents ?? []) {
      if (a.state === 'on') continue
      const askable = a.state === 'off' && a.canAsk
      own.push({
        id: `agent:${c.deviceId}:${a.id}`,
        icon: Terminal,
        name: `${a.label} on ${c.name}`,
        description: askable
          ? c.online
            ? `Run background jobs with your ${a.label}. ${c.name} asks you to confirm, then checks it is signed in and sends a test message.`
            : offline
          : (a.reason ?? `${a.label} can’t run background jobs on this computer.`),
        disabled: !askable || !c.online,
        action: askable ? { kind: 'ask', deviceId: c.deviceId, computer: c.name, body: { backgroundAgent: { worker: a.id, allow: true } } } : null,
      })
    }
    if (canAsk) {
      own.push({
        id: `address:${c.deviceId}`,
        icon: Network,
        name: `A model server on ${c.name}`,
        description: 'An Ollama or LM Studio server on it or your network, by its address.',
        action: { kind: 'add_server', deviceId: c.deviceId },
      })
    }
    // A computer with nothing to add and no row of its own still says why, so every computer is reachable.
    const hasRow = configuredServers(c).length > 0 || (c.backgroundAgents ?? []).some((a) => a.state === 'on')
    if (own.length === 0 && !hasRow) {
      own.push({
        id: `computer:${c.deviceId}`,
        icon: Monitor,
        name: `Local models on ${c.name}`,
        description:
          c.notes.length > 0
            ? c.notes.join(' ')
            : !c.online
              ? `${seenLine(c)}. Open the Native Intelligence app on it to add its models.`
              : !c.canChangeLocalModel
                ? 'Update the Native Intelligence app on it to add its models from here.'
                : 'No model server found on it. Install Ollama or LM Studio there.',
        disabled: true,
        action: null,
      })
    }
    // A coding agent the computer doesn't offer is still listed, with how it gets there:
    // hiding it left no way to learn that a coding agent can be set up at all.
    for (const a of c.codingAgents) {
      if (a.allowed) continue
      own.push({
        id: `agent:${c.deviceId}:${a.id}`,
        icon: Terminal,
        name: `${a.label} on ${c.name}`,
        description: agentSetupWords(c, a.id, a.label),
        disabled: true,
        action: null,
      })
    }
    entries.push(...own)
  }
  return entries
}

// ── The section ────────────────────────────────────────────────────────────

/** An ask started from Add provider: what it adds, and on which computer. */
type Pending = { label: string; computer: string; icon: LucideIcon; waiting: string }

export function ProvidersSection({ load, onChanged }: { load: EnginesLoad; onChanged: () => void }) {
  const [pending, setPending] = useState<Pending | null>(null)
  const [adding, setAdding] = useState<string | null>(null)
  const { ask, post, clear } = useComputerAsk((status) => {
    if (status === 'confirmed') onChanged()
  })
  const busy = ask?.kind === 'asking' || ask?.kind === 'waiting'

  // A yes read the providers again: the new row is there, so the pending one goes (only a new read clears it).
  const latest = useRef({ ask, clear })
  latest.current = { ask, clear }
  useEffect(() => {
    const { ask: now, clear: forget } = latest.current
    if (now?.kind === 'done' && now.status === 'confirmed') {
      forget()
      setPending(null)
    }
  }, [load])

  const data = load.kind === 'ready' ? load.data : null
  const entries = useMemo(() => (data ? addEntries(data) : []), [data])

  function pick(entry: AddEntry) {
    const action = entry.action
    if (!action || entry.disabled) return
    if (action.kind === 'link') {
      window.location.assign(action.href)
      return
    }
    if (action.kind === 'add_server') {
      setAdding(action.deviceId)
      return
    }
    setAdding(null)
    setPending({
      label: entry.name,
      computer: action.computer,
      icon: entry.icon,
      // An agent's add checks it first and tests it after the yes: say so while it runs.
      waiting: 'backgroundAgent' in action.body ? `Confirm on ${action.computer}. It then checks the sign-in and sends a test message…` : `Confirm on ${action.computer}…`,
    })
    void post(action.deviceId, action.body)
  }

  const addingComputer = data && adding ? data.computers.find((c) => c.deviceId === adding) : undefined

  return (
    <section data-providers="" aria-labelledby="providers-heading">
      <div className="flex items-start justify-between gap-4">
        <div className="min-w-0">
          <h2 id="providers-heading" className="text-sm font-medium">
            Configured providers
          </h2>
          <p className="mt-0.5 text-[13px] text-muted-foreground">Where a job can run. Your computers’ models and plans stay yours.</p>
        </div>
        {load.kind !== 'failed' && <AddProviderMenu entries={entries} disabled={!data || busy} onPick={pick} />}
      </div>

      <div className="mt-3">
        {load.kind === 'loading' ? (
          <Skeleton aria-label="Loading" className="h-14 w-full rounded-xl" />
        ) : load.kind === 'failed' ? (
          <p data-providers-note="failed" className="text-xs text-muted-foreground">
            Your providers can’t be shown right now.
          </p>
        ) : (
          <ul data-providers-list="" className="divide-y divide-border rounded-xl border border-border bg-card">
            <ProviderRows data={load.data} onChanged={onChanged} />
            {addingComputer && (
              <li data-provider-adding={addingComputer.deviceId} className="px-4 py-3">
                <p className="mb-2 text-sm font-medium">A model server on {addingComputer.name}</p>
                <AddServerForm
                  disabled={busy}
                  onCancel={() => setAdding(null)}
                  onSubmit={(url, model) => {
                    setAdding(null)
                    setPending({ label: `A model server on ${addingComputer.name}`, computer: addingComputer.name, icon: Network, waiting: `Confirm on ${addingComputer.name}…` })
                    void post(addingComputer.deviceId, { server: url, model })
                  }}
                />
              </li>
            )}
            {pending && ask && (
              <li data-provider-pending="" className="flex items-center gap-3 px-4 py-3">
                <ProviderIcon icon={pending.icon} />
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-medium">{pending.label}</p>
                  <AskLine ask={ask} name={pending.computer} waiting={pending.waiting} />
                </div>
                {!busy && (
                  <button
                    type="button"
                    onClick={() => {
                      clear()
                      setPending(null)
                    }}
                    className="h-6 shrink-0 rounded-md px-2 text-xs text-muted-foreground hover:text-foreground"
                  >
                    Dismiss
                  </button>
                )}
              </li>
            )}
          </ul>
        )}
      </div>
    </section>
  )
}

function ProviderRows({ data, onChanged }: { data: EnginesResponse; onChanged: () => void }) {
  const ours = data.ours
  const connected = chatgptConnected(data)
  const free = data.plan === 'chatgpt'
  const conn = data.chatgpt.connection
  const from = fromPrice(usePlans())
  return (
    <>
      <ProviderRow
        marker={{ 'data-provider': 'ours' }}
        icon={Sparkles}
        name="Our models"
        line={
          ours.costUsd !== null && ours.costUsd > 0 ? (
            <span data-engine-cost="">{formatUsd(ours.costUsd)} in the last 30 days</span>
          ) : data.plan === 'free_account' ? (
            `${from ? `With a paid plan, ${from}` : 'With a paid plan'}. Your jobs run in your own Claude Code.`
          ) : (
            'Every job runs here unless you choose another place for it.'
          )
        }
        badge={<span className={BADGE}>Default</span>}
        detail={ours.ownKeyWarning ? <OwnKeyWarning warning={ours.ownKeyWarning} /> : null}
      />
      {(free || (data.chatgpt.canManage && connected)) && (
        <ProviderRow
          marker={{ 'data-provider': 'chatgpt' }}
          icon={MessageCircle}
          name="Your ChatGPT plan"
          line={free ? 'Your assistant runs on your ChatGPT plan.' : (conn?.email ?? 'Connected')}
          badge={
            connected ? (
              <span className={BADGE}>{conn?.status === 'exhausted' ? 'Limit reached' : 'Connected'}</span>
            ) : null
          }
          detail={!free && data.chatgpt.canManage ? <ChatGptDetail onChanged={onChanged} /> : null}
        />
      )}
      {data.computers.map((c) => (
        <ComputerRows key={c.deviceId} computer={c} onChanged={onChanged} />
      ))}
    </>
  )
}

function ComputerRows({ computer, onChanged }: { computer: EngineComputer; onChanged: () => void }) {
  const seen = seenLine(computer)
  const agents = (computer.backgroundAgents ?? []).filter((a) => a.state === 'on')
  const stranded = strandedModel(computer)
  return (
    <>
      {stranded && <StrandedModelRow computer={computer} line={stranded} onChanged={onChanged} />}
      {configuredServers(computer).map((s) => {
        const n = serverModels(s).length
        const what = s.refused ?? (n > 0 ? modelsWords(n) : s.running ? 'No models' : 'Not running')
        return (
          <ProviderRow
            key={s.id}
            marker={{ 'data-provider': 'server', 'data-provider-device': computer.deviceId, 'data-provider-server': s.id }}
            icon={Cpu}
            name={`${s.name} on ${computer.name}`}
            line={`${what} · ${seen}`}
            online={computer.online}
            badge={<span className={BADGE}>{s.allowed ? 'For jobs' : 'Agent only'}</span>}
            detail={<ServerDetail computer={computer} server={s} onChanged={onChanged} />}
          />
        )
      })}
      {agents.map((a) => (
        <ProviderRow
          key={a.id}
          marker={{ 'data-provider': 'agent', 'data-provider-device': computer.deviceId, 'data-provider-agent': a.id }}
          icon={Terminal}
          name={`${a.label} on ${computer.name}`}
          line={`${a.jobs.length > 0 ? `Used by ${a.jobs.join(', ')}` : 'Background jobs on'} · ${seen}`}
          online={computer.online}
          badge={<span className={BADGE}>For jobs</span>}
          detail={<AgentsDetail computer={computer} onChanged={onChanged} />}
        />
      ))}
    </>
  )
}

/** A computer whose agent's model is gone or unreadable ({@link strandedModel}), and the way back: our models, asked of it as any change. */
function StrandedModelRow({ computer, line, onChanged }: { computer: EngineComputer; line: string; onChanged: () => void }) {
  const { ask, send } = useLocalModelAsk(computer.deviceId, onChanged)
  const busy = ask?.kind === 'asking' || ask?.kind === 'waiting'
  return (
    <li data-provider="stranded" data-provider-device={computer.deviceId} className="flex items-center gap-3 px-4 py-3">
      <ProviderIcon icon={Monitor} />
      <div className="min-w-0 flex-1">
        <p data-provider-name="" className="truncate text-sm font-medium">
          {computer.name}
        </p>
        <p data-provider-line="" className="text-xs text-muted-foreground">
          {line}
        </p>
        <AskLine ask={ask} name={computer.name} />
      </div>
      <button type="button" data-engine-use-ours="" disabled={busy || !canAskComputer(computer)} onClick={() => void send('relay', null)} className={HEADER_BUTTON}>
        Use our models
      </button>
    </li>
  )
}

function ProviderIcon({ icon: Icon }: { icon: LucideIcon }) {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-border bg-background" aria-hidden>
      <Icon className="size-4" />
    </span>
  )
}

/** One configured provider: icon, name, one line, a badge, and its detail behind Manage (kept mounted, so an ask goes on while it is closed). */
function ProviderRow({
  marker,
  icon,
  name,
  line,
  badge,
  online,
  detail,
}: {
  marker: Record<string, string>
  icon: LucideIcon
  name: string
  line: ReactNode
  badge?: ReactNode
  /** A computer's row: a dot for online or not. */
  online?: boolean
  detail?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const id = `provider-${Object.values(marker).join('-').replace(/[^a-zA-Z0-9-]/g, '-')}`
  return (
    <li {...marker}>
      <div className="flex items-center gap-3 px-4 py-3">
        <ProviderIcon icon={icon} />
        <div className="min-w-0 flex-1">
          <p data-provider-name="" className="truncate text-sm font-medium">
            {name}
          </p>
          <p data-provider-line="" className="flex min-w-0 items-center gap-1.5 truncate text-xs text-muted-foreground">
            {online !== undefined && <span className={cn('size-1.5 shrink-0 rounded-full', online ? 'bg-emerald-500' : 'bg-muted-foreground/40')} aria-hidden />}
            <span className="truncate">{line}</span>
          </p>
        </div>
        {badge}
        {detail && (
          <button
            type="button"
            data-provider-manage=""
            aria-expanded={open}
            aria-controls={id}
            aria-label={`Manage ${name}`}
            onClick={() => setOpen((o) => !o)}
            className={HEADER_BUTTON}
          >
            Manage
            <ChevronDown className={cn('size-3 transition-transform', open && 'rotate-180')} aria-hidden />
          </button>
        )}
      </div>
      {detail && (
        <div id={id} data-provider-detail="" hidden={!open} className="border-t border-dashed border-border px-4 py-3 sm:pl-15">
          {detail}
        </div>
      )}
    </li>
  )
}

// ── Add provider ───────────────────────────────────────────────────────────

/** The menu's search: the words typed, as they are, in an entry's name or description (no fuzzy matching: the descriptions are sentences). */
function matchesSearch(_value: string, search: string, keywords?: string[]): number {
  return (keywords ?? []).join(' ').toLowerCase().includes(search.trim().toLowerCase()) ? 1 : 0
}

function AddProviderMenu({ entries, disabled, onPick }: { entries: AddEntry[]; disabled: boolean; onPick: (entry: AddEntry) => void }) {
  const [open, setOpen] = useState(false)
  const searchable = entries.length > ADD_SEARCH_AFTER
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" data-provider-add="" disabled={disabled} className={HEADER_BUTTON}>
          <Plus className="size-3.5" aria-hidden />
          Add provider
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 p-0" data-provider-add-menu="">
        {entries.length === 0 ? (
          <p data-provider-add-empty="" className="px-4 py-3 text-xs text-muted-foreground">
            {NOTHING_TO_ADD}
          </p>
        ) : (
          <Command label="Add provider" filter={matchesSearch}>
            {searchable && <CommandInput placeholder="Search providers" />}
            <CommandList className="max-h-[360px]">
              <CommandEmpty>Nothing matches.</CommandEmpty>
              <CommandGroup>
                {entries.map((entry) => (
                  <CommandItem
                    key={entry.id}
                    value={entry.id}
                    keywords={[entry.name, entry.description]}
                    disabled={entry.disabled}
                    data-provider-add-entry={entry.id}
                    data-provider-add-href={entry.action?.kind === 'link' ? entry.action.href : undefined}
                    onSelect={() => {
                      setOpen(false)
                      onPick(entry)
                    }}
                    className="items-start gap-3 py-2"
                  >
                    <ProviderIcon icon={entry.icon} />
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-medium">{entry.name}</span>
                      <span className="block text-xs text-muted-foreground">{entry.description}</span>
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            </CommandList>
          </Command>
        )}
      </PopoverContent>
    </Popover>
  )
}
