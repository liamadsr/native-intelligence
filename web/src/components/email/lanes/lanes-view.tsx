'use client'

/**
 * Mail's inbox, under the page's own header and views bar (page "Mail: lanes,
 * snooze and one Send" in the master design file; the look is
 * styles/mail-lanes.css). Needs you is the headline, one row and one button an
 * email, and what was done since the evening. Every other list, a saved view
 * included, is one line an email under quiet headings. email-layout.tsx draws
 * it for the Mail page's inbox and swaps it for the email that is opened.
 *
 * Keys (when Mail has them): 1 to 9 a lane, J K the line, Return opens, E done,
 * Z undo, H snooze, ⌘⇧H back if nobody answers, L another lane, T a task, S star,
 * U unread, ⇧U unsubscribe, / search, ? these. H, L, T, Z, ⇧U and ⌘⇧H work with an
 * email open too. ⌘K lists what can be done, and pressed again it is the app's own search.
 */
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { Archive, ArrowRight, ChevronRight, CircleCheck, Clock, CornerUpLeft, Forward, Keyboard, Mail, MailOpen, MailX, PencilLine, Reply, ReplyAll, Search, ShieldAlert, SquarePen, Star, Undo2, type LucideIcon } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { ViewBoard } from '@/components/views/view-board'
import type { ViewConfig } from '@/components/views/hooks/use-view'
import { OTHER_GROUPS } from '@/lib/email/lanes'
import { groupMail, reshapes, viewMail } from '@/lib/email/lane-view'
import { comingBack, firstName, isAway, lastEvening, lineWords, needsWords, readWords, restLine, senderName, someNames } from '@/lib/email/lane-words'
import { sinceDay } from '@/lib/email/returns'
import { startUnsubscribe } from '@/lib/email/unsubscribe-flow'
import type { UnsubscribeOffer } from '@/lib/email/unsubscribe-offer'
import type { GroupedResults } from '@/lib/views/types'
import { openSearch } from '@/lib/chat/open-search'
import { openTaskComposer } from '@/lib/create/open-create'
import { emailTaskLabel, taskTitleFor } from '@/lib/entities/actions'
import { anotherLayerOwnsKeys, SEQUENCE_MS, useModKeyLabel } from '@/lib/hotkeys'
import { toast } from '@/lib/toast'
import { folderEmpty, folderSays, folderSections } from '@/lib/email/folder-view'
import { MailRow, NeedRow, type RowDo, type RowNote } from './lane-row'
import { MailHints, SNOOZE_HINTS, type MailHint } from './mail-hints'
import type { ThreadKeyActions } from '../email-thread-detail'
import { MailKeys, MailOverlay, MailPicker, type PickItem } from './mail-overlay'
import { FollowUpPicker, SnoozePicker } from './return-picker'
import { threadUrl, type LanesModel, type LaneThread } from './use-lanes'
import { besideMail } from '../mail-folders'
import type { FolderMail } from './use-folder-mail'
import type { MailView } from './use-mail-view'

/** Rows of a group before "N more", and rows drawn at first in a long list. */
const GROUP_ROWS = 3
const PAGE_ROWS = 60
const COMMAND_ICON: Record<string, LucideIcon> = {
  review: PencilLine, open: Mail, reply: Reply, 'reply-all': ReplyAll, forward: Forward, done: Archive, snooze: Clock, task: CircleCheck, move: SquarePen, back: CornerUpLeft,
  star: Star, unread: MailOpen, unsubscribe: MailX, snoozed: Clock, search: Search, new: PencilLine, did: Archive, undo: Undo2, keys: Keyboard,
}

/** A heading and its rows. */
interface Section {
  id: string
  label: string | null
  rows: LaneThread[]
  /** At most this many, until the person asks for the rest. */
  cap?: number
  /** Inside the heading above it. */
  under?: boolean
  /** Only the heading of the groups under it, or more than are drawn; null: not known. */
  count?: number | null
  /** At the end of its heading. */
  say?: string
}

const LIST_KEYS: readonly MailHint[] = [['J K', 'Move'], ['↵', 'Open'], ['E', 'Done'], ['H', 'Snooze']]

