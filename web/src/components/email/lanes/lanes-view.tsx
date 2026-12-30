'use client'

/**
 * Mail's inbox: lanes along the top, one line for each email, and nothing else
 * (page "Mail: lanes, snooze and one Send" in the master design file; the look
 * is styles/mail-lanes.css). email-layout.tsx draws it for the Mail page's
 * inbox and swaps it for the email that is opened: never both.
 *
 * Keys (when Mail has them): 1 to 9 a lane, J K the line, Return opens, E done,
 * Z undo, H snooze, ⌘⇧H back if nobody answers, L another lane, T a task, S star, U unread, / search, ? these.
 * H, L, T, Z and ⌘⇧H work with an email open too. ⌘K lists what can be done, and pressed again it is the app's own search.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode, type RefObject } from 'react'
import { ArrowLeft, Search, SquarePen, X } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { toggleColumn } from '@/app/account/(dashboard)/side-panels/side-panel-store'
import { OTHER_GROUPS } from '@/lib/email/lanes'
import { comingBack, firstName, isAway, restLine, senderName } from '@/lib/email/lane-words'
import { startUnsubscribe } from '@/lib/email/unsubscribe-flow'
import type { UnsubscribeOffer } from '@/lib/email/unsubscribe-offer'
import { openSearch } from '@/lib/chat/open-search'
import { openTaskComposer } from '@/lib/create/open-create'
import { emailTaskLabel, taskTitleFor } from '@/lib/entities/actions'
import { anotherLayerOwnsKeys, SEQUENCE_MS, useModKeyLabel } from '@/lib/hotkeys'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { LaneRow } from './lane-row'
import type { ThreadKeyActions } from '../email-thread-detail'
import { MailKeys, MailOverlay, MailPicker, type PickItem } from './mail-overlay'
import { FollowUpPicker, SnoozePicker } from './return-picker'
import { threadUrl, type LanesModel, type LaneThread } from './use-lanes'

/** Rows of a group before "N more", and rows drawn at first in a long lane. */
const GROUP_ROWS = 3
const PAGE_ROWS = 60

export interface LanesViewProps {
  model: LanesModel
  lane: string
  onLane: (id: string) => void
  /** The email opened over this view: the list waits underneath as it was. */
  openId: string | null
  onOpen: (t: LaneThread) => void
  /** The lane's emails in the order drawn (the open email's J and K). */
  onListed: (rows: LaneThread[]) => void
  search: string
  onSearch: (text: string) => void
  /** What a search found, in place of the lanes. */
  results: ReactNode
  /** The Mail page's own root: whose keys these are. */
  rootRef: RefObject<HTMLElement | null>
  /** Beside the chat closed: the orb opens it. */
  chatButton: boolean
  /** The Snoozed list, in place of the lanes. */
  snoozed: boolean
  onFolder: (folder: string) => void
  /** An email that is open leaves: the next one opens. */
  onLeave: (threadId: string) => void
  /** What can be done to the open email (email-thread-detail.tsx). */
  threadActions: RefObject<ThreadKeyActions | null>
  /** Shown where there is no mail at all. */
  empty: ReactNode
}

