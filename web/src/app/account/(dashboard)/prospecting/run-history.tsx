'use client'

/** Past searches of a list, and which wording found the ones worth keeping. */
import { useEffect, useState } from 'react'
import { ChevronLeft, Loader2 } from 'lucide-react'
import { summarizePress } from '@/lib/prospecting/press-view'
import { dollars, peopleOf } from '@/lib/prospecting/words'
import { LINE } from './look'
import { errorMessage, fetchAngles, fetchRuns, type AngleStatsPayload, type RunPayload } from './api'

const HISTORY_LIMIT = 40

/** One search: a press with its steps, or a run that was started by itself. */
export interface PastSearch {
  id: string
  pressId: string | null
  /** Newest first. */
  runs: RunPayload[]
}

export function groupSearches(runs: readonly RunPayload[]): PastSearch[] {
  const out: PastSearch[] = []
  const byPress = new Map<string, PastSearch>()
  for (const run of runs) {
    const pressId = run.press_id ?? null
    const known = pressId ? byPress.get(pressId) : undefined
    if (known) {
      known.runs.push(run)
      continue
    }
    const search = { id: pressId ?? run.id, pressId, runs: [run] }
    if (pressId) byPress.set(pressId, search)
    out.push(search)
  }
  return out
}

const ENDED: Partial<Record<RunPayload['status'], string>> = {
  failed: 'broke off',
  canceled: 'stopped',
  budget_exhausted: 'stopped at its limit',
}

/** "24 new, 12 people", "Nothing new", "2 scored". */
export function searchResult({ runs }: PastSearch): string {
  if (runs.some((r) => r.is_live)) return 'Searching now'
  const s = summarizePress(runs)
  const looked = runs.some((r) => r.kind === 'discover')
  const parts = [looked ? (s.found > 0 ? `${s.found} new` : 'Nothing new') : '', s.people > 0 ? peopleOf(s.people) : '', !looked && s.scored > 0 ? `${s.scored} scored` : '', ENDED[runs[0].status] ?? '']
  return parts.filter(Boolean).join(', ') || 'Nobody new'
}

/** "Today, 2:10 PM", in the person's own time. */
export function searchedWhen(iso: string, now = new Date()): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const ago = Math.round((day(now) - day(date)) / 86_400_000)
  const time = date.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })
  if (ago === 0) return `Today, ${time}`
  if (ago === 1) return `Yesterday, ${time}`
  return `${date.toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) })}, ${time}`
}

function WhatWorked({ angles }: { angles: AngleStatsPayload[] }) {
  if (angles.length === 0) return null
  const number = 'py-1 pl-3 text-right tabular-nums'
  return (
    <div className={`mt-2 border-t pt-3.5 ${LINE}`}>
      <p className="text-[13px] font-semibold">What worked</p>
      <table className="mt-1 w-full table-fixed text-[13px]">
        <thead className="text-muted-foreground">
          <tr>
            <th scope="col" className="py-1 text-left font-normal">Searched for</th>
            <th scope="col" className={`w-14 font-normal ${number}`}>Found</th>
            <th scope="col" className={`w-12 font-normal ${number}`}>New</th>
            <th scope="col" className={`w-14 font-normal ${number}`}>Saved</th>
          </tr>
        </thead>
        <tbody>
          {angles.map((row) => (
            <tr key={row.angle}>
              <th scope="row" title={row.angle} className="truncate py-1 text-left font-normal">{row.angle}</th>
              <td className={number}>{row.found}</td>
              <td className={number}>{row.new}</td>
              <td className={number}>{row.saved}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function RunHistoryPanel({
  listId,
  refreshKey = 0,
  onOpenSearch,
  busy = false,
  onBack,
}: {
  listId: string
  /** Bumped when a search ends. */
  refreshKey?: number
  onOpenSearch?: (search: PastSearch) => void
  /** A search is running: opening an old one would hide its Stop. */
  busy?: boolean
  onBack?: () => void
}) {
  const [searches, setSearches] = useState<PastSearch[] | null>(null)
  const [angles, setAngles] = useState<AngleStatsPayload[]>([])
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    fetchRuns(listId, HISTORY_LIMIT)
      .then((runs) => {
        if (cancelled) return
        setSearches(groupSearches(runs))
        setError(null)
      })
      .catch((err) => !cancelled && setError(errorMessage(err, 'Past searches didn’t load.')))
    // The table is an extra: without it the searches still read.
    fetchAngles(listId)
      .then((rows) => !cancelled && setAngles(rows))
      .catch(() => !cancelled && setAngles([]))
    return () => {
      cancelled = true
    }
  }, [listId, refreshKey])

  return (
    <div data-run-history-panel="" className="px-5 pb-4 pt-3.5">
      <div className="-ml-2 flex items-center gap-2">
        {onBack && (
          <button type="button" aria-label="Back" onClick={onBack} className="grid size-7 place-items-center rounded-full text-muted-foreground outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring">
            <ChevronLeft className="size-4" />
          </button>
        )}
        <p className="text-sm font-semibold">Past searches</p>
      </div>
      <div className="-mx-2 max-h-72 overflow-y-auto">
        {error ? (
          <p role="alert" className="px-2 py-2 text-[13px] text-muted-foreground">{error}</p>
        ) : searches === null ? (
          <Loader2 role="status" aria-label="Loading" className="m-2 size-4 animate-spin text-muted-foreground" />
        ) : searches.length === 0 ? (
          <p className="px-2 py-2 text-[13px] text-muted-foreground">This list hasn’t been searched yet.</p>
        ) : (
          searches.map((search) => {
            const first = search.runs[search.runs.length - 1]
            return (
              <button
                key={search.id}
                type="button"
                disabled={busy}
                title={busy ? 'You can open these when the search is done' : undefined}
                onClick={() => onOpenSearch?.(search)}
                className="flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left outline-none transition-colors enabled:hover:bg-foreground/[0.05] focus-visible:ring-2 focus-visible:ring-ring"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13px] leading-[18px]">{searchResult(search)}</span>
                  <span className="block text-xs leading-[17px] text-muted-foreground">{searchedWhen(first.started_at ?? first.created_at)}</span>
                </span>
                <span className="text-[13px] tabular-nums text-muted-foreground">{dollars(search.runs.reduce((sum, r) => sum + Number(r.spent_dollars || 0), 0))}</span>
              </button>
            )
          })
        )}
      </div>
      <WhatWorked angles={angles} />
    </div>
  )
}
