'use client'

/**
 * A client search in the chat: the list it fills, how far it is, and Stop.
 *
 * A press (find, score, people) is followed live, so the card is right however
 * long ago the agent's turn ended. A run by itself says what its tool result
 * said. Tool results are replayed from history written by older builds, so
 * everything is read with care; what can't be read falls back to the plain
 * tool chip.
 */
import { useEffect, useState } from 'react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import type { EntityLink } from '@/components/prompt-kit/tool'
import { pressLine, runLine, summarizePress } from '@/lib/prospecting/press-view'
import type { ProspectingRunRow } from '@/lib/prospecting/types'
import { nounOf } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { cancelRun, errorMessage, fetchPress, stopPress, type PressPayload } from '../prospecting/api'
import { LINE } from '../prospecting/look'
import { StopButton } from '../prospecting/press-banner'
import { PRESS_POLL_INTERVAL_MS } from '../prospecting/use-press-poll'

export const SCOUT_RUN_CARD_TOOLS = new Set([
  'run_prospect_discovery',
  'research_prospect_companies',
  'find_prospect_people',
  'find_prospects',
  'wait_for_prospecting_run',
  'cancel_prospecting_run',
])

type Obj = Record<string, unknown>
const asRecord = (v: unknown): Obj | null => (v && typeof v === 'object' && !Array.isArray(v) ? (v as Obj) : null)
const asString = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v : null)
const asNumber = (v: unknown): number => (Number.isFinite(Number(v)) ? Number(v) : 0)

interface RunView {
  id: string
  live: boolean
  row: Parameters<typeof runLine>[0]['run']
}

function readRun(raw: unknown): RunView | null {
  const o = asRecord(raw)
  if (!o) return null
  const id = asString(o.run_id) ?? asString(asRecord(o.run)?.id) ?? asString(o.id)
  if (!id) return null
  const status = (asString(o.status) ?? 'running') as ProspectingRunRow['status']
  const kind = o.kind === 'account_card' || o.kind === 'people' ? o.kind : 'discover'
  return {
    id,
    live: typeof o.is_live === 'boolean' ? o.is_live : ['queued', 'running', 'canceling'].includes(status),
    row: {
      kind,
      status,
      progress: (asRecord(o.progress) ?? {}) as unknown as ProspectingRunRow['progress'],
      counts: (asRecord(o.counts) ?? {}) as unknown as ProspectingRunRow['counts'],
      spent_dollars: asNumber(o.spent_dollars),
      exa_calls: asNumber(o.exa_calls),
      budget_dollars: asNumber(o.budget_dollars),
      error: asString(o.error),
    },
  }
}

/** `find_prospects` answers with two runs: scoring, then people. */
function readRuns(o: Obj): RunView[] {
  const legs = [asRecord(o.cards)?.run, asRecord(o.people)?.run].map(readRun).filter((r): r is RunView => r !== null)
  if (legs.length > 0) return legs
  const one = readRun(o)
  return one ? [one] : []
}

function listOf(o: Obj): EntityLink | null {
  const places = [o, asRecord(o.run), asRecord(asRecord(o.cards)?.run), asRecord(asRecord(o.people)?.run)]
  const id = places.map((p) => asString(p?.list_id)).find(Boolean)
  if (!id) return null
  return { id, label: places.map((p) => asString(p?.list_name)).find(Boolean) ?? 'Prospect list', type: 'prospect_list' }
}

/** Whether there is enough here for a card; otherwise the plain tool chip shows it. */
export function canRenderProspectingRunCard(output: unknown): boolean {
  const o = asRecord(output)
  return o !== null && (asString(o.press_id) !== null || readRuns(o).length > 0)
}

