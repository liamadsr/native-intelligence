'use client'

/**
 * One inbox (docs/plans/channels-inbox.md, phase 2): what needs the person,
 * in one list, built on what already says so (GET /api/account/inbox,
 * src/lib/inbox). The list, its filter and where the person is in it are one
 * store (./inbox-store.ts), drawn here and, from `md` up, by the Inbox panel
 * beside the rail (app/account/(dashboard)/page-panel/inbox-panel.tsx;
 * Liam, 11-23, Inbox "Like Home"; docs/plans/hub-panels.md).
 *
 *   Panel on screen  (`covered`, the Inbox card full screen with its panel
 *                    beside it): the panel holds the filter and the list, and
 *                    this draws only the item open, alone, or a quiet note
 *                    when none is. The card's header has no filter then: one
 *                    filter, in one place (the header's capsule, Liam, 11-23
 *                    "Into the header", is where the filter goes whenever the
 *                    panel is not there).
 *   Otherwise        the list on the left (its filter in the card's header,
 *                    or a row over it on its own), the item open on the
 *                    right. Below `md` the item takes the whole width.
 *
 * What opens, and how (inbox-store.ts inboxOpen): a team chat item is that
 * conversation alone (TeamChatView `single`), which reads it there (560's
 * mark-read); a mail thread is that thread alone (EmailLayout `single`),
 * never the Mail page; a record over the inbox, in its card (onOpenRecord:
 * the card's RecordOverlay); anything else its own card, as its banner opens
 * it (notification-open.ts).
 *
 * Verbs: Done (E), Hold (H), J / K move (with an item open, J / K, Done and
 * Hold open the next one in its place), Enter or O opens, Esc closes the item. For you's
 * cards stay in For you: one row says how many wait there and opens it.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { AtSign, Bell, Check, Clock, Inbox as InboxIcon, ListFilter, Mail, MessagesSquare, Sparkles, Undo2, X } from 'lucide-react'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { cn } from '@/lib/utils'
import { relativeTime } from '@/lib/work/presentation'
import { TeamChatView } from '@/app/account/(dashboard)/views/team-chat-view'
import { IMPORTANT_TEXT, RESPOND_TEXT } from '@/components/email/email-thread-tags'
import { REASON_WORD, TO_RESPOND_WORD } from '@/lib/email/important'
import { EmailLayout, type MailCardOptions } from '@/components/email/email-layout'
import { openSidePanelView } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import {
  DEFAULT_INBOX_FILTER,
  HOLD_CHOICES,
  INBOX_KINDS,
  holdChoiceLabel,
  holdUntil,
  inboxKindCounts,
  isDefaultInboxFilter,
  toggleInboxKind,
  type HoldChoice,
  type InboxItem,
  type InboxStatus,
} from '@/lib/inbox/items'
import { NO_DOUBLES, withoutDoubles, type ForYouDoubles } from '@/lib/inbox/for-you-doubles'
import { setInboxForYou } from '@/lib/inbox/for-you-filter'
import { filterOrder, type FilterOption } from '@/app/account/(dashboard)/page-panel/filter-row'
import type { CardRecordType } from '@/lib/chat-cards/kinds'
import { DETAIL_TAB_ROW } from '@/components/views/page-tabs'
import { keepFocusAfterFlip } from '@/app/account/(dashboard)/page-panel/hub-open'
import {
  closeInboxItem,
  dropFromInbox,
  inboxDone,
  inboxHold,
  inboxMailById,
  inboxOpen,
  inboxState,
  inboxOpened,
  inboxRows,
  inboxTitleOf,
  openInboxFilter,
  retryInbox,
  setInboxCursor,
  setInboxFilter,
  useInbox,
  type InboxState,
} from './inbox-store'
import { toastRemovalFailed } from '@/lib/email/archive-failure'

/** The keys' hint under the list. */
export const INBOX_KEYS_HINT = 'J / K to move · Enter to open · E done · H hold until tomorrow'

