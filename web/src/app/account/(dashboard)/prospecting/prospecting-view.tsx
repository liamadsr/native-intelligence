'use client'

/**
 * Prospecting's first page. With no list yet it is the search, already filled
 * in from what the company does; with lists it is the lists, with the next
 * search over them. Pressing Find clients makes the list and opens it.
 */
import { useCallback, useEffect, useMemo, useState } from 'react'
import { Loader2, Plus } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { CARD_HEADER_PILL_BUTTON } from '@/components/chat-cards/card-header-button'
import { useCardHeaderSlots } from '@/components/chat-cards/card-header-slot'
import { Button } from '@/components/ui/button'
import { publishProspectListLive, useProspectEntryActionTarget } from '@/components/views/list/entity-row'
import { PageTitle } from '@/components/views/page-title'
import { UnifiedViewLayout } from '@/components/views/unified-view-layout'
import { usePageCreate } from '@/lib/create/page-create'
import { onEntityDeleted } from '@/lib/entity-events'
import { draftFromRequest, newDraft, pickSuggestion, requestOf, withText, type SearchDraft } from '@/lib/prospecting/draft'
import { nextSuggestion, pillsOf } from '@/lib/prospecting/kinds-view'
import type { ProspectListWithCounts } from '@/lib/prospecting/lists'
import type { NotReadyReason, ProspectingReady } from '@/lib/prospecting/ready'
import type { PressRequest } from '@/lib/prospecting/types'
import { ViewHeader } from '../views/view-header'
import { AllChoices } from './all-choices'
import { errorMessage, fetchLists, fetchReady } from './api'
import { BetaPill } from './beta-pill'
import { CantRun, type CantRunReason } from './cant-run'
import { ListDetail } from './list-detail'
import { SMALL_GRAY } from './look'
import { ReadyScreen } from './ready-screen'
import { NextSearch, type ChoiceField } from './search-box'
import { useActiveRuns } from './use-active-runs'
import { useCompany } from './use-company'
import { usePress } from './use-press'

/** Nobody has changed what the suggestion filled in. */
const untouched = (draft: SearchDraft): boolean => !draft.picked && !draft.icp && draft.name === null && draft.text === (draft.from?.search ?? '')

