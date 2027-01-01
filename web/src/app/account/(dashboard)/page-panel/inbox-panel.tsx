'use client'

/**
 * Inbox's panel (Liam, 11-23: "the inbox page doesn't have a sub-menu
 * panel"; asked how Inbox should work, "Like Home"; docs/plans/hub-panels.md),
 * since 11-24 Home's Inbox side (Liam: "the combined homepage has what we
 * have in team-chat where we have the split between recent and notification
 * or incoming"): home-recents.tsx draws it under Home's Recent | Inbox
 * switch, as it was in every other way. S goes back to Recent.
 *
 *   What    the inbox's filter (All, Messages, Mentions & assignments,
 *           Mail, Held, with their counts) and its list: the same store and
 *           the same rows as the Inbox card (components/inbox/inbox-store.ts,
 *           inbox-view.tsx InboxList), never a copy. One filter in one place:
 *           while this is on screen the card's header has none
 *           (inbox-card.tsx `covered`).
 *   Open    a click, or Enter, opens just that item beside the panel: a
 *           conversation or a mail thread alone in the Inbox card (brought
 *           in front for it), a record over that card, anything else its
 *           own card (inbox-store.ts inboxOpen). Never the Mail or Team chat
 *           page. Inbox stays selected and lit (the frame wears
 *           rail/selected-place.ts HUB_PLACE_ATTR), the item's row is lit.
 *   For you in the wide layout (`line`), over the list, what the agent brought
 *           (components/attention/for-you-group.tsx), each thing once: its
 *           notice, or the mail it answers, is left out of the list under it
 *           (lib/inbox/for-you-doubles.ts). Gone under any filter but Unread;
 *           alone under its own, right after All.
 *   Keys    while it has the focus: J / K and the arrows move, and with an
 *           item open flip it in place; Enter or O opens; E done; H hold until
 *           tomorrow (Held: brings it back); either on the open item
 *           opens the next one in its place; Esc closes the item.
 *   Where   only from `md` up, as every page panel (page-panel.tsx); below
 *           it the Inbox card is as it was, its list and filter its own.
 *
 * Flat cost: the store reads the inbox while this is on screen (once a
 * minute and on focus, shared with the card: one read for both).
 */
import { useCallback, useLayoutEffect, useMemo, useRef, type ReactNode } from 'react'
import { openTarget } from '@/lib/chat-cards/open-card'
import { useOptionalAgentWorkShared } from '@/components/work/agent-work-provider'
import { ForYouGroup, GroupHeading } from '@/components/attention/for-you-group'
import { uniqueColumnEntries } from '@/lib/bots/for-you-column'
import { withoutDoubles } from '@/lib/inbox/for-you-doubles'
import { useInboxForYou } from '@/lib/inbox/for-you-filter'
import { useForYouDoubles, useForYouEntries } from '../chat/for-you-column'
import { DEFAULT_INBOX_FILTER } from '@/lib/inbox/items'
import { InboxFilterButton, InboxList, INBOX_KEYS_HINT, inboxFilterOptions, inboxKeyDown } from '@/components/inbox/inbox-view'
import { inboxRows, openInboxFilter, setInboxFilter, useInbox } from '@/components/inbox/inbox-store'
import { FilterRow, FilteredEmpty } from './filter-row'
import { PagePanelFrame } from './page-panel-frame'
import { type PageKey, type PagePanelProps } from './page-panel-types'
import { keepTabForPage, showHomeSide } from '../side-panels/side-panel-store'