export function LanesView({ model, lane, onLane, openId, onOpen, onListed, search, onSearch, results, rootRef, chatButton, snoozed, onFolder, onLeave, threadActions, empty }: LanesViewProps) {
  const { lanes, threads, fill } = model
  const [cursor, setCursor] = useState<string | null>(null)
  const [whole, setWhole] = useState<ReadonlySet<string>>(new Set())
  const [rows, setRows] = useState(PAGE_ROWS)
  const [over, setOver] = useState<'keys' | 'commands' | 'done' | 'move' | 'snooze' | 'back' | null>(null)
  const [putting, setPutting] = useState<LaneThread | null>(null)
  const [searching, setSearching] = useState(!!search)
  const scroller = useRef<HTMLDivElement>(null)

  const picked = snoozed ? 'snoozed' : lanes.some((l) => l.id === lane) ? lane : 'needs'
  const waiting = useMemo(() => threads.filter((t) => t.back && !t.back.now).sort((a, b) => Date.parse(a.back!.until) - Date.parse(b.back!.until)), [threads])
  const inLane = useMemo(() => (snoozed ? waiting : threads.filter((t) => t.lane === picked)), [threads, waiting, snoozed, picked])
  const groups = useMemo(
    () => (picked === 'other' ? OTHER_GROUPS.map((g) => ({ ...g, rows: inLane.filter((t) => t.group === g.id) })).filter((g) => g.rows.length) : null),
    [picked, inLane],
  )
  /** What is drawn, top to bottom. */
  const drawn = useMemo(() => {
    if (!groups) return inLane.slice(0, rows)
    return groups.flatMap((g) => g.rows.slice(0, whole.has(g.id) ? rows : g.id === 'mail' ? 12 : GROUP_ROWS))
  }, [groups, inLane, rows, whole])
  useEffect(() => fill(drawn), [drawn, fill])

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
  const pickLane = useCallback((id: string) => {
    onLane(id)
    setCursor(null)
    setRows(PAGE_ROWS)
    scroller.current?.scrollTo({ top: 0 })
  }, [onLane])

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
  const move = (t: LaneThread) => {
    setPutting(t)
    setOver('move')
  }

  const unsubscribe = useCallback(async (t: LaneThread) => {
    const res = await fetch(`/api/account/email/threads/${encodeURIComponent(t.provider_thread_id)}${t.account_id ? `?accountId=${encodeURIComponent(t.account_id)}` : ''}`).catch(() => null)
    const offer = res?.ok ? ((await res.json().catch(() => null)) as { unsubscribe?: UnsubscribeOffer | null } | null)?.unsubscribe : null
    if (!offer) return void toast.info(`${senderName(t)} has no unsubscribe link`)
    startUnsubscribe({ threadId: t.provider_thread_id, accountId: t.account_id, offer, archive: () => void done(t), onStale: () => {} })
  }, [done])

  const makeTask = (t: LaneThread) =>
    openTaskComposer({ type: 'email_thread', id: t.id, title: taskTitleFor(emailTaskLabel(t.subject ?? t.ask ?? null, { name: t.from_name ?? '', email: t.from_email ?? '' })) })

  // Keys: Mail's own listener has the rest (email-layout.tsx).
  const act = useRef<(e: KeyboardEvent) => boolean>(() => false)
  act.current = (e) => {
    const t = openId ? (threads.find((x) => x.provider_thread_id === openId) ?? null) : current
    if (/^[1-9]$/.test(e.key)) {
      const to = lanes[Number(e.key) - 1]
      if (!to || openId || search) return false
      if (snoozed) onFolder('inbox')
      pickLane(to.id)
      return true
    }
    if (e.key === '?') return setOver('keys'), true
    if (e.key === 'z') return model.undoLast(), true
    // What a search found is on screen, not the lanes: no key acts on a line nobody sees.
    if (!t || (search && !openId)) return false
    if (!openId) {
      if (e.key === 'j' || e.key === 'ArrowDown') return goTo(drawn[cursor === null && at === 0 && e.key === 'j' ? 1 : at + 1]), true
      if (e.key === 'k' || e.key === 'ArrowUp') return goTo(drawn[at - 1]), true
      if (e.key === 'Enter') return onOpen(t), true
      // Held down, it is still one email.
      if (e.key === 'e' && !isAway(t)) return e.repeat || finish(t), true
      if (e.key === 'u') return void model.flag(t, 'read'), true
      if (e.key === 's') return void model.flag(t, 'star'), true
    }
    if (e.key === 'h' && !isAway(t)) return snooze(t), true
    if (e.key === 'l' && !isAway(t)) return move(t), true
    if (e.key === 't') return makeTask(t), true
    return false
  }
  // ⌘⇧H: back if nobody answers what the person sent last. In a reply being written, it is the reply's own.
  const bring = useRef<() => boolean>(() => false)
  bring.current = () => {
    const t = openId ? threads.find((x) => x.provider_thread_id === openId) : search ? null : current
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
    setPutting(openId ? (threads.find((x) => x.provider_thread_id === openId) ?? null) : search ? null : current)
    setOver('commands')
    return true
  }
  const folderRef = useRef(onFolder)
  folderRef.current = onFolder
  const afterG = useRef(0)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const frame = rootRef.current?.closest('[data-chat-card], [data-chat-card-fullscreen]') ?? rootRef.current
      const mine = e.target instanceof Node && (frame?.contains(e.target) || e.target === document.body)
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
      if (!act.current(e)) return
      e.preventDefault()
      e.stopPropagation()
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [rootRef])

  useEffect(() => {
    const root = rootRef.current
    const open = () => {
      const t = threads.find((x) => x.provider_thread_id === openId)
      if (t) snooze(t)
    }
    root?.addEventListener('ni:mail-snooze', open)
    return () => root?.removeEventListener('ni:mail-snooze', open)
  }, [rootRef, threads, openId, snooze])

  // `/` and the button: the lanes give way to a field.
  const fieldRef = useRef<HTMLInputElement>(null)
  useEffect(() => {
    const open = () => {
      setSearching(true)
      requestAnimationFrame(() => fieldRef.current?.focus())
    }
    const root = rootRef.current
    root?.addEventListener('ni:mail-search', open)
    return () => root?.removeEventListener('ni:mail-search', open)
  }, [rootRef])
  const endSearch = () => {
    setSearching(false)
    onSearch('')
  }

  const doneThreads = useMemo(() => threads.filter((t) => t.tidied), [threads])
  const batch = doneThreads[0]?.tidied ?? null
  const others = threads.filter((t) => !isAway(t) && lanes.some((l) => l.id === t.lane && l.id !== 'needs')).length
  const rest = picked === 'needs' && !search ? restLine(others, doneThreads.length) : null
  const moving = over === 'move' ? putting : null
  const comes = picked === 'needs' && !drawn.length ? comingBack(waiting) : null
  const nothing = model.ready && threads.length === 0

  const [find, bringKeys] = [useModKeyLabel('K'), useModKeyLabel('⇧H')]
  const commands = (): PickItem[] => {
    // The email it opened on: a list that moves underneath doesn't change what Done is about.
    const t = putting && (threads.find((x) => x.provider_thread_id === putting.provider_thread_id) ?? null)
    const open = openId ? threadActions.current : null
    const list: PickItem[] = []
    const add = (id: string, label: string, hint: string | undefined, onPick: () => void) => list.push({ id, label, hint, onPick })
    if (open?.canReview?.()) add('review', 'Review the reply', '↵', () => void open.review?.())
    else if (t && !openId) add('open', t.held ? 'Review the reply' : 'Open the email', '↵', () => onOpen(t))
    if (open?.canReply?.()) {
      add('reply', 'Reply', 'R', open.reply)
      add('reply-all', 'Reply all', 'A', open.replyAll)
      add('forward', 'Forward', 'F', open.forward)
    }
    if (t && !isAway(t)) {
      add('done', 'Done', 'E', () => (open ? open.archive() : finish(t)))
      add('snooze', 'Snooze', 'H', () => snooze(t))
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
    if (!snoozed) add('snoozed', 'Go to Snoozed', 'G S', () => onFolder('snoozed'))
    if (!openId) {
      lanes.forEach((l, i) => (snoozed || l.id !== picked) && add(`lane-${l.id}`, `Go to ${l.name}`, i < 9 ? String(i + 1) : undefined, () => {
        if (snoozed) onFolder('inbox')
        endSearch()
        pickLane(l.id)
      }))
      add('search', 'Search mail', '/', () => rootRef.current?.dispatchEvent(new Event('ni:mail-search')))
    }
    add('new', 'New email', 'C', () => document.dispatchEvent(new Event('open-create-email')))
    if (batch) add('did', 'See what’s done', undefined, () => setOver('done'))
    add('undo', 'Undo', 'Z', () => model.undoLast())
    add('keys', 'Mail keys', '?', () => setOver('keys'))
    list.push({ id: 'everything', label: 'Search everything', hint: find, always: true, onPick: searchAll })
    return list
  }
  // The app's own palette, once this one is gone.
  const searchAll = () => {
    setOver(null)
    requestAnimationFrame(() => requestAnimationFrame(() => openSearch()))
  }

  const row = (t: LaneThread) => (
    <LaneRow
      key={t.id}
      thread={t}
      current={t === current}
      onOpen={onOpen}
      onDone={finish}
      onSnooze={snooze}
      waiting={snoozed}
      onUnsubscribe={t.group === 'newsletters' ? unsubscribe : undefined}
    />
  )

  return (
    <div className="ml" data-mail-lanes="" data-under={openId ? '' : undefined} hidden={!!openId}>
      <header className="ml-bar" data-mail-bar="" data-tauri-drag-region="">
        {searching ? (
          <div className="ml-search">
            <button type="button" className="ml-icon" aria-label="Back to the lanes" onClick={endSearch}>
              <ArrowLeft aria-hidden />
            </button>
            <input
              ref={fieldRef}
              autoFocus
              value={search}
              placeholder="Search mail"
              aria-label="Search mail"
              onChange={(e) => onSearch(e.target.value)}
              onKeyDown={(e) => {
                if (e.key !== 'Escape') return
                e.preventDefault()
                e.stopPropagation()
                endSearch()
              }}
            />
            {search && (
              <button type="button" className="ml-icon" aria-label="Clear the search" onClick={() => onSearch('')}>
                <X aria-hidden />
              </button>
            )}
          </div>
        ) : (
          <>
            {snoozed ? (
              <div className="ml-place">
                <button type="button" className="ml-icon" aria-label="Back to the inbox" onClick={() => onFolder('inbox')}>
                  <ArrowLeft aria-hidden />
                </button>
                <h1>Snoozed</h1>
              </div>
            ) : (
            <div role="tablist" aria-label="Lanes" className="ml-lanes">
              {lanes.map((l) => (
                <button key={l.id} type="button" role="tab" aria-selected={l.id === picked} data-lane={l.id} className="ml-lane" onClick={() => pickLane(l.id)}>
                  {l.name}
                  {l.count > 0 && <span className="ml-count">{l.count}</span>}
                </button>
              ))}
            </div>
            )}
            <div className="ml-tools">
              <button type="button" className="ml-icon" aria-label="Search mail" title="Search (/)" onClick={() => setSearching(true)}>
                <Search aria-hidden />
              </button>
              <button type="button" className="ml-icon" aria-label="New email" title="New email (C)" onClick={() => document.dispatchEvent(new Event('open-create-email'))}>
                <SquarePen aria-hidden />
              </button>
              {chatButton && (
                <button type="button" className="ml-icon" aria-label="Open the chat" title="Chat" onClick={() => toggleColumn()}>
                  <AgentOrb state="resting" size={30} />
                </button>
              )}
            </div>
          </>
        )}
      </header>

      {search ? (
        <div className="min-h-0 flex-1 overflow-hidden">{results}</div>
      ) : nothing ? (
        <div className="min-h-0 flex-1 overflow-hidden">{empty}</div>
      ) : (
        <div ref={scroller} className="ml-scroll">
          {model.reading && (
            <div className="ml-reading" role="status">
              <AgentOrb state="working" size={44} />
              <div>
                <p>Reading {model.reading.total} emails</p>
                <p className="ml-quiet">{model.reading.done} so far</p>
              </div>
            </div>
          )}
          {!model.ready ? (
            model.failed ? (
              <p className="ml-note">
                Your mail didn’t load.{' '}
                <button type="button" onClick={() => void model.reload()}>Try again</button>
              </p>
            ) : (
              <div className="ml-list" aria-hidden>
                {[52, 40, 60].map((w) => (
                  <div key={w} className="ml-row ml-row-wait">
                    <span className="ml-wait ml-wait-who" />
                    <span className="ml-wait" style={{ width: `${w}%` }} />
                  </div>
                ))}
              </div>
            )
          ) : drawn.length === 0 ? (
            <div className="ml-empty">
              <AgentOrb state="resting" size={72} />
              <h2>{snoozed ? 'Nothing is snoozed' : picked === 'needs' ? 'Nothing needs you' : 'Nothing here'}</h2>
              {picked === 'needs' && comes && <p className="ml-quiet">{comes}</p>}
            </div>
          ) : groups ? (
            groups.map((g) => {
              const shown = g.rows.filter((t) => drawn.includes(t))
              const tidied = g.rows.filter((t) => t.tidied).length
              return (
                <section key={g.id} aria-label={g.label}>
                  {(groups.length > 1 || g.id !== 'mail') && (
                    <h2 className="ml-group">
                      <span>{g.label}</span>
                      <span className="ml-group-count">{g.rows.length}</span>
                      {tidied > 0 && (
                        <span className="ml-group-end">
                          {tidied === g.rows.length ? 'Archived' : `${tidied} archived`}
                          {batch && <button type="button" onClick={() => void model.undoTidy(batch)}>Undo</button>}
                        </span>
                      )}
                    </h2>
                  )}
                  <div role="list" className="ml-list">{shown.map(row)}</div>
                  {g.rows.length > shown.length && (
                    <button type="button" className="ml-more" onClick={() => (whole.has(g.id) ? setRows((n) => n + PAGE_ROWS) : setWhole((w) => new Set(w).add(g.id)))}>
                      {g.rows.length - shown.length} more
                    </button>
                  )}
                </section>
              )
            })
          ) : (
            <>
              <div role="list" className="ml-list">{drawn.map(row)}</div>
              {inLane.length > drawn.length && (
                <button type="button" className="ml-more" onClick={() => setRows((n) => n + PAGE_ROWS)}>
                  {inLane.length - drawn.length} more
                </button>
              )}
            </>
          )}
          {snoozed && drawn.length > 0 && <p className="ml-note">They come back to Needs you on that day, or sooner if the person writes.</p>}
          {model.ready && rest && (
            <p className={cn('ml-note', !drawn.length && 'ml-note-mid')}>
              {rest}{' '}
              {doneThreads.length > 0 && <button type="button" onClick={() => setOver('done')}>See what’s done</button>}
            </p>
          )}
        </div>
      )}

      {over === 'snooze' && putting && (
        <SnoozePicker
          who={firstName(putting)}
          ask={putting.ask}
          onClose={() => setOver(null)}
          onPick={(until, sooner) => void putOff(putting, { kind: 'snooze', until, sooner }, () => leave(putting))}
        />
      )}
      {over === 'back' && putting && (
        <FollowUpPicker
          days={model.followUpDays ?? 3}
          on={!!putting.back}
          onClose={() => setOver(null)}
          onPick={(until) => void putOff(putting, until && { kind: 'follow_up', until }, () => leave(putting))}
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
      {over === 'done' && batch && (
        <MailOverlay label="What’s done" onClose={() => setOver(null)} className="ml-over-pad">
          <h2 className="ml-over-title">Done this morning</h2>
          <ul className="ml-did">
            <li>
              <span>{doneThreads.length === 1 ? '1 receipt or update archived' : `${doneThreads.length} receipts and updates archived`}</span>
              <button
                type="button"
                onClick={() => {
                  setOver(null)
                  void model.undoTidy(batch)
                }}
              >
                Undo
              </button>
            </li>
          </ul>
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
