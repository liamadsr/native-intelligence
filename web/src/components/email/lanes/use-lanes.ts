'use client'

/**
 * The inbox in lanes, as the page holds it: read whole (lib/email/lane-store.ts),
 * its lines' subjects filled in live as any inbox's, and what the person does
 * to an email shown at once and put back if it fails. Client only.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { fillHeaders, withCachedHeaders } from '@/lib/email/header-cache'
import { ensureIndexed } from '@/lib/email/ensure-indexed'
import { getJsonOnce } from '@/lib/email/inflight-get'
import type { SortedMail, SortedThread } from '@/lib/email/lane-store'
import type { MailSettings } from '@/lib/email/lanes'
import { firstName } from '@/lib/email/lane-words'
import { returnDay, type ReturnKind } from '@/lib/email/returns'
import { toastRemovalFailed } from '@/lib/email/archive-failure'
import { toast } from '@/lib/toast'
import type { EmailThread } from '../email-thread-item'

export type LaneThread = SortedThread & Partial<Omit<EmailThread, keyof SortedThread>>
type Lanes = Omit<SortedMail, 'threads'>

const post = (url: string, body?: unknown) =>
  fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }).catch(() => null)
/** Where the server lists what waits outside every lane (lane-store.ts). */
export const SNOOZED: string = 'snoozed'
export const threadUrl = (id: string, what: string) => `/api/account/email/threads/${encodeURIComponent(id)}/${what}`

/** To an email: one a search found that the index lacks is indexed first. */
const tell = (t: LaneThread, what: string, body?: unknown) =>
  t.indexed === false ? ensureIndexed(t).then(() => post(threadUrl(t.provider_thread_id, what), body)) : post(threadUrl(t.provider_thread_id, what), body)

export interface LanesState {
  ready: boolean
  failed: boolean
  lanes: Array<{ id: string; name: string; own: boolean; count: number }>
  /** Every email, newest first; each says its lane. */
  threads: LaneThread[]
  /** What the app is reading now for its lines: how many, and how many so far. Null: nothing much. */
  reading: { total: number; done: number } | null
}

/** Reading fewer than this needs no word on screen. */
const SAY_READING_FROM = 8