function typing(target: EventTarget | null): boolean {
  return target instanceof Element && !!target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="menu"], [role="dialog"]')
}

function ItemIcon({ item }: { item: InboxItem }) {
  const Icon = item.source === 'mail' ? Mail : item.category === 'messages' ? MessagesSquare : item.category === 'mentions' ? AtSign : Bell
  // The section it belongs to, whose colour it wears in the wide layout's left column (app-layout-wide.css).
  const section = item.source === 'mail' ? 'mail' : item.category === 'messages' ? 'team-chat' : undefined
  return <Icon className="h-4 w-4 shrink-0 text-muted-foreground" data-section={section} data-inbox-icon="" aria-hidden />
}

type OpenOpts = Parameters<typeof inboxOpen>[1] & {
  /** Whether the open item is on screen (the panel's list can be there without it). Absent: it is. */
  showing?: () => boolean
}

/** The list on screen, the card's or the panel's: the keys' home. */
const listOnScreen = (): HTMLElement | null => document.querySelector<HTMLElement>('[data-inbox-list]')

/**
 * Done, or held `until` a time: the open item's place is taken by the next
 * one, the focus put in the list so E and H go on.
 */
function settle(item: InboxItem, s: InboxState, opts: OpenOpts, until?: Date): void {
  const rows = rowsToGoOn(item, s, opts)
  void (until ? inboxHold(item, until, rows) : inboxDone(item, rows))
}

/** The list the next item opens from, when `item` is the one on screen's; the focus goes in the list. */
function rowsToGoOn(item: InboxItem, s: InboxState, opts: OpenOpts): InboxItem[] | undefined {
  const showing = opts.showing?.() ?? true
  if (showing && s.openKey === item.key) {
    const list = listOnScreen()
    if (list) {
      list.focus({ preventScroll: true })
      keepFocusAfterFlip(list)
    }
  }
  return showing ? inboxRows(s) : undefined
}

/**
 * The list's keys (src/lib/shortcuts.ts, scope inbox), for whichever draws
 * the list: J / K move (with an item open, the next one opens in its place),
 * Enter or O opens, E done, H hold until tomorrow (Held: brings it back),
 * Esc closes the item. Never from a field, a menu, a dialog, or the item's
 * own pane (`[data-inbox-pane]`: the conversation's and the thread's keys
 * are their own), nor the filter (`[data-inbox-filters]`: its Enter presses
 * it, and e or h would settle a row), nor a control portalled out of
 * `e.currentTarget` (the card header's: the conversation's Copy invite link,
 * call, bell).
 */
export function inboxKeyDown(e: KeyboardEvent<HTMLElement>, s: InboxState, opts: OpenOpts = {}): void {
  if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return
  const inHeader = !e.currentTarget.contains(e.target as Node)
  if (inHeader || (e.target as Element).closest?.('[data-inbox-pane], [data-inbox-filters]')) {
    if (e.key === 'Escape' && s.openKey) {
      e.preventDefault()
      closeInboxItem()
    }
    return
  }
  const rows = inboxRows(s)
  const cursor = Math.min(s.cursor, Math.max(0, rows.length - 1))
  const current = rows[cursor] ?? null
  const key = e.key.toLowerCase()
  if (key === 'j' || e.key === 'ArrowDown' || key === 'k' || e.key === 'ArrowUp') {
    e.preventDefault()
    const next = Math.max(0, Math.min(rows.length - 1, cursor + (key === 'j' || e.key === 'ArrowDown' ? 1 : -1)))
    setInboxCursor(next)
    // An item open: the next one opens in its place (flipping, Liam, 11-23),
    // the focus kept in the list (the conversation's composer would take it).
    if (s.openKey && next !== cursor && rows[next]) {
      if (e.target instanceof HTMLElement) keepFocusAfterFlip(e.target)
      void inboxOpen(rows[next], opts)
    }
  } else if ((e.key === 'Enter' || key === 'o') && current) {
    e.preventDefault()
    void inboxOpen(current, opts)
  } else if (key === 'f' && !e.shiftKey) {
    // F: the filter (InboxFilterButton), as Recent's.
    e.preventDefault()
    openInboxFilter()
  } else if (key === 'e' && current && s.filter.status !== 'held') {
    e.preventDefault()
    settle(current, s, opts)
  } else if (key === 'h' && current) {
    e.preventDefault()
    if (s.filter.status === 'held') void inboxHold(current, null)
    else settle(current, s, opts, holdUntil('tomorrow'))
  } else if (e.key === 'Escape' && s.openKey) {
    e.preventDefault()
    closeInboxItem()
  }
}