export function InboxPanel({
  active,
  mode,
  front,
  onContent,
  page = 'home',
  shown = true,
  lead,
  line = false,
}: PagePanelProps & {
  /** Whose panel it is: Home's Inbox side (home-recents.tsx; Liam, 11-24). */
  page?: PageKey
  /** On screen (Home is on its Inbox side). */
  shown?: boolean
  /** The filters as a row of words: the wide layout, where the column's tabs name the list. */
  line?: boolean
  /** Over the filter: Home's Recent | Inbox switch. */
  lead?: ReactNode
}) {
  const all = useInbox(active)
  const shared = useOptionalAgentWorkShared()
  const entries = useForYouEntries()
  // The wide layout: For you's items stand over the list, and what they say already is left out of it.
  const items = useMemo(() => uniqueColumnEntries(entries), [entries])
  const doubles = useForYouDoubles(line)
  const only = useInboxForYou() && line
  const s = useMemo(() => ({ ...all, data: withoutDoubles(all.data, doubles) }), [all, doubles])
  const options = useMemo(() => inboxFilterOptions(s, line ? { on: only, count: items.length } : undefined), [s, line, only, items.length])
  const onTop = line && !only && items.length > 0 && s.filter.kinds.length === 0 && (s.filter.status === 'all' || s.filter.status === 'unread')
  const panelRef = useRef<HTMLDivElement>(null)
  const toList = useCallback(() => {
    const find = (sel: string) => panelRef.current?.querySelector<HTMLElement>(sel)
    ;(find('[data-inbox-list]') ?? find('[data-filter-option][tabindex="0"]'))?.focus({ preventScroll: true })
  }, [])
  // Its filter and list are always there (loading, rows, or all caught up): something to show from its first commit.
  useLayoutEffect(() => {
    onContent(page, true)
  }, [onContent, page])
  const frontRef = useRef(front)
  frontRef.current = front
  // An item for the Inbox card's pane: that card in front, if another card is (an event the inbox opened).
  const opts = useMemo(
    () => ({
      showing: () => frontRef.current?.spec.kind === 'inbox',
      beside: () => {
        const now = frontRef.current
        keepTabForPage('inbox')
        if (now && now.spec.kind === 'inbox') return
        openTarget({ type: 'page', slug: 'inbox' }, { from: 'inbox', reuse: true, flip: true })
      },
    }),
    [],
  )
  // Off its side: nothing (the switch swaps the two at once, never a slide).
  if (!shown) return null
  return (
    <PagePanelFrame mode={mode} active={active} label="Incoming" page={page}>
      <div
        ref={panelRef}
        data-inbox-panel=""
        className="flex min-h-0 flex-col"
        onKeyDown={(e) => {
          // S: Home's other side, Recent (home-side.ts).
          if (e.key.toLowerCase() === 's' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !(e.target as Element).closest?.('input, textarea, [contenteditable]')) {
            e.preventDefault()
            showHomeSide('recent')
            return
          }
          if (only) {
            if (e.key.toLowerCase() === 'f' && !e.metaKey && !e.ctrlKey && !e.altKey) openInboxFilter()
            return
          }
          // Up from the list's first row: into For you's last one.
          if (onTop && s.cursor === 0 && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'ArrowUp' || e.key.toLowerCase() === 'k') && (e.target as Element).matches?.('[data-inbox-list]')) {
            const last = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-for-you-row]')].pop()
            if (last) {
              e.preventDefault()
              last.focus()
              return
            }
          }
          inboxKeyDown(e, s, opts)
        }}
      >
        {/* Home's switch and the filter, one calm row, as Recent's (Liam, 11-24: "the same type of filter"). */}
        {line ? (
          <FilterRow options={options} label="Filter Incoming" ask={s.filterAsk} />
        ) : (
          <div className="flex items-center gap-1.5 px-2.5 pb-1.5 pt-2.5">
            {lead}
            <InboxFilterButton s={s} className={lead ? undefined : 'ml-auto'} />
          </div>
        )}
        {line ? (
          <div data-incoming-scroller="" className="ph-no-capture min-h-0 overflow-y-auto overscroll-contain scrollbar-hide-deep">
            {(only || onTop) && shared && (
              // An item that opens a page keeps this tab beside it, as the list's rows do.
              <div onClickCapture={() => keepTabForPage('inbox')}>
                <ForYouGroup key={only ? 'all' : 'top'} entries={items} shared={shared} all={only} onPast={toList} />
              </div>
            )}
            {only && items.length === 0 && (
              <p data-for-you-empty="" className="px-6 py-8 text-center text-sm text-muted-foreground">
                Nothing for you right now. What your agent makes or can start on shows here.
              </p>
            )}
            {!only && (
              <>
                {onTop && <GroupHeading>Everything else</GroupHeading>}
                <div role="listbox" aria-label="Inbox" tabIndex={0} data-inbox-list="panel" className="focus-visible:outline-none">
                  <InboxList
                    s={s}
                    opts={opts}
                    dense
                    noMatch={<FilteredEmpty options={options} onShowAll={() => setInboxFilter(DEFAULT_INBOX_FILTER)} />}
                    empty={onTop ? <p data-inbox-rest-empty="" className="px-2.5 py-3 text-[13px] text-muted-foreground">Nothing else right now.</p> : undefined}
                  />
                </div>
              </>
            )}
          </div>
        ) : (
          <div
            role="listbox"
            aria-label="Inbox"
            tabIndex={0}
            data-inbox-list="panel"
            className="ph-no-capture min-h-0 overflow-y-auto overscroll-contain px-1.5 pb-1 scrollbar-hide-deep focus-visible:outline-none"
          >
            <InboxList s={s} forYouCount={entries.length} opts={opts} dense />
          </div>
        )}
        {/* The keys, while there is something for them. */}
        {!only && inboxRows(s).length > 0 && <p className="shrink-0 px-3.5 pb-2.5 pt-1 text-[10.5px] leading-snug text-muted-foreground">{INBOX_KEYS_HINT}</p>}
      </div>
    </PagePanelFrame>
  )
}