export interface LanesViewProps {
  model: LanesModel
  lane: string
  onLane: (id: string) => void
  /** The email opened over this view: the list waits underneath as it was. */
  openId: string | null
  onOpen: (t: LaneThread) => void
  /** The lane's emails in the order drawn (the open email's J and K). */
  onListed: (rows: LaneThread[]) => void
  onSearch: (text: string) => void
  /** A folder, a tag, or what a search found, in place of the lanes. */
  folder: FolderMail
  /** One of several addresses is picked: what was read says so. */
  oneAddress?: boolean
  /** Scheduled draws itself. */
  scheduled: ReactNode
  /** The views bar, over the list (none over Snoozed). */
  bar: ReactNode
  /** What the bar says: its filters, order, groups and what a row shows. */
  config: ViewConfig
  /** The rows of a saved view, or of a filter that looks past the inbox. */
  view: MailView & { fill: (rows: readonly LaneThread[]) => void }
  unreadOnly: boolean
  /** Names for the ids a group is made of (projects). */
  names?: ReadonlyMap<string, string>
  /** Puts the cursor in the header's search. */
  onFind: () => void
  /** The Mail page's own root: whose keys these are. */
  rootRef: RefObject<HTMLElement | null>
  /** The Snoozed list, in place of the lanes. */
  snoozed: boolean
  onFolder: (folder: string) => void
  /** An email that is open leaves: the next one opens. */
  onLeave: (threadId: string) => void
  /** H on an open email nobody answered: it waits longer. False: it isn't one. */
  onWaitLonger?: () => boolean
  /** The snooze times are open, or not any more. */
  onSnoozing?: (on: boolean) => void
  /** What can be done to the open email (email-thread-detail.tsx). */
  threadActions: RefObject<ThreadKeyActions | null>
}

/** A folder's rows say what every row says: View settings are the lanes'. */
const FOLDER_SHOWS: ReadonlySet<string> = new Set(['from_email', 'is_unread', 'is_starred', 'last_message_at'])

/** Cards of a board's column whose subjects are read. */
const BOARD_READ = 30