const STATUSES: ReadonlyArray<{ key: InboxStatus; label: string }> = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'read', label: 'Read' },
  { key: 'held', label: 'Held for later' },
]

/** The Types the filter offers: those the list has, and any already chosen. */
const offeredKinds = (filter: InboxState['filter'], counts: ReadonlyMap<string, number>) => INBOX_KINDS.filter((k) => counts.has(k.key) || filter.kinds.includes(k.key))

/** The menu's options as the wide layout's row has them (page-panel/filter-row.tsx): one status, any types, and All for neither. */
/** `forYou`: what the agent brought, a filter of its own right after All, over the others. */
export function inboxFilterOptions(s: Pick<InboxState, 'filter' | 'data'>, forYou?: { on: boolean; count: number }): FilterOption[] {
  // For you alone shows: the list's own filter waits under it.
  const filter = forYou?.on ? DEFAULT_INBOX_FILTER : s.filter
  const counts = inboxKindCounts(s.data)
  const options = filterOrder(
    STATUSES.map((st) => ({
      key: st.key,
      label: st.label,
      on: st.key === 'all' ? !forYou?.on && isDefaultInboxFilter(filter) : filter.status === st.key,
      count: st.key === 'held' ? s.data?.held.length : undefined,
      onPress: () => setInboxFilter(st.key === 'all' ? DEFAULT_INBOX_FILTER : { ...filter, status: filter.status === st.key ? 'all' : st.key }),
    })),
    offeredKinds(filter, counts).map((k) => ({ key: k.key, label: k.label, on: filter.kinds.includes(k.key), count: counts.get(k.key), onPress: () => setInboxFilter(toggleInboxKind(filter, k.key)) })),
    s.data !== null,
  )
  if (!forYou) return options
  const { on, count } = forYou
  return [options[0], { key: 'for-you', label: 'For you', on, count, onPress: () => (on ? setInboxFilter(DEFAULT_INBOX_FILTER) : setInboxForYou(true)) }, ...options.slice(1)]
}

/**
 * Incoming's filter (Liam, 11-24: "the same type of filter for the incoming
 * view with the different notifications we support with all being the
 * default"): the same button and menu as Recent's (page-panel/home-recents.tsx
 * RecentsFilterBar). Status (All, Unread, Read, Held for later) and Type, one
 * per kind of notification the list has (lib/inbox/items.ts INBOX_KINDS),
 * with how many; Reset filters. A filter on: the button says how many. F
 * opens it while the list has the focus (openInboxFilter). Drawn where the
 * list is: beside Home's switch (`panel`), or on the page's first row, from
 * the card's corner (`page`; never in the card's header, as #263 put it:
 * Liam, 11-23, "everything looks the same as the projects page").
 */