export function ProspectingView({
  listId,
  onOpenList,
  onListNameLoaded,
  onCloseDetail,
  onOpenSequence,
}: {
  listId: string | null
  onOpenList: (id: string, name: string) => void
  onListNameLoaded?: (id: string, name: string) => void
  onCloseDetail: () => void
  onOpenSequence?: (sequenceId: string, sequenceName: string | null) => void
}) {
  const here = !listId
  const [lists, setLists] = useState<ProspectListWithCounts[] | null>(null)
  const [listsError, setListsError] = useState<string | null>(null)
  const [readyError, setReadyError] = useState<string | null>(null)
  const error = listsError ?? readyError
  const [ready, setReady] = useState<ProspectingReady | null>(null)
  const [draft, setDraft] = useState<SearchDraft>(() => newDraft())
  const [choices, setChoices] = useState<{ at: ChoiceField } | null>(null)
  /** The search page, asked for from a list, with lists already there. */
  const [asking, setAsking] = useState(false)
  const company = useCompany({ enabled: here })
  const { source } = company

  usePageCreate('prospect_list', () => {
    if (listId) onCloseDetail()
    setChoices({ at: null })
  })

  const activeRuns = useActiveRuns({ enabled: here })

  const announceListCreated = useCallback(() => {
    window.dispatchEvent(new CustomEvent('ni:entity-created', { detail: { entityType: 'prospect_list' } }))
  }, [])

  const loadLists = useCallback(async () => {
    try {
      setLists(await fetchLists())
      setListsError(null)
    } catch (err) {
      setListsError(errorMessage(err, 'Your lists didn’t load.'))
    }
  }, [])

  const loadReady = useCallback(async () => {
    try {
      setReady(await fetchReady())
      setReadyError(null)
    } catch {
      // The button stays off until this is known; the page offers to try again.
      setReadyError('I couldn’t check whether a search can run.')
    }
  }, [])

  useEffect(() => {
    if (!here) return
    void loadLists()
    void loadReady()
  }, [here, loadLists, loadReady])

  useEffect(() => {
    if (!here) return
    return onEntityDeleted((d) => {
      if (d.entityType === 'prospect_list') void loadLists()
    })
  }, [here, loadLists])

  // Which lists are searching, for the rows below.
  const liveListIds = useMemo(() => new Set(activeRuns.runs.map((r) => r.list_id)), [activeRuns.runs])
  const inChatCard = useProspectEntryActionTarget() !== null
  const inCard = useCardHeaderSlots() !== null
  useEffect(() => {
    if (!inChatCard) publishProspectListLive(liveListIds)
  }, [liveListIds, inChatCard])
  useEffect(() => (inChatCard ? undefined : () => publishProspectListLive(new Set())), [inChatCard])

  // The search is filled in when the suggestions arrive, unless it was typed
  // in by then. A press that was turned away comes back as it was typed.
  const kinds = source?.kinds ?? null
  const refused = ready?.refused ?? null
  useEffect(() => {
    if (!here || lists === null || !ready) return
    setDraft((was) => {
      if (!untouched(was)) return was
      if (refused) return draftFromRequest(refused.request, kinds?.place ?? null, refused.find_people !== false)
      const from = nextSuggestion(pillsOf(kinds), lists)
      if (from?.search === was.from?.search && (kinds?.place ?? null) === was.home) return was
      return { ...was, text: from?.search ?? '', purpose: from?.purpose ?? 'buyers', from, home: kinds?.place ?? null }
    })
  }, [here, lists, ready, refused, kinds])

  const openList = useCallback(
    (id: string, name: string) => {
      setChoices(null)
      setAsking(false)
      setDraft(newDraft())
      void loadLists()
      announceListCreated()
      onOpenList(id, name || lists?.find((l) => l.id === id)?.name || 'List')
    },
    [loadLists, announceListCreated, onOpenList, lists],
  )
  const turnedAway = useCallback(
    (reason: NotReadyReason) => {
      setChoices(null)
      setReady((was) => was && { ...was, reason })
      void loadReady()
    },
    [loadReady],
  )
  const { pressing, error: pressError, press } = usePress({ onStarted: openList, onRefused: turnedAway })
  const find = () => void press({ request: requestOf(draft), find_people: draft.find_people })

  /** From a list that found nothing: ask again, with what was asked or without. */
  const askAgain = (request: PressRequest | null) => {
    setAsking(true)
    setDraft(request ? draftFromRequest(request, kinds?.place ?? null) : newDraft())
    onCloseDetail()
  }

  if (listId) {
    return (
      <ListDetail
        key={listId}
        listId={listId}
        onBack={onCloseDetail}
        onAskAgain={askAgain}
        onNameLoaded={(name) => onListNameLoaded?.(listId, name)}
        onOpenSequence={onOpenSequence}
      />
    )
  }

  const empty = lists !== null && lists.length === 0
  const reason: CantRunReason | null = ready?.reason ?? refused?.reason ?? null
  const searching = activeRuns.runs.length > 0 ? liveListIds.size : 0
  const search = {
    draft,
    onText: (text: string) => setDraft((was) => withText(was, text)),
    ready,
    reason,
    pressing,
    onPress: find,
    onChoices: (at: ChoiceField) => setChoices({ at }),
  }

  return (
    <div className="relative flex h-full flex-col">
      <ViewHeader
        title={
          inCard ? undefined : (
            <span className="inline-flex items-center gap-2 truncate text-sm font-semibold text-foreground">
              <PageTitle label="Prospecting" as="h1" />
              <BetaPill />
            </span>
          )
        }
        actions={
          <>
            {inCard && <BetaPill className="mr-1" />}
            {searching > 0 && (
              <span className="mr-2 flex items-center gap-1.5 text-[13px] text-muted-foreground" title={[...new Set(activeRuns.runs.map((r) => r.list_name))].join(', ')}>
                <AgentOrb state="working" size={16} />
                <span className="tabular-nums">
                  {searching} {searching === 1 ? 'search' : 'searches'} running
                </span>
              </span>
            )}
            {lists !== null &&
              !empty &&
              (inCard ? (
                <button type="button" data-new-prospect-list="" onClick={() => setChoices({ at: null })} className={CARD_HEADER_PILL_BUTTON}>
                  <Plus className="size-3.5" strokeWidth={1.75} aria-hidden />
                  New list
                </button>
              ) : (
                <Button variant="ghost" size="icon" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setChoices({ at: null })} title="New list" aria-label="New list">
                  <Plus className="h-4 w-4" />
                </Button>
              ))}
          </>
        }
      />

      <div className="flex min-h-0 flex-1 flex-col">
        {lists === null || (empty && !company.loaded) ? (
          <div className="flex min-h-0 flex-1 items-center justify-center">
            {!error && <Loader2 role="status" aria-label="Loading" className="h-4 w-4 animate-spin text-muted-foreground" />}
          </div>
        ) : empty || asking ? (
          <ReadyScreen
            {...search}
            stage={company.stage}
            source={source}
            error={pressError}
            slow={company.slow}
            reading={company.sending}
            companyError={company.error}
            suggesting={company.suggesting}
            onPick={(suggestion) => setDraft((was) => pickSuggestion(was, suggestion))}
            onReadWebsite={company.readWebsite}
            onSaveWhatWeDo={company.saveWhatWeDo}
            onOpenLists={empty ? undefined : () => setAsking(false)}
            onMakeList={() => setChoices({ at: null })}
          />
        ) : (
          <>
            <div className="shrink-0 px-3.5 pb-2 pt-2">
              <NextSearch {...search} contacts={source?.counts.crm_companies ?? 0} still={searching > 0} />
              {reason && <CantRun className="mt-2" reason={reason} ready={ready} onMakeList={() => setChoices({ at: null })} />}
              {pressError && !choices && (
                <p role="alert" className="mt-2 px-1 text-sm text-destructive">
                  {pressError}
                </p>
              )}
            </div>
            <div className="min-h-0 flex-1">
              <UnifiedViewLayout entityType="prospect_list" onItemSelect={(id, title) => onOpenList(id, title)} />
            </div>
          </>
        )}
        {error && (
          <div role="alert" className="flex shrink-0 items-center gap-3 px-6 pb-4 pt-2 text-sm text-muted-foreground">
            {error}
            <button
              type="button"
              className={SMALL_GRAY}
              onClick={() => {
                setListsError(null)
                setReadyError(null)
                void loadLists()
                void loadReady()
              }}
            >
              Try again
            </button>
          </div>
        )}
      </div>

      <AllChoices
        open={choices !== null}
        at={choices?.at ?? null}
        draft={draft}
        onDraft={setDraft}
        source={source}
        ready={ready}
        reason={reason}
        pressing={pressing}
        error={pressError}
        onPress={find}
        onSaved={(list) => openList(list.id, list.name)}
        onClose={() => setChoices(null)}
      />
    </div>
  )
}
