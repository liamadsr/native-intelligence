'use client'

/** The banner of a list: its search under way, how it ended, or that there was none yet. */
import { Loader2, RotateCcw, Send, Telescope } from 'lucide-react'
import { pressLine, runLine } from '@/lib/prospecting/press-view'
import { dollars, type Noun } from '@/lib/prospecting/words'
import { SMALL_GRAY, SMALL_MAIN, SMALL_PAGE, SMALL_QUIET } from './look'
import { ListBanner, StopButton } from './press-banner'
import { pressCost } from './search-box'
import type { ListSearch } from './use-list-search'

const withoutPrice = (label: string) => label.replace(/, about \$[\d.]+$/, '')

export function ListSearchBanner({
  search,
  noun,
  list,
  at,
  lookingFor,
  busy,
  off,
  toContact,
  onStop,
  onSearch,
  onContinue,
  onRunAgain,
  onSequence,
  onChange,
  onAnotherKind,
}: {
  search: ListSearch
  noun: Noun
  list: { companies: number; scored: number; people: number }
  /** The one business a run looks at. */
  at: string | null
  /** The search in the person's words. */
  lookingFor: string
  busy: boolean
  /** No search can start now. */
  off: boolean
  /** People who can go in a sequence. */
  toContact: number
  onStop: () => void
  onSearch: () => void
  onContinue: () => void
  onRunAgain: () => void
  onSequence: () => void
  onChange: () => void
  onAnotherKind?: () => void
}) {
  const free = search.ready?.own_plan === true
  const priced = (label: string) => (free ? withoutPrice(label) : label)

  if (search.never) {
    return (
      <ListBanner title="Not searched yet" line={lookingFor || 'Say who you want, and I’ll find them.'}>
        {lookingFor ? (
          <>
            {!free && <span className="text-[13px] text-muted-foreground">About {dollars(pressCost(true))}</span>}
            <button type="button" data-find-clients="" disabled={off || busy} aria-busy={busy} onClick={onSearch} className={SMALL_MAIN}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Telescope aria-hidden />}
              Find clients
            </button>
          </>
        ) : (
          <button type="button" onClick={onChange} className={SMALL_MAIN}>
            Say who to look for
          </button>
        )}
      </ListBanner>
    )
  }
  if (!search.visible) return null

  if (search.shown === 'run' && search.run) {
    const { run } = search
    const said = runLine({ run, live: run.is_live, noun, at })
    return (
      <ListBanner title={said.title} line={said.line} live={run.is_live} orb={run.is_live ? 'working' : said.trouble ? 'failed' : 'resting'} trouble={said.trouble} onDismiss={run.is_live ? undefined : search.close}>
        {run.is_live ? (
          <StopButton stopping={search.stopping || run.status === 'canceling'} onStop={onStop} />
        ) : (
          // One that kept no rows of its own has nothing to go over again.
          said.retry &&
          (run.kind === 'discover' || (run.target_entry_ids?.length ?? 0) > 0) && (
            <button type="button" disabled={off || busy} onClick={onRunAgain} className={said.trouble ? SMALL_PAGE : SMALL_GRAY}>
              <RotateCcw aria-hidden />
              Try again
            </button>
          )
        )}
      </ListBanner>
    )
  }

  const { press } = search
  if (!press) return null
  const live = press.status === 'live'
  const said = pressLine({ press, runs: search.runs, noun, list, next: search.next })
  const { action } = said
  const again = (className: string) => (
    <button type="button" disabled={off || busy} onClick={onSearch} className={className}>
      {priced(`Keep looking, about ${dollars(pressCost(true))}`)}
    </button>
  )
  return (
    <ListBanner two={press.status === 'done' || action.kind === 'change'} title={said.title} line={said.line} step={said.step} live={live} orb={live ? 'working' : said.trouble ? 'failed' : press.status === 'done' ? 'done' : 'resting'} trouble={said.trouble} onDismiss={live ? undefined : search.close}>
      {live && <StopButton stopping={search.stopping || press.stop_requested_at !== null} onStop={onStop} />}
      {press.status === 'done' && (
        <>
          {action.kind === 'sequence' && toContact > 0 && (
            <button type="button" disabled={busy} onClick={onSequence} className={SMALL_MAIN}>
              <Send aria-hidden />
              {action.label}
            </button>
          )}
          {again(SMALL_GRAY)}
        </>
      )}
      {(action.kind === 'continue' || action.kind === 'search_again') && (
        <button type="button" disabled={off || busy} onClick={action.kind === 'continue' ? onContinue : onSearch} className={SMALL_MAIN}>
          {busy ? <Loader2 aria-hidden className="animate-spin" /> : said.trouble && <RotateCcw aria-hidden />}
          {priced(action.label)}
        </button>
      )}
      {action.kind === 'change' && (
        <>
          <button type="button" onClick={onChange} className={SMALL_GRAY}>
            {action.label}
          </button>
          {onAnotherKind && (
            <button type="button" onClick={onAnotherKind} className={SMALL_QUIET}>
              Try another kind of business
            </button>
          )}
        </>
      )}
    </ListBanner>
  )
}