export function InboxFilterButton({ s, className, variant = 'panel' }: { s: InboxState; className?: string; variant?: 'panel' | 'page' }) {
  const [open, setOpen] = useState(false)
  // F, from the list's keys (inboxKeyDown): this one, the one on screen, opens.
  const asked = useRef(s.filterAsk)
  useEffect(() => {
    if (s.filterAsk !== asked.current) {
      asked.current = s.filterAsk
      setOpen(true)
    }
  }, [s.filterAsk])
  const filter = s.filter
  const counts = useMemo(() => inboxKindCounts(s.data), [s.data])
  const on = (filter.status === 'all' ? 0 : 1) + filter.kinds.length
  const kinds = offeredKinds(filter, counts)
  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-inbox-filters={variant}
          data-inbox-filter=""
          data-inbox-filter-on={on ? String(on) : undefined}
          aria-label={on ? `Filter (${on} on)` : 'Filter'}
          title="Filter (F)"
          className={cn(
            'inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-1.5 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none',
            on > 0 && 'text-foreground',
            className,
          )}
        >
          <ListFilter aria-hidden className="size-3.5" />
          {on > 0 && <span className="tabular-nums">{on}</span>}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="max-h-[min(70vh,28rem)] w-56 overflow-y-auto">
        <DropdownMenuLabel className="text-[11px] text-muted-foreground">Status</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={filter.status} onValueChange={(v) => setInboxFilter({ ...filter, status: v as InboxStatus })}>
          {STATUSES.map((st) => (
            <DropdownMenuRadioItem key={st.key} value={st.key} data-inbox-status={st.key}>
              <span className="flex-1">{st.label}</span>
              {st.key === 'held' && (s.data?.held.length ?? 0) > 0 && <span className="ml-2 text-xs tabular-nums text-muted-foreground">{s.data!.held.length}</span>}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
        {kinds.length > 0 && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-[11px] text-muted-foreground">Type</DropdownMenuLabel>
            {kinds.map((k) => (
              <DropdownMenuCheckboxItem
                key={k.key}
                data-inbox-kind={k.key}
                checked={filter.kinds.includes(k.key)}
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={() => setInboxFilter(toggleInboxKind(filter, k.key))}
              >
                <span className="flex-1">{k.label}</span>
                {(counts.get(k.key) ?? 0) > 0 && <span className="ml-2 text-xs tabular-nums text-muted-foreground">{counts.get(k.key)}</span>}
              </DropdownMenuCheckboxItem>
            ))}
          </>
        )}
        <DropdownMenuSeparator />
        <DropdownMenuItem data-inbox-reset="" disabled={isDefaultInboxFilter(filter)} onSelect={() => setInboxFilter(DEFAULT_INBOX_FILTER)}>
          Reset filters
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/**
 * The rows (the card's list and the panel's: one list, Liam, 11-23), with
 * For you's row, the loading and empty notes. `lit`: the row whose item is
 * open beside the list.
 */
export function InboxList({ s, forYouCount = 0, opts = {}, dense = false, noMatch, empty }: { s: InboxState; forYouCount?: number; opts?: OpenOpts; dense?: boolean; /** Said when the filter leaves nothing. */ noMatch?: ReactNode; /** Said when there is nothing at all, in place of being all caught up. */ empty?: ReactNode }) {
  const rows = useMemo(() => inboxRows(s), [s])
  const mailById = useMemo(() => inboxMailById(s.data), [s.data, s.headers]) // eslint-disable-line react-hooks/exhaustive-deps -- headers: the live subjects arrived
  const cursor = Math.min(s.cursor, Math.max(0, rows.length - 1))
  const listRef = useRef<HTMLUListElement>(null)
  useEffect(() => {
    if (s.cursor > 0 && s.cursor >= rows.length) setInboxCursor(Math.max(0, rows.length - 1))
  }, [rows.length, s.cursor])
  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-inbox-row-index="${cursor}"]`)?.scrollIntoView?.({ block: 'nearest' })
  }, [cursor])
  return (
    <>
      {forYouCount > 0 && isDefaultInboxFilter(s.filter) && (
        <button
          type="button"
          data-inbox-for-you=""
          onClick={() => openSidePanelView('forYou')}
          className={cn('mb-1 flex w-full items-center gap-2.5 rounded-xl text-left text-muted-foreground hover:bg-accent/60 hover:text-foreground', dense ? 'px-2 py-1.5 text-[13px]' : 'px-3 py-2 text-sm')}
        >
          <Sparkles className="h-4 w-4 shrink-0" />
          <span className="min-w-0 flex-1 truncate">
            {forYouCount} {forYouCount === 1 ? 'thing' : 'things'} from your agent, in For you
          </span>
        </button>
      )}
      {s.data === null ? (
        <div className="flex flex-col items-center gap-2 py-10 text-center text-sm text-muted-foreground">
          <p>{s.failed ? 'The inbox could not be read. It tries again in a minute.' : 'Loading…'}</p>
          {s.failed && (
            <button
              type="button"
              data-inbox-retry=""
              onClick={retryInbox}
              className="rounded-full px-2 py-0.5 font-medium text-foreground hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              Try again
            </button>
          )}
        </div>
      ) : rows.length === 0 && noMatch && !isDefaultInboxFilter(s.filter) ? (
        noMatch
      ) : rows.length === 0 && empty && isDefaultInboxFilter(s.filter) ? (
        empty
      ) : rows.length === 0 ? (
        <div className={cn('flex flex-col items-center gap-2 text-center', dense ? 'py-8' : 'py-16')} data-inbox-empty="">
          <InboxIcon className="h-7 w-7 text-muted-foreground/60" />
          <p className="text-sm text-muted-foreground">{s.filter.status === 'held' ? 'Nothing held for later.' : isDefaultInboxFilter(s.filter) ? 'Nothing needs you. You’re all caught up.' : 'Nothing matches these filters.'}</p>
        </div>
      ) : (
        <ul ref={listRef}>
          {rows.map((item, i) => {
            const { title, body } = inboxTitleOf(item, mailById)
            const active = i === cursor
            const lit = s.openKey === item.key
            return (
              <li key={item.key}>
                <div
                  role="option"
                  aria-selected={active}
                  aria-current={lit ? 'true' : undefined}
                  data-inbox-row={item.key}
                  data-inbox-row-index={i}
                  data-unread={item.unread ? '' : undefined}
                  onClick={(e) => {
                    setInboxCursor(i)
                    // The keys stay with the list (the conversation's composer would take them), so J / K flip on.
                    const list = e.currentTarget.closest<HTMLElement>('[data-inbox-list]')
                    if (list) {
                      list.focus({ preventScroll: true })
                      keepFocusAfterFlip(list)
                    }
                    void inboxOpen(item, opts)
                  }}
                  className={cn(
                    'group flex cursor-pointer items-start rounded-xl',
                    dense ? 'gap-2 px-2 py-1.5' : 'gap-2.5 px-3 py-2',
                    lit ? 'bg-foreground/[0.08]' : active ? 'bg-accent' : 'hover:bg-accent/50',
                    lit && active && 'ring-1 ring-inset ring-foreground/15',
                  )}
                >
                  <span className="mt-1 w-1.5 shrink-0" aria-hidden>
                    {item.unread && <span className="block size-1.5 rounded-full bg-primary" />}
                  </span>
                  <ItemIcon item={item} />
                  <span className="min-w-0 flex-1">
                    <span className={cn('flex items-baseline gap-1.5', dense ? 'text-[13px]' : 'text-sm', item.unread ? 'font-semibold text-foreground' : 'text-foreground/90')}>
                      <span className="min-w-0 truncate">{title}</span>
                      {item.count > 1 && <span className="shrink-0 text-xs font-normal text-muted-foreground">{item.count}</span>}
                    </span>
                    {(body || item.why) && (
                      <span className="block truncate text-xs text-muted-foreground">
                        {item.why && (
                          <span data-inbox-why={item.why} className={cn('font-medium', item.why === 'respond' ? RESPOND_TEXT : IMPORTANT_TEXT)}>
                            {item.why === 'respond' ? TO_RESPOND_WORD : REASON_WORD[item.why]}
                          </span>
                        )}
                        {/* The subject is read live: until it is here, the word alone. */}
                        {item.why ? (body && body !== 'Mail' ? ` · ${body}` : null) : body}
                      </span>
                    )}
                    {item.heldUntil && (
                      <span className="mt-0.5 flex items-center gap-1 text-[11px] text-muted-foreground">
                        <Clock className="h-3 w-3" /> Back {new Date(item.heldUntil).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
                      </span>
                    )}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground group-hover:hidden">{relativeTime(item.at)}</span>
                  <span className="hidden shrink-0 items-center gap-0.5 group-hover:flex" onClick={(e) => e.stopPropagation()}>
                    {s.filter.status === 'held' ? (
                      <button type="button" data-inbox-unhold="" title="Bring back now" aria-label="Bring back now" onClick={() => void inboxHold(item, null)} className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
                        <Undo2 className="h-3.5 w-3.5" />
                      </button>
                    ) : (
                      <>
                        <HoldMenu onPick={(choice) => settle(item, s, opts, holdUntil(choice))} />
                        <button type="button" data-inbox-done="" title="Done (E)" aria-label="Done" onClick={() => settle(item, s, opts)} className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
                          <Check className="h-3.5 w-3.5" />
                        </button>
                      </>
                    )}
                  </span>
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}

/** A mail thread alone, in the pane (EmailLayout's `single`): never the Mail page's list and reader. */
function InboxMailThread({ threadId, onArchive, onTakeOut }: { threadId: string; onArchive: (threadId: string) => void; onTakeOut: MailCardOptions['onTakeOut'] }) {
  const card = useMemo<MailCardOptions>(() => ({ initial: { folder: 'inbox', search: '', accounts: null, threadId }, fullScreen: true, single: true, onArchive, onTakeOut }), [threadId, onArchive, onTakeOut])
  return <EmailLayout card={card} />
}

/** The item open: just that item (a conversation, a mail thread), with Close. */
function InboxPane({ item, s, opts, children }: { item: InboxItem; s: InboxState; opts: OpenOpts; children?: ReactNode }) {
  // The email's own Archive (its button, or E in it) is the list's Done: the next one opens, with Undo.
  const now = useRef({ item, s, opts })
  now.current = { item, s, opts }
  // "Take this one out of Incoming": off the list without archiving, and the next one opens.
  const takeOut = useCallback((threadId: string, accountId: string | null) => dropFromInbox(threadId, accountId, rowsToGoOn(now.current.item, now.current.s, now.current.opts)), [])
  // An unsubscribe's Archive can come once another item is open, or none: that email alone is done then.
  const archive = useCallback((threadId: string) => {
    const { item: shown, s: state, opts: open } = now.current
    const { openKey, data } = inboxState()
    const isThread = (i: InboxItem) => i.open.kind === 'mail' && i.open.providerThreadId === threadId
    if (isThread(shown) && openKey === shown.key) return settle(shown, state, open)
    const item = (data?.items ?? []).find(isThread) ?? (isThread(shown) ? shown : null)
    if (item) return void inboxDone(item)
    void fetch(`/api/account/email/threads/${threadId}/archive`, { method: 'POST' })
      .catch(() => null)
      .then((res) => (res?.ok ? undefined : toastRemovalFailed(res, 'archived')))
  }, [])
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1 flex-col" data-inbox-pane="" data-inbox-pane-kind={item.open.kind}>
      <button
        type="button"
        onClick={closeInboxItem}
        aria-label="Close"
        title="Close (Esc)"
        className="absolute right-2 top-2 z-10 rounded-lg p-1.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>
      {item.open.kind === 'team_chat' ? (
        <TeamChatView key={item.key} compact single focus={{ type: 'message', id: item.open.messageId }} />
      ) : item.open.kind === 'mail' ? (
        <InboxMailThread key={item.key} threadId={item.open.providerThreadId} onArchive={archive} onTakeOut={takeOut} />
      ) : null}
      {children}
    </div>
  )
}

export function InboxView({
  forYouCount = 0,
  onOpenRecord,
  covered = false,
  doubles = NO_DOUBLES,
  onBeside,
}: {
  /** What the panel's list leaves out (the wide layout: it is in For you). */
  doubles?: ForYouDoubles
  /** How many of For you's cards wait (its own list, opened from one row here). */
  forYouCount?: number
  /** Open a record over the inbox, in its card (the page card's RecordOverlay). Absent: its own card. */
  onOpenRecord?: (record: { type: CardRecordType; id: string; label?: string }) => void
  /** The Inbox panel beside the rail holds the filter and the list: only the item open here (docs/plans/hub-panels.md). */
  covered?: boolean
  /** Bring this card in front (an item opened from the panel while another card is). */
  onBeside?: () => void
}) {
  const all = useInbox(true)
  const s = useMemo(() => ({ ...all, data: withoutDoubles(all.data, doubles) }), [all, doubles])
  const opts = useMemo(() => ({ onOpenRecord, beside: onBeside }), [onOpenRecord, onBeside])
  const opened = inboxOpened(s)
  const pane = opened && (opened.open.kind === 'team_chat' || opened.open.kind === 'mail') ? opened : null

  if (covered) {
    const waiting = s.data?.items.length ?? 0
    return (
      <div className="flex h-full min-h-0" data-inbox-view="" data-inbox-covered="" onKeyDown={(e) => inboxKeyDown(e, s, opts)} tabIndex={-1}>
        {pane ? (
          <InboxPane item={pane} s={s} opts={opts} />
        ) : (
          // Nothing open: a quiet note, the list being the panel's (docs/plans/hub-panels.md, decision 2).
          <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 text-center" data-inbox-none-open="">
            <InboxIcon className="h-7 w-7 text-muted-foreground/50" aria-hidden />
            <p className="text-sm text-muted-foreground">
              {s.data === null ? 'Loading…' : waiting === 0 ? 'Nothing needs you. You’re all caught up.' : 'Open something from the list to see it here.'}
            </p>
            {waiting > 0 && <p className="text-[11px] text-muted-foreground">{INBOX_KEYS_HINT}</p>}
          </div>
        )}
      </div>
    )
  }

  return (
    <div className="flex h-full min-h-0" data-inbox-view="" onKeyDown={(e) => inboxKeyDown(e, s, opts)} tabIndex={-1}>
      <div className={cn('flex min-h-0 flex-col', pane ? 'hidden w-[22rem] shrink-0 md:flex' : 'min-w-0 flex-1')}>
        {/* The page's first row, from the card's corner (#263), its one filter at the right (Liam, 11-24: Recent's kind of filter). */}
        <div className={cn(DETAIL_TAB_ROW, 'justify-end')}>
          <InboxFilterButton s={s} variant="page" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4" role="listbox" aria-label="Inbox" tabIndex={0} data-inbox-list="">
          <InboxList s={s} forYouCount={forYouCount} opts={opts} />
        </div>
        <p className="hidden shrink-0 px-4 pb-2 text-[11px] text-muted-foreground md:block">{INBOX_KEYS_HINT}</p>
      </div>
      {pane && <InboxPane item={pane} s={s} opts={opts} />}
    </div>
  )
}

function HoldMenu({ onPick }: { onPick: (choice: HoldChoice) => void }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" data-inbox-hold="" title="Hold for later (H)" aria-label="Hold for later" className="rounded p-1 text-muted-foreground hover:bg-background hover:text-foreground">
          <Clock className="h-3.5 w-3.5" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-48"
        onCloseAutoFocus={(e) => {
          // The row it was on may have left the list: the keys stay with the list, not nowhere.
          e.preventDefault()
          listOnScreen()?.focus({ preventScroll: true })
        }}
      >
        <p className="px-2 pb-1 pt-0.5 text-xs font-medium text-muted-foreground">Hold until</p>
        {HOLD_CHOICES.map((choice) => (
          <DropdownMenuItem key={choice} data-inbox-hold-option={choice} onSelect={() => onPick(choice)}>
            {holdChoiceLabel(choice)}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