export function useLanes({ on, accountIds, refreshKey, mirror }: {
  on: boolean
  accountIds: string[] | null
  refreshKey: number
  /** Told of what is done here, for the rows of a saved view. */
  mirror?: RefObject<((change: (rows: LaneThread[]) => LaneThread[]) => void) | null>
}) {
  const [meta, setMeta] = useState<Lanes | null>(null)
  const [threads, setThreads] = useState<LaneThread[]>([])
  const [failed, setFailed] = useState(false)
  const [followUpDays, setFollowUpDays] = useState<number | null | undefined>(undefined)
  /** How often the mailbox changed under the page: what else lists it reads again. */
  const [version, setVersion] = useState(0)
  const [reading, setReading] = useState<LanesState['reading']>(null)
  const query = accountIds?.length ? `?readable=1&accountIds=${encodeURIComponent(accountIds.join(','))}` : '?readable=1'
  const queryRef = useRef(query)
  queryRef.current = query
  const alive = useRef(true)
  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  // Emails on their way out. A read that began before the mailbox let one go still has it: it stays out
  // until a read that began after. `null`: not gone yet.
  const gone = useRef(new Map<string, number | null>())
  const reads = useRef(0)
  // The last read begun before a change was kept: what it says is older than what is on screen.
  const stale = useRef(0)

  const load = useCallback(async (changed = false) => {
    const asked = queryRef.current
    const turn = ++reads.current
    // After a change, a read of its own: never one that was already on its way.
    const data = await getJsonOnce<SortedMail & { settings: MailSettings }>(`/api/account/email/lanes${asked}${changed ? `&turn=${turn}` : ''}`).catch(() => null)
    if (!alive.current || asked !== queryRef.current || turn <= stale.current) return null
    if (!data?.threads) {
      setFailed(true)
      return null
    }
    setFailed(false)
    setFollowUpDays(data.settings.followup_days)
    if (changed) setVersion((n) => n + 1)
    const { threads: rows, ...rest } = data
    setMeta(rest)
    for (const [id, since] of gone.current) if (since !== null && turn > since) gone.current.delete(id)
    setThreads(withCachedHeaders((rows as LaneThread[]).filter((t) => !gone.current.has(t.provider_thread_id))))
    return data
  }, [])

  // Lines for what was there before lanes were: a couple of dozen a call, until none is left or one gets nowhere.
  const readingRef = useRef(false)
  const readAsks = useCallback(async (total: number) => {
    if (readingRef.current) return
    readingRef.current = true
    try {
      let done = 0
      if (total >= SAY_READING_FROM) setReading({ total, done })
      while (alive.current) {
        const res = await post(`/api/account/email/lanes/read${queryRef.current}`)
        const answer = res?.ok ? ((await res.json().catch(() => null)) as { sorted: number; left: number } | null) : null
        if (!answer?.sorted || !alive.current) break
        done += answer.sorted
        if (total >= SAY_READING_FROM) setReading({ total, done: Math.min(done, total) })
        await load()
        if (!answer.left) break
      }
    } finally {
      readingRef.current = false
      if (alive.current) setReading(null)
    }
  }, [load])

  useEffect(() => {
    if (!on) return
    void load().then((data) => {
      if (data?.unread_asks) void readAsks(data.unread_asks)
    })
  }, [on, query, refreshKey, load, readAsks])

  // Mail left open: what is due next comes back on its own.
  const nextBack = useMemo(() => {
    const due = threads.flatMap((t) => (t.back && !t.back.now ? [Date.parse(t.back.until)] : []))
    return due.length ? Math.min(...due) : null
  }, [threads])
  useEffect(() => {
    if (!on || nextBack === null) return
    const wait = nextBack - Date.now() + 1_000
    if (wait > 86_400_000) return
    const timer = setTimeout(() => void load(true), Math.max(wait, 30_000))
    return () => clearTimeout(timer)
  }, [on, nextBack, load])

  /** Subjects for the rows on screen. */
  const fill = useCallback((rows: readonly LaneThread[]) => {
    const missing = rows.filter((t) => t.subject === undefined && !t.header_unavailable)
    if (!missing.length) return
    void fillHeaders(missing).then(() => {
      if (alive.current) setThreads((prev) => withCachedHeaders(prev))
    })
  }, [])

  const lanes = useMemo(() => {
    const counts = new Map<string, number>()
    for (const t of threads) {
      if (t.back && !t.back.now && t.back.kind === 'snooze') continue
      // Waiting on an answer, archived or not, it counts in the lane of who it waits for.
      const lane = t.lane === SNOOZED ? t.home : t.lane
      if (lane) counts.set(lane, (counts.get(lane) ?? 0) + 1)
    }
    return (meta?.lanes ?? []).map((l) => ({ ...l, count: counts.get(l.id) ?? 0 }))
  }, [meta, threads])

  /** A change to the rows here, and to those of a saved view. */
  const change = useCallback((next: React.SetStateAction<LaneThread[]>) => {
    setThreads(next)
    if (typeof next === 'function') mirror?.current?.(next)
  }, [mirror])
  const patch = useCallback((id: string, data: Partial<LaneThread>) => {
    change((prev) => prev.map((t) => (t.provider_thread_id === id ? { ...t, ...data } : t)))
  }, [change])
  /** Out of the lanes, and where it went, for a view that looks there too. */
  const mirrored = useCallback((ids: ReadonlySet<string>, folder: string | null | undefined) => {
    mirror?.current?.((prev) => prev.map((t) => (ids.has(t.provider_thread_id) ? { ...t, folder: folder ?? 'inbox' } as LaneThread : t)))
  }, [mirror])

  // The last thing done, for Z and the message's Undo.
  const undoRef = useRef<(() => void) | null>(null)
  const undoLast = useCallback(() => {
    const undo = undoRef.current
    undoRef.current = null
    undo?.()
  }, [])
  const said = useCallback((title: string, undo: () => void, always?: { label: string; onClick: () => void }) => {
    undoRef.current = undo
    const button = { label: 'Undo', onClick: () => undoLast() }
    toast(title, { id: 'mail-did', ...(always ? { action: always, cancel: button } : { action: button }) })
  }, [undoLast])

  /** Done: out of the inbox, archived where the mailbox is. */
  const done = useCallback(async (t: LaneThread) => {
    const id = t.provider_thread_id
    gone.current.set(id, null)
    setThreads((prev) => prev.filter((x) => x.provider_thread_id !== id))
    mirrored(new Set([id]), 'archive')
    const undo = () => {
      gone.current.delete(id)
      mirrored(new Set([id]), t.folder)
      setThreads((prev) => (prev.some((x) => x.provider_thread_id === id) ? prev : [...prev, t].sort((a, b) => Date.parse(b.last_message_at ?? '') - Date.parse(a.last_message_at ?? ''))))
      void archived.then(() => post('/api/account/email/threads/triage', { thread_ids: [id], change: { archive: false } })).then(async (res) => {
        const back = res?.ok ? ((await res.json().catch(() => null)) as { changed?: number } | null) : null
        if (!back?.changed) toast.error('Could not bring the email back')
        // Done ended its snooze, or its wait: that is taken back too.
        const was = ((await (await archived)?.json().catch(() => null)) as { came_back?: unknown } | null)?.came_back
        if (was) await post(threadUrl(id, 'return'), { undo: was, account: t.account_id })
        void load(true)
      })
    }
    said('Done', undo)
    const archived = tell(t, 'archive')
    const res = await archived
    if (res?.ok) {
      if (gone.current.has(id)) gone.current.set(id, reads.current)
      setVersion((n) => n + 1)
      return
    }
    gone.current.delete(id)
    mirrored(new Set([id]), t.folder)
    // Only its own message: another email may be done since.
    if (undoRef.current === undo) {
      toast.dismiss('mail-did')
      undoRef.current = null
    }
    void load()
    await toastRemovalFailed(res, 'archived')
  }, [load, said, mirrored])

  const flag = useCallback(async (t: LaneThread, what: 'star' | 'read') => {
    const before = { is_starred: t.is_starred, is_unread: t.is_unread }
    const next = what === 'star' ? { is_starred: !t.is_starred } : { is_unread: !t.is_unread }
    patch(t.provider_thread_id, next)
    const res = what === 'star'
      ? await tell(t, 'star', { starred: next.is_starred })
      : await tell(t, 'mark-read', { is_read: !next.is_unread })
    if (res?.ok) return
    patch(t.provider_thread_id, before)
    toast.error(what === 'star' ? 'Could not star the email' : 'Could not mark the email')
  }, [patch])

  /**
   * Put an email off, ask for it back if nobody answers, or (null) stop
   * waiting. `left` is called when it leaves what is on screen.
   */
  const putOff = useCallback(async (t: LaneThread, request: { kind: ReturnKind; until: Date; sooner?: boolean } | null, left?: () => void) => {
    const id = t.provider_thread_id
    const send = (body: Record<string, unknown>) => tell(t, 'return', { ...body, account: t.account_id })
    const before = { lane: t.lane, back: t.back }
    const back = request ? { kind: request.kind, until: request.until.toISOString(), now: false } : undefined
    // Snoozed, or no longer back: out of the lane it is in, until the mailbox is read again.
    const leaves = request?.kind === 'snooze' || !!t.back?.now
    if (leaves) left?.()
    patch(id, { back, ...(leaves ? { lane: SNOOZED } : {}) })
    stale.current = reads.current
    const res = await send(request ? { kind: request.kind, until: back!.until, sooner: request.sooner } : { clear: true })
    const answer = res?.ok ? ((await res.json().catch(() => null)) as { before: unknown } | null) : null
    stale.current = reads.current
    if (!answer) {
      patch(id, before)
      void load(true)
      const why = (await res?.json().catch(() => null)) as { error?: unknown } | null
      toast.error(request && typeof why?.error === 'string' && res?.status === 400 ? why.error : request ? 'Couldn’t put it off. It’s still here.' : 'Couldn’t stop waiting. Try again.')
      return
    }
    const day = request ? returnDay(request.until) : ''
    said(
      !request ? `Not waiting for ${firstName(t)}` : request.kind === 'snooze' ? `Snoozed until ${day}` : `Back ${day} if ${firstName(t)} doesn’t answer`,
      () => {
        patch(id, before)
        void send({ undo: answer.before }).then((r) => {
          if (!r?.ok) toast.error('Couldn’t undo it')
          stale.current = reads.current
          void load(true)
        })
      },
    )
    void load(true)
  }, [load, patch, said])

  /** Another lane, and once: always for this sender? */
  const move = useCallback(async (t: LaneThread, lane: { id: string; name: string }, always = false) => {
    const id = t.provider_thread_id
    const res = await tell(t, 'lane', { lane: lane.id, account: t.account_id, ...(always ? { always } : {}) })
    const before = res?.ok ? ((await res.json().catch(() => null)) as { before?: unknown } | null)?.before : null
    if (!before) return void toast.error('Could not move the email')
    void load()
    const undo = () => void post(threadUrl(id, 'lane'), { undo: before, account: t.account_id }).then(() => load())
    const who = t.from_name?.split(' ')[0] || t.from_email || 'this sender'
    if (always) said(`Email from ${who} goes to ${lane.name}`, undo)
    else said(t.lane === 'needs' ? `Moves to ${lane.name} once it’s answered` : `Moved to ${lane.name}`, undo, { label: `Always for ${who}`, onClick: () => void move(t, lane, true) })
  }, [load, said])

  /** Not junk after all: back in the inbox. */
  const notJunk = useCallback(async (them: readonly LaneThread[]) => {
    const ids = new Set(them.map((t) => t.provider_thread_id))
    setThreads((prev) => prev.filter((t) => !ids.has(t.provider_thread_id)))
    mirrored(ids, 'inbox')
    const answers = await Promise.all(them.map((t) => fetch(threadUrl(t.provider_thread_id, 'junk'), { method: 'DELETE' }).catch(() => null)))
    const refused = them.filter((_, i) => !answers[i]?.ok)
    for (const t of refused) mirrored(new Set([t.provider_thread_id]), t.folder)
    const failed = refused.length
    if (!failed) toast('Back in your inbox', { id: 'mail-did' })
    else toast.error(failed === 1 ? 'Couldn’t bring it back. Try again.' : `Couldn’t bring back ${failed} of them. Try again.`)
    void load(true)
  }, [load, mirrored])

  /** From Archive, or out of Trash: back in the inbox. */
  const putBack = useCallback(async (t: LaneThread) => {
    const id = t.provider_thread_id
    const was = t.folder
    mirrored(new Set([id]), 'inbox')
    // One the lanes hold (the morning's archiving) is theirs to move.
    setThreads((prev) => prev.map((x) => (x.provider_thread_id === id ? { ...x, folder: 'inbox', tidied: undefined } : x)))
    const res = was === 'trash'
      ? await fetch(threadUrl(id, 'trash'), { method: 'DELETE' }).catch(() => null)
      : await post('/api/account/email/threads/triage', { thread_ids: [id], change: { archive: false } })
    const answer = res?.ok && was !== 'trash' ? ((await res.json().catch(() => null)) as { threads?: Array<{ status: string }> } | null) : null
    // One that was in the inbox already is where it was asked to be.
    const ok = !!res?.ok && (was === 'trash' || !!answer?.threads?.some((r) => r.status === 'changed' || r.status === 'unchanged'))
    if (ok) toast('Back in your inbox', { id: 'mail-did' })
    else {
      mirrored(new Set([id]), was)
      setThreads((prev) => prev.map((x) => (x.provider_thread_id === id ? { ...x, folder: was, tidied: t.tidied } : x)))
      toast.error('Couldn’t bring it back. Try again.')
    }
    void load(true)
  }, [load, mirrored])

  /** The morning's archiving, taken back. */
  const undoTidy = useCallback(async (batch: string) => {
    setThreads((prev) => prev.map((t) => (t.tidied === batch ? { ...t, tidied: undefined } : t)))
    const res = await post(`/api/account/email/auto-archive/${batch}/undo`)
    if (res?.ok) toast('Back in your inbox', { id: 'mail-did' })
    else toast.error('Could not bring them back')
    void load(true)
  }, [load])

  return {
    ready: meta !== null,
    failed,
    lanes,
    threads,
    setThreads: change as unknown as React.Dispatch<React.SetStateAction<EmailThread[]>>,
    reading,
    reload: load,
    patch,
    fill,
    done,
    flag,
    move,
    putOff,
    followUpDays,
    undoLast,
    undoTidy,
    notJunk,
    putBack,
    tidiedAt: meta?.tidied_at ?? null,
    version,
  }
}
export type LanesModel = ReturnType<typeof useLanes>