function SearchCard({
  list,
  title,
  line,
  live,
  trouble = false,
  stopping,
  onStop,
  onEntityClick,
}: {
  list: EntityLink | null
  title: string
  line: string
  live: boolean
  trouble?: boolean
  stopping: boolean
  onStop: () => Promise<unknown>
  onEntityClick?: (link: EntityLink) => void
}) {
  const [asked, setAsked] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const stop = async () => {
    setAsked(true)
    setError(null)
    try {
      await onStop()
    } catch (err) {
      setAsked(false)
      setError(errorMessage(err, 'That didn’t stop. Try again.'))
    }
  }
  return (
    <div data-search-card={live ? 'live' : 'ended'} className={cn('flex items-center gap-3 rounded-[18px] border bg-background px-3.5 py-2.5', LINE)}>
      <AgentOrb state={live ? 'working' : trouble ? 'failed' : 'done'} size={28} />
      <div className="min-w-0 flex-1">
        {list && onEntityClick ? (
          <button type="button" onClick={() => onEntityClick(list)} className="block max-w-full truncate rounded text-left text-sm font-semibold leading-5 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring">
            {title}
          </button>
        ) : (
          <p className="truncate text-sm font-semibold leading-5">{title}</p>
        )}
        <p role="status" className="text-[13px] leading-[19px] tabular-nums text-muted-foreground">
          {line}
        </p>
        {error && (
          <p role="alert" className="text-[13px] text-destructive">
            {error}
          </p>
        )}
      </div>
      {live && <StopButton stopping={stopping || asked} onStop={() => void stop()} />}
    </div>
  )
}

function PressCard({ pressId, list, onEntityClick }: { pressId: string; list: EntityLink | null; onEntityClick?: (link: EntityLink) => void }) {
  const [payload, setPayload] = useState<PressPayload | null>(null)
  const [missing, setMissing] = useState(false)
  useEffect(() => {
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    let failures = 0
    const read = async () => {
      let again = true
      try {
        const next = await fetchPress({ id: pressId })
        if (cancelled) return
        failures = 0
        setPayload(next)
        setMissing(next.press === null)
        again = next.press?.status === 'live'
      } catch {
        // A search that is gone isn't asked for all day.
        failures += 1
        again = failures < 5
        if (!again && !cancelled) setMissing(true)
      }
      if (!cancelled && again) timer = setTimeout(read, PRESS_POLL_INTERVAL_MS)
    }
    void read()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [pressId])

  const press = payload?.press ?? null
  const noun = nounOf(list?.label)
  const counts = summarizePress(payload?.runs ?? [])
  const said = press ? pressLine({ press, runs: payload!.runs, noun, list: { companies: counts.found, scored: counts.scored, people: counts.people } }) : null
  const live = !missing && (press ? press.status === 'live' : true)
  const lost = missing && press?.status === 'live'
  const line = lost ? 'I lost touch with this search. Its list shows how far it is.' : !said ? (missing ? 'This search isn’t here any more' : 'Looking') : live && said.step === 0 && counts.found > 0 ? `${counts.found} found so far` : said.title
  return (
    <SearchCard
      list={press && press.list_id === null ? null : list}
      title={list?.label ?? 'Client search'}
      line={line}
      live={live}
      trouble={said?.trouble || missing}
      stopping={press?.stop_requested_at != null}
      onStop={() => stopPress(pressId)}
      onEntityClick={onEntityClick}
    />
  )
}

function RunCard({ run, list, onEntityClick }: { run: RunView; list: EntityLink | null; onEntityClick?: (link: EntityLink) => void }) {
  const said = runLine({ run: run.row, live: run.live, noun: nounOf(list?.label) })
  return <SearchCard list={list} title={list?.label ?? 'Client search'} line={said.title} live={run.live} trouble={said.trouble} stopping={run.row.status === 'canceling'} onStop={() => cancelRun(run.id)} onEntityClick={onEntityClick} />
}

export function ProspectingRunCard({ output, onEntityClick }: { output: unknown; onEntityClick?: (link: EntityLink) => void }) {
  const o = asRecord(output)
  if (!o) return null
  const list = listOf(o)
  const pressId = asString(o.press_id)
  if (pressId) return <PressCard pressId={pressId} list={list} onEntityClick={onEntityClick} />
  const runs = readRuns(o)
  if (runs.length === 0) return null
  return (
    <div className="flex flex-col gap-2">
      {runs.map((run) => (
        <RunCard key={run.id} run={run} list={list} onEntityClick={onEntityClick} />
      ))}
    </div>
  )
}