export function LanesView({ model, lane, onLane, openId, onOpen, onListed, onSearch, folder, scheduled, bar, config, view: savedView, unreadOnly, names, onFind, rootRef, snoozed, onFolder, onLeave, onWaitLonger, onSnoozing, threadActions, oneAddress }: LanesViewProps) {
  const { lanes, threads, fill, tidiedAt } = model
  /** Rows the lanes don't hold stand here: a folder's, or a saved view's. */
  const view = folder.on ? folder : savedView
  const place = folder.on ? folder.place : null
  const outside = snoozed || !!place || !!scheduled
  const elsewhere = !!scheduled && !place
  const [cursor, setCursor] = useState<string | null>(null)
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set())
  const [rows, setRows] = useState(PAGE_ROWS)
  const [over, setOver] = useState<'keys' | 'commands' | 'done' | 'move' | 'snooze' | 'back' | null>(null)
  const [putting, setPutting] = useState<LaneThread | null>(null)
  const scroller = useRef<HTMLDivElement>(null)

  const picked = snoozed ? 'snoozed' : lanes.some((l) => l.id === lane) ? lane : 'needs'
  const waiting = useMemo(() => threads.filter((t) => t.back && !t.back.now).sort((a, b) => Date.parse(a.back!.until) - Date.parse(b.back!.until)), [threads])
  const shaped = !outside && (view.on || reshapes(config))
  const board = shaped && config.layout === 'board'
  const sections = useMemo<Section[]>(() => {
    const read = (rows: LaneThread[]) => (unreadOnly && !snoozed ? rows.filter((t) => t.is_unread) : rows)
    const listed = (all: Section[]) => all.map((g) => ({ ...g, rows: read(g.rows) })).filter((g) => g.rows.length)
    if (snoozed) {
      return listed([
        { id: 'follow_up', label: 'If nobody answers', rows: waiting.filter((t) => t.back!.kind === 'follow_up') },
        { id: 'snooze', label: 'On a date', rows: waiting.filter((t) => t.back!.kind === 'snooze') },
      ])
    }
    if (place) {
      return folderSections(place, folder.rows, unreadOnly ? threads.filter((t) => t.is_unread) : threads, folder.total, !!tidiedAt && new Date(tidiedAt).toDateString() === new Date().toDateString())
    }
    // Scheduled draws itself: no key may act on a line nobody sees.
    if (elsewhere) return []
    const inLane = threads.filter((t) => t.lane === picked)
    if (shaped) {
      const rows = viewMail(read(view.on ? view.rows : inLane), { filters: view.on ? [] : config.filters, ordering: config.ordering })
      const grouping = config.grouping ?? (board ? { field: config.board_group_by ?? 'folder', direction: 'asc' as const } : null)
      if (!grouping) return rows.length ? [{ id: 'all', label: null, rows }] : []
      return groupMail(rows, { ...config, grouping, sub_grouping: board ? null : config.sub_grouping }, names).flatMap((g): Section[] =>
        g.groups
          ? [{ id: g.key, label: g.label, rows: [], count: g.rows.length }, ...g.groups.map((s) => ({ id: `${g.key}/${s.key}`, label: s.label, rows: s.rows, under: true }))]
          : [{ id: g.key, label: g.label, rows: g.rows }])
    }
    if (picked === 'needs') return listed([{ id: 'needs', label: null, rows: inLane }])
    if (picked === 'other') return listed(OTHER_GROUPS.map((g) => ({ ...g, rows: inLane.filter((t) => t.group === g.id), cap: g.id === 'mail' ? 12 : GROUP_ROWS })))
    const waits = (t: LaneThread) => !!t.back && !t.back.now
    return listed([
      { id: 'new', label: 'New', rows: inLane.filter((t) => t.is_unread && !waits(t)) },
      { id: 'waiting', label: 'Waiting on them', rows: threads.filter((t) => waits(t) && t.back!.kind === 'follow_up' && (t.lane === picked || t.home === picked)) },
      { id: 'earlier', label: 'Earlier', rows: inLane.filter((t) => !t.is_unread && !waits(t)) },
      { id: 'already', label: 'Already in Needs you', rows: threads.filter((t) => t.lane === 'needs' && t.home === picked) },
    ])
  }, [snoozed, place, elsewhere, folder.rows, folder.total, tidiedAt, waiting, threads, picked, shaped, board, view.on, view.rows, config, unreadOnly, names])
  /** Each section with the rows drawn of it, and all of them top to bottom. */
  const shown = useMemo(() => {
    // A board draws all its cards; the live subjects are read for the first of each column.
    if (board) return sections.map((g) => ({ ...g, drawn: g.rows }))
    const out: Array<Section & { drawn: LaneThread[] }> = []
    for (const g of sections) {
      const left = rows - out.reduce((n, x) => n + x.drawn.length, 0)
      out.push({ ...g, drawn: g.rows.slice(0, g.cap && !whole.has(g.id) ? Math.min(left, g.cap) : left) })
    }
    return out
  }, [sections, rows, whole, board])
  const drawn = useMemo(() => shown.flatMap((g) => g.drawn), [shown])
  const { fill: fillView } = view
  useEffect(() => {
    const read = board ? shown.flatMap((g) => g.drawn.slice(0, BOARD_READ)) : drawn
    fill(read)
    if (view.on) fillView(read)
  }, [drawn, shown, board, fill, fillView, view.on])

  const listedRef = useRef(onListed)
  listedRef.current = onListed
  useEffect(() => listedRef.current(drawn), [drawn])

  // The line the keys act on: the one last opened or moved to, else the first. One that left gives way to the next.
  const at = Math.max(0, drawn.findIndex((t) => t.provider_thread_id === cursor))
  const current = drawn[at] ?? null
  useEffect(() => {
    if (openId) setCursor(openId)
  }, [openId])
  const goTo = useCallback((t: LaneThread | undefined) => {
    if (!t) return
    setCursor(t.provider_thread_id)
    const line = scroller.current?.querySelector(`[data-lane-row="${CSS.escape(t.provider_thread_id)}"]`)
    line?.scrollIntoView({ block: 'nearest' })
    // Tab goes on from here, and a line focused earlier no longer has Return.
    if (scroller.current?.contains(document.activeElement)) line?.querySelector<HTMLElement>('.ml-row-press')?.focus({ preventScroll: true })
  }, [])
  const pickLane = onLane
  // Another lane or view, from its pill or its key: from the top.
  const standing = `${picked}|${view.on ? view.id : ''}`
  const placeRef = useRef(standing)
  useEffect(() => {
    if (placeRef.current === standing) return
    placeRef.current = standing
    setCursor(null)
    setRows(PAGE_ROWS)
    setWhole(new Set())
    scroller.current?.scrollTo({ top: 0 })
  }, [standing])

  const { done, putOff } = model
  /** The line after it takes over. */
  const stepOff = useCallback((t: LaneThread) => {
    const i = drawn.findIndex((x) => x.provider_thread_id === t.provider_thread_id)
    const next = drawn[i + 1] ?? drawn[i - 1]
    if (t.provider_thread_id === cursor || i === at) setCursor(next?.provider_thread_id ?? null)
  }, [drawn, cursor, at])
  const finish = useCallback((t: LaneThread) => {
    stepOff(t)
    void done(t)
  }, [stepOff, done])
  const leave = (t: LaneThread) => {
    stepOff(t)
    onLeave(t.provider_thread_id)
  }
  const snooze = useCallback((t: LaneThread) => {
    setPutting(t)
    setOver('snooze')
  }, [])
  const snoozeTo = useCallback((t: LaneThread, at: Date) => {
    void putOff(t, { kind: 'snooze', until: at, sooner: true }, () => stepOff(t))
  }, [putOff, stepOff])
  const move = useCallback((t: LaneThread) => {
    setPutting(t)
    setOver('move')
  }, [])

  const unsubscribe = useCallback(async (t: LaneThread) => {
    const res = await fetch(`/api/account/email/threads/${encodeURIComponent(t.provider_thread_id)}${t.account_id ? `?accountId=${encodeURIComponent(t.account_id)}` : ''}`).catch(() => null)
    const offer = res?.ok ? ((await res.json().catch(() => null)) as { unsubscribe?: UnsubscribeOffer | null } | null)?.unsubscribe : null
    if (!offer) return void toast.info(`${senderName(t)} has no unsubscribe link`)
    startUnsubscribe({ threadId: t.provider_thread_id, accountId: t.account_id, offer, archive: () => void done(t), onStale: () => {} })
  }, [done])

  const { notJunk, putBack } = model
  const act = useMemo<RowDo>(() => ({ open: onOpen, done: finish, snooze, snoozeTo, unsubscribe: (t) => void unsubscribe(t), notJunk: (t) => void notJunk([t]), putBack: (t) => void putBack(t) }), [onOpen, finish, snooze, snoozeTo, unsubscribe, notJunk, putBack])

  const makeTask = (t: LaneThread) =>
    openTaskComposer({ type: 'email_thread', id: t.id, title: taskTitleFor(emailTaskLabel(t.subject ?? t.ask ?? null, { name: t.from_name ?? '', email: t.from_email ?? '' })) })

  /** The lanes' row, else the saved view's own. */
  const held = (id: string) => [threads, view.rows].flatMap((all) => all.find((x) => x.provider_thread_id === id) ?? [])[0] ?? null

  // Keys: Mail's own listener has the rest (email-layout.tsx).
  const onKeyRef = useRef<(e: KeyboardEvent) => boolean>(() => false)
  onKeyRef.current = (e) => {
    const t = openId ? held(openId) : current
    if (/^[1-9]$/.test(e.key)) {
      const to = lanes[Number(e.key) - 1]
      if (!to || openId) return false
      if (outside) onFolder('inbox')
      pickLane(to.id)
      return true
    }
    if (e.key === '?') return setOver('keys'), true
    if (e.key === 'z') return model.undoLast(), true
    if (!t) return false
    if (!openId) {
      if (e.key === 'j' || e.key === 'ArrowDown') return goTo(drawn[cursor === null && at === 0 && e.key === 'j' ? 1 : at + 1]), true
      if (e.key === 'k' || e.key === 'ArrowUp') return goTo(drawn[at - 1]), true
      if (e.key === 'Enter') return onOpen(t), true
      // Held down, it is still one email.
      if (e.key === 'e' && !isAway(t)) return e.repeat || finish(t), true
      if (e.key === 'u') return void model.flag(t, 'read'), true
      if (e.key === 's') return void model.flag(t, 'star'), true
    }
    if (e.key === 'h' && !isAway(t)) return (openId && onWaitLonger?.()) || snooze(t), true
    if (e.key === 'l' && !isAway(t)) return move(t), true
    if (e.key === 't') return makeTask(t), true
    if (e.key === 'U' && e.shiftKey && (openId || !isAway(t))) return void unsubscribe(t), true
    return false
  }
  // ⌘⇧H: back if nobody answers what the person sent last. In a reply being written, it is the reply's own.
  const bring = useRef<() => boolean>(() => false)
  bring.current = () => {
    const t = openId ? threads.find((x) => x.provider_thread_id === openId) : current
    if (!t || isAway(t) || (document.activeElement as HTMLElement | null)?.closest('[data-email-composer]')) return false
    if (!t.to) toast.info('That’s for an email you sent last. Press H to snooze this one.')
    else {
      setPutting(t)
      setOver('back')
    }
    return true
  }
  // ⌘K: what can be done here. From a reply being written it is the app's search, as anywhere.
  const commandsOn = useRef<() => boolean>(() => false)
  commandsOn.current = () => {
    if (over || (document.activeElement as HTMLElement | null)?.closest('[data-email-composer], input, textarea')) return false
    setPutting(openId ? held(openId) : current)
    setOver('commands')
    return true
  }
  const folderRef = useRef(onFolder)
  folderRef.current = onFolder
  const afterG = useRef(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const frame = rootRef.current?.closest('[data-chat-card], [data-chat-card-fullscreen]') ?? rootRef.current
      const mine = e.target instanceof Node && (frame?.contains(e.target) || besideMail(e.target))
      if (e.defaultPrevented || !mine || anotherLayerOwnsKeys(e)) return
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && !e.altKey && e.key.toLowerCase() === 'h' && bring.current()) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && !e.repeat && e.key.toLowerCase() === 'k' && commandsOn.current()) {
        e.preventDefault()
        e.stopPropagation()
        return
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target instanceof Element ? e.target : null
      if (el?.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"]')) return
      if (e.key === 'g') {
        afterG.current = Date.now()
        return
      }
      // The second key of "G then…" is a page's.
      if (Date.now() - afterG.current < SEQUENCE_MS) {
        afterG.current = 0
        if (e.key !== 's') return
        e.preventDefault()
        e.stopPropagation()
        return folderRef.current('snoozed')
      }
      // Return on a button presses that button, a line included.
      if (e.key === 'Enter' && el?.closest('button, a')) return
      if (!onKeyRef.current(e)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [rootRef])

  useEffect(() => {
    const root = rootRef.current
    const about = (then: (t: LaneThread) => void) => () => {
      const t = threads.find((x) => x.provider_thread_id === openId)
      if (t) then(t)
    }
    const toSnooze = about(snooze)
    const toMove = about(move)
    root?.addEventListener('ni:mail-snooze', toSnooze)
    root?.addEventListener('ni:mail-move', toMove)
    return () => {
      root?.removeEventListener('ni:mail-snooze', toSnooze)
      root?.removeEventListener('ni:mail-move', toMove)
    }
  }, [rootRef, threads, openId, snooze, move])

  const endSearch = () => onSearch('')

  const doneThreads = useMemo(() => threads.filter((t) => t.tidied), [threads])
  const batch = doneThreads[0]?.tidied ?? null
  const now = new Date()
  const others = threads.filter((t) => !isAway(t) && lanes.some((l) => l.id === t.lane && l.id !== 'needs')).length
  const junked = useMemo(() => threads.filter((t) => t.group === 'junk' && t.folder === 'spam' && Date.parse(t.last_message_at ?? '') >= lastEvening().getTime()), [threads])
  // Before 6 PM, what was done since the evening before; else, and for a tidy older than that, since yesterday.
  const since = now.getHours() < 18 && !(model.tidiedAt && Date.parse(model.tidiedAt) < lastEvening(now).getTime()) ? '6 PM' : 'yesterday'
  const did = [
    ...(batch ? [{ id: 'tidy', Icon: Archive, what: `Archived ${doneThreads.length} ${doneThreads.length === 1 ? 'receipt or update' : 'receipts and updates'}`, rows: doneThreads, undo: () => void model.undoTidy(batch) }] : []),
    ...(junked.length ? [{ id: 'junk', Icon: ShieldAlert, what: `Moved ${junked.length} junk ${junked.length === 1 ? 'email' : 'emails'} to Spam`, rows: junked, undo: () => void notJunk(junked) }] : []),
  ]
  const snoozing = over === 'snooze'
  useEffect(() => onSnoozing?.(snoozing), [onSnoozing, snoozing])
  const moving = over === 'move' ? putting : null
  /** Its Snooze button when it is open, else its line. */
  const near = () => document.querySelector('.mo [data-mail-snooze]') ?? (putting && document.querySelector(`[data-lane-row="${CSS.escape(putting.provider_thread_id)}"]`))
  const nothing = model.ready && threads.length === 0 && !view.on && !outside
  const needs = !outside && !shaped && picked === 'needs'
  const ready = view.on ? !view.loading || view.rows.length > 0 : model.ready
  const failed = view.on ? !!view.failed : model.failed

  const [find, bringKeys] = [useModKeyLabel('K'), useModKeyLabel('⇧H')]
  const commands = (): PickItem[] => {
    // The email it opened on: a list that moves underneath doesn't change what Done is about.
    const t = putting && held(putting.provider_thread_id)
    const open = openId ? threadActions.current : null
    const list: PickItem[] = []
    const add = (id: string, label: string, hint: string | undefined, onPick: () => void) => list.push({ id, label, hint, keyed: true, Icon: COMMAND_ICON[id] ?? ArrowRight, onPick })
    if (open?.canReview?.()) add('review', 'Review the reply', '↵', () => void open.review?.())
    else if (t && !openId) add('open', t.held ? 'Review the reply' : 'Open the email', '↵', () => onOpen(t))
    if (open?.canReply?.()) {
      add('reply', 'Reply', 'R', open.reply)
      add('reply-all', 'Reply all', 'A', open.replyAll)
      add('forward', 'Forward', 'F', open.forward)
    }
    if (t && !isAway(t)) {
      // Open on one nobody answered, E stops waiting and H waits longer.
      const waits = !!open && !!t.back?.now && t.back.kind === 'follow_up'
      add('done', 'Done', waits ? undefined : 'E', () => (open ? open.archive() : finish(t)))
      if (waits) add('wait', 'Wait longer', 'H', () => void onWaitLonger?.())
      add('snooze', 'Snooze', waits ? undefined : 'H', () => snooze(t))
    }
    if (t) add('task', 'Make a task', 'T', () => makeTask(t))
    if (t && !isAway(t)) {
      add('move', 'Move to another lane', 'L', () => move(t))
      if (t.to) add('back', 'Bring back if no answer', bringKeys, () => { setPutting(t); setOver('back') })
    }
    if (t && !openId) {
      add('star', t.is_starred ? 'Unstar' : 'Star', 'S', () => void model.flag(t, 'star'))
      add('unread', t.is_unread ? 'Mark read' : 'Mark unread', 'U', () => void model.flag(t, 'read'))
    }
    if (t && !isAway(t) && t.group === 'newsletters') add('unsubscribe', 'Unsubscribe', '⇧U', () => void unsubscribe(t))
    if (!snoozed || place) add('snoozed', 'Go to Snoozed', 'G S', () => onFolder('snoozed'))
    if (!openId) {
      lanes.forEach((l, i) => (outside || l.id !== picked) && add(`lane-${l.id}`, `Go to ${l.name}`, i < 9 ? String(i + 1) : undefined, () => {
        if (outside) onFolder('inbox')
        endSearch()
        pickLane(l.id)
      }))
      add('search', 'Search mail', '/', onFind)
    }
    add('new', 'New email', 'C', () => document.dispatchEvent(new Event('open-create-email')))
    if (did.length) add('did', 'See what’s done', undefined, () => setOver('done'))
    add('undo', 'Undo', 'Z', () => model.undoLast())
    add('keys', 'Mail keys', '?', () => setOver('keys'))
    list.push({ id: 'everything', label: 'Search everything', hint: find, keyed: true, Icon: Search, always: true, onPick: searchAll })
    return list
  }
  // The app's own palette, once this one is gone.
  const searchAll = () => {
    setOver(null)
    requestAnimationFrame(() => requestAnimationFrame(() => openSearch()))
  }

  const shows = useMemo(() => new Set(config.display_properties), [config.display_properties])
  /** What a row says beside its subject, where that isn't its first words. */
  const beside = (t: LaneThread) => (t.back?.now && t.back.kind === 'follow_up' ? `No answer since ${sinceDay(t.last_message_at)}` : undefined)
  /** Where it waits, and the one thing its folder is for. */
  const noteOf = (t: LaneThread): RowNote | undefined => {
    if (!place) return undefined
    const back = !!t.back?.now && t.back.kind === 'follow_up'
    const inNeeds = t.lane === 'needs'
    if (place.kind !== 'folder') return inNeeds ? { chip: { words: 'In Needs you', tone: 'line' } } : {}
    switch (place.id) {
      case 'sent': return inNeeds ? { chip: { words: 'In Needs you', tone: back ? 'amber' : 'line' } } : {}
      case 'review': return { chip: back ? { words: 'Follow-up', tone: 'line', Icon: Reply } : null, button: { words: 'Review', strong: true, act: 'open' } }
      case 'archive': return t.back ? {} : { button: { words: 'Move to inbox', act: 'putBack' } }
      case 'trash': return { button: { words: 'Put back', act: 'putBack' } }
      case 'spam': return { button: { words: 'Not junk', act: 'notJunk' } }
      default: return {}
    }
  }
  const row = (t: LaneThread) =>
    needs ? (
      <NeedRow key={t.id} thread={t} current={t === current} act={act} />
    ) : (
      <MailRow key={t.id} thread={t} current={t === current} act={act} shows={place ? FOLDER_SHOWS : shows} place={snoozed ? 'snoozed' : 'lane'} words={beside(t)} note={noteOf(t)} />
    )
  const total = sections.reduce((n, g) => n + g.rows.length, 0)
  /** Shows its first few until it is opened. */
  const folds = (g: Section) => !!g.cap && !whole.has(g.id)
  const below = shown.reduce((n, g) => n + (folds(g) ? 0 : g.rows.length - g.drawn.length), 0)
  const lanesUpTo = Math.min(9, lanes.length)
  const hints: readonly MailHint[] = place?.id === 'review' && place.kind === 'folder'
    ? [['J K', 'Move'], ['↵', 'Review'], ['mod+K', 'Everything else']]
    : place
    // Done and Snooze are for what is in the inbox: only said where a line can take them.
    ? [...(current && isAway(current) ? LIST_KEYS.slice(0, 2) : LIST_KEYS), ['mod+K', 'Everything else']]
    : snoozed
    ? [['J K', 'Move'], ['↵', 'Open'], ['H', 'Change the day'], ['E', 'Done']]
    : needs && model.ready && !drawn.length
      ? [...lanes.slice(1, 4).map((l, i): MailHint => [String(i + 2), l.name]), ['C', 'New email'], ['G H', 'Home']]
      : [...LIST_KEYS, [`1 to ${lanesUpTo}`, 'Lanes'], ['mod+K', 'Everything else']]

  // What is dropped in another column: only what one press in the list could do.
  const moveOnBoard = (ids: string[], _from: string, to: string) => {
    const field = config.grouping?.field ?? config.board_group_by ?? 'folder'
    for (const t of drawn.filter((x) => ids.includes(x.id))) {
      if (field === 'is_unread' && !!t.is_unread !== (to === 'true')) void model.flag(t, 'read')
      else if (field === 'is_starred' && !!t.is_starred !== (to === 'true')) void model.flag(t, 'star')
      else if (field === 'folder' && to === 'archive' && !isAway(t)) finish(t)
      else if (!['is_unread', 'is_starred'].includes(field)) toast.info('Dragging can’t change that')
    }
  }

  const says = place && folderSays(place)
  const noRows = place ? (
    <div className="ml-empty ml-empty-small">
      <h2>{folderEmpty(place, unreadOnly)}</h2>
      {says && <p>{says}</p>}
    </div>
  ) : needs ? (
    <div className="ml-empty">
      <AgentOrb state="resting" size={104} watched={!openId} />
      <h2>Nothing needs you</h2>
      {restLine(others, doneThreads.length) && <p>{restLine(others, doneThreads.length)}</p>}
    </div>
  ) : (
    <div className="ml-empty ml-empty-small">
      <h2>{snoozed ? 'Nothing is snoozed' : shaped || unreadOnly ? 'No email fits' : 'Nothing here'}</h2>
      {snoozed && <p>Press H on an email to put it off until the day you need it.</p>}
    </div>
  )

  return (
    <div className="ml" data-mail-lanes="" data-under={openId ? '' : undefined} hidden={!!openId}>
      {outside ? null : bar}
      {elsewhere ? scheduled : nothing ? (
        <div className="ml-scroll">
          <div className="ml-empty ml-empty-small">
            <h2>No email yet</h2>
            <p>What comes in shows here, sorted.</p>
          </div>
        </div>
      ) : board && ready && drawn.length > 0 ? (
        <div className="min-h-0 flex-1 overflow-hidden" data-mail-board="">
          <ViewBoard
            entityType="email_thread"
            data={shown.map((g): GroupedResults => ({ key: g.id, label: g.label ?? '', items: g.rows.map((t) => ({ ...t, from_name: senderName(t) })) }))}
            loading={false}
            config={config}
            selectedItemId={null}
            onItemSelect={(id) => {
              const t = drawn.find((x) => x.id === id)
              if (t) onOpen(t)
            }}
            onMoveItem={moveOnBoard}
          />
        </div>
      ) : (
        <div ref={scroller} className="ml-scroll" data-folder={place ? '' : undefined} data-mail-list={place ? (place.kind === 'folder' ? place.id : place.kind) : snoozed ? 'snoozed' : shaped ? 'view' : picked}>
          {needs && (model.reading || drawn.length > 0) && (
            <div className="ml-top" role={model.reading ? 'status' : undefined}>
              <AgentOrb state={model.reading ? 'working' : 'resting'} size={40} watched={!openId} />
              <div>
                <h2>{model.reading ? `Reading ${model.reading.total} emails` : needsWords(drawn.length === total ? drawn.length : total)}</h2>
                <p>{model.reading ? `${model.reading.done} read, ${total === 1 ? '1 needs' : `${total} need`} you so far` : readWords(threads, undefined, oneAddress)}</p>
              </div>
            </div>
          )}
          {!ready ? (
            failed ? (
              <p className="ml-note">
                Your mail didn’t load.{' '}
                <button type="button" onClick={() => (view.on ? view.retry?.() : void model.reload())}>Try again</button>
              </p>
            ) : (
              <div className="ml-list" aria-hidden>
                {[52, 40, 60].map((w) => (
                  <div key={w} className="ml-row ml-row-wait">
                    <span className="ml-av ml-av-small" />
                    <span className="ml-name"><span className="ml-wait" style={{ width: 96 }} /></span>
                    <span className="ml-wait" style={{ width: `${w}%` }} />
                  </div>
                ))}
              </div>
            )
          ) : drawn.length === 0 && !sections.length ? (
            noRows
          ) : (
            shown.map((g, i) => {
              // Its rows are further down than what is drawn: so is its name.
              if (g.rows.length && !g.drawn.length) return null
              const tidied = g.id === 'updates' ? g.rows.filter((t) => t.tidied).length : 0
              return (
                <section key={g.id} aria-label={g.label ?? undefined}>
                  {g.label && (
                    <h3 className="ml-h" data-first={i === 0 ? '' : undefined} data-under-heading={g.under ? '' : undefined}>
                      {g.label}
                      {g.count !== null && <span className="ml-h-count">{g.count ?? g.rows.length}</span>}
                      {g.say && <span className="ml-h-end ml-h-say">{g.say}</span>}
                      {tidied > 0 && !shaped && (
                        <span className="ml-h-end">
                          <span className="ml-chip ml-chip-line"><Archive aria-hidden />{tidied === g.rows.length ? 'Archived' : `${tidied} archived`}</span>
                          {batch && <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={() => void model.undoTidy(batch)}>Undo</button>}
                        </span>
                      )}
                      {g.id === 'junk' && !shaped && <span className="ml-h-end ml-h-say">In Spam for 30 days</span>}
                    </h3>
                  )}
                  {g.drawn.length > 0 && <div role="list" className="ml-list">{g.drawn.map(row)}</div>}
                  {folds(g) && g.rows.length > g.drawn.length && (
                    <button type="button" className="ml-more" onClick={() => setWhole((w) => new Set(w).add(g.id))}>
                      {g.rows.length - g.drawn.length} more
                    </button>
                  )}
                </section>
              )
            })
          )}
          {ready && below > 0 && (
            <button type="button" className="ml-more" onClick={() => setRows((n) => n + PAGE_ROWS)}>{below} more</button>
          )}
          {view.on && ready && view.capped && below === 0 && <p className="ml-note">These are the first 500. A filter shows the rest.</p>}
          {view.on && ready && view.more && below === 0 && (
            <button type="button" className="ml-more" onClick={() => { setRows((n) => n + PAGE_ROWS); view.more?.() }}>Show more</button>
          )}
          {needs && ready && drawn.length > 0 && did.length > 0 && (
            <section aria-label="Done" className="ml-did">
              <h3 className="ml-h">
                Done since {since}
                <span className="ml-h-end"><button type="button" className="ml-btn ml-btn-quiet ml-btn-small" onClick={() => setOver('done')}>See everything</button></span>
              </h3>
              <ul className="ml-list">
                {did.map(({ id, Icon, what, rows: them, undo }) => (
                  <li key={id} className="ml-done">
                    <Icon aria-hidden />
                    <span>{what}</span>
                    <span className="ml-words">{someNames(them)}</span>
                    <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" aria-label={`Undo: ${what}`} onClick={undo}>Undo</button>
                  </li>
                ))}
              </ul>
              <button type="button" className="ml-did-phone" onClick={() => setOver('done')}>
                <Archive aria-hidden />
                <span>Done since {since}: {doneThreads.length + junked.length} {doneThreads.length + junked.length === 1 ? 'thing' : 'things'}</span>
                <ChevronRight aria-hidden />
              </button>
            </section>
          )}
          {needs && ready && !drawn.length && waiting.length > 0 && (
            <section aria-label="Coming back" className="ml-back">
              <h3 className="ml-h">Coming back</h3>
              <div role="list" className="ml-list">
                {waiting.slice(0, 3).map((t) => (
                  <MailRow key={t.id} thread={t} current={false} act={act} shows={shows} place="snoozed" words={t.back!.kind === 'follow_up' ? `If ${firstName(t)} hasn’t answered` : (t.ask ?? undefined)} />
                ))}
              </div>
              <span className="sr-only">{comingBack(waiting)}</span>
            </section>
          )}
          {says && ready && drawn.length > 0 && <p className="ml-say">{says}</p>}
          {snoozed && drawn.length > 0 && <p className="ml-say">Each one goes back to Needs you on its day. If the person writes first, it comes back then.</p>}
        </div>
      )}
      {!nothing && !elsewhere && <MailHints hints={snoozing ? SNOOZE_HINTS : hints} />}

      {over === 'snooze' && putting && (
        <SnoozePicker
          who={firstName(putting)}
          ask={putting.ask}
          near={near}
          onClose={() => setOver(null)}
          onPick={(until, sooner) => void putOff(putting, { kind: 'snooze', until, sooner }, () => leave(putting))}
        />
      )}
      {over === 'back' && putting && (
        <FollowUpPicker
          days={model.followUpDays ?? 3}
          on={!!putting.back}
          near={near}
          onClose={() => setOver(null)}
          onPick={(until, always) => void putOff(putting, until && (always ? { kind: 'snooze', until, sooner: false } : { kind: 'follow_up', until }), () => leave(putting))}
        />
      )}
      {over === 'commands' && (
        <MailPicker
          label="What do you want to do?"
          placeholder="What do you want to do?"
          items={commands()}
          onClose={() => setOver(null)}
          onKey={(e) => {
            if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== 'k') return false
            if (!e.repeat) searchAll()
            return true
          }}
        />
      )}
      {over === 'keys' && <MailKeys onClose={() => setOver(null)} />}
      {over === 'done' && did.length > 0 && (
        <MailOverlay label="What’s done" onClose={() => setOver(null)} className="ml-over-pad">
          <h2 className="ml-over-title">Done since {since}</h2>
          {did.map(({ id, what, rows: them, undo }) => (
            <Fragment key={id}>
              <div className="ml-did-head">
                <span>{what}</span>
                <button
                  type="button"
                  className="ml-btn ml-btn-small"
                  aria-label={`Undo: ${what}`}
                  onClick={() => {
                    setOver(null)
                    undo()
                  }}
                >
                  Undo
                </button>
              </div>
              <ul className="ml-did-list">
                {them.map((t) => (
                  <li key={t.id}>
                    <b>{senderName(t)}</b>
                    <span>{lineWords({ ...t, ask: null })?.main}</span>
                  </li>
                ))}
              </ul>
            </Fragment>
          ))}
        </MailOverlay>
      )}
      {moving && (
        <MailPicker
          label="Move to another lane"
          placeholder="Move to a lane"
          onClose={() => setOver(null)}
          items={lanes.filter((l) => l.id !== 'needs' && l.id !== moving.lane).map((l) => ({ id: l.id, label: l.name, onPick: () => void model.move(moving, l) }))}
        />
      )}
    </div>
  )
}
