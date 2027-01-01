'use client'

/**
 * The website's chats as the screens read them. The tables are the server's
 * alone, so there is no live subscription: the list is read every so often
 * while the window shows, and at once when a notification says something
 * happened; an open chat every second and a half. One reader of the list per
 * workspace, however many places show it.
 */
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import type { ChatAction, ChatList, ChatView } from '@/lib/site-chat/people'
import type { Photo } from '@/lib/site-chat/types'
import { onSiteChatsChanged, siteChatsChanged } from '@/lib/site-chat/screen'

const LIST_MS = 15_000
const LIST_OPEN_MS = 4_000
const CHAT_MS = 1_500
const QUIET_MS = 10_000
const API = '/api/account/site-chat'

interface Shared {
  list: ChatList | null
  failed: boolean
  users: number
  fast: number
  timer: ReturnType<typeof setTimeout> | null
  asked: number
  listeners: Set<() => void>
  stop: (() => void) | null
}
const shared = new Map<string, Shared>()
function of(workspaceId: string): Shared {
  let s = shared.get(workspaceId)
  if (!s) shared.set(workspaceId, (s = { list: null, failed: false, users: 0, fast: 0, timer: null, asked: 0, listeners: new Set(), stop: null }))
  return s
}
async function read(s: Shared): Promise<void> {
  const mine = ++s.asked
  if (s.timer) clearTimeout(s.timer)
  s.timer = null
  try {
    if (document.visibilityState === 'visible') {
      const res = await fetch(API)
      if (mine !== s.asked) return
      const next = res.ok ? ((await res.json()) as ChatList) : null
      if (mine !== s.asked) return
      if (next && JSON.stringify(next) !== JSON.stringify(s.list)) s.list = next
      s.failed = !next
    }
  } catch {
    if (mine !== s.asked) return
    // Offline: the last one stays.
    s.failed = true
  }
  for (const l of [...s.listeners]) l()
  // Off in this workspace: nothing to keep reading for.
  if (s.users && s.list?.on !== false) s.timer = setTimeout(() => void read(s), s.fast ? LIST_OPEN_MS : LIST_MS)
}

/** `open`: the list itself is on screen, so it is read more often. */
export function useSiteChats(workspaceId: string | null, open = false): { list: ChatList | null; failed: boolean; again: () => void } {
  const key = workspaceId ?? ''
  useEffect(() => {
    if (!key) return
    const s = of(key)
    s.users++
    if (open) s.fast++
    if (s.users === 1) {
      const soon = () => void (document.visibilityState === 'visible' && read(s))
      const off = onSiteChatsChanged(soon)
      document.addEventListener('visibilitychange', soon)
      s.stop = () => {
        off()
        document.removeEventListener('visibilitychange', soon)
      }
    }
    if (s.users === 1 || open) void read(s)
    return () => {
      s.users--
      if (open) s.fast--
      if (s.users) return
      s.stop?.()
      s.asked++
      if (s.timer) clearTimeout(s.timer)
      s.timer = null
    }
  }, [key, open])
  const subscribe = useCallback(
    (l: () => void) => {
      const { listeners } = of(key)
      listeners.add(l)
      return () => void listeners.delete(l)
    },
    [key],
  )
  const list = useSyncExternalStore(subscribe, () => of(key).list, () => null)
  const failed = useSyncExternalStore(subscribe, () => of(key).failed, () => false)
  return { list, failed, again: useCallback(() => void read(of(key)), [key]) }
}

// ── One chat ─────────────────────────────────────────────────────────────────

export interface Unsent {
  clientId: string
  text: string
  photos: Photo[]
  by: 'chat' | 'email'
  join: boolean
  at: string
  state: 'sending' | 'offline' | 'failed'
  words: string | null
  code: string | null
}
/** Words not sent yet outlive the screen they were written on. */
const unsentOf = new Map<string, Unsent[]>()
export const newClientId = (): string => crypto.randomUUID().replace(/-/g, '')

export type Did = { ok: true; words: string | null } | { ok: false; words: string; code: string | null }

export function useSiteChat(id: string) {
  const [chat, setChat] = useState<ChatView | null>(null)
  const [gone, setGone] = useState(false)
  const [failed, setFailed] = useState(false)
  const [unsent, setUnsentState] = useState<Unsent[]>(() => unsentOf.get(id) ?? [])
  const alive = useRef(true)
  const asked = useRef(0)
  const quiet = useRef(false)
  quiet.current = chat?.state === 'finished'

  const setUnsent = useCallback(
    (change: (now: Unsent[]) => Unsent[]) => {
      const next = change(unsentOf.get(id) ?? [])
      if (next.length) unsentOf.set(id, next)
      else unsentOf.delete(id)
      if (alive.current) setUnsentState(next)
    },
    [id],
  )
  const load = useCallback(async () => {
    const mine = ++asked.current
    try {
      const res = await fetch(`${API}/${id}`)
      const body = res.ok ? ((await res.json()) as ChatView) : null
      if (!alive.current || mine !== asked.current) return
      if (res.status === 404) setGone(true)
      setFailed(!body && res.status !== 404)
      if (body) setChat((was) => (JSON.stringify(was) === JSON.stringify(body) ? was : body))
    } catch {
      if (alive.current && mine === asked.current) setFailed(true)
    }
  }, [id])

  useEffect(() => {
    alive.current = true
    let timer: ReturnType<typeof setTimeout>
    const tick = async () => {
      if (document.visibilityState === 'visible') await load()
      if (alive.current) timer = setTimeout(() => void tick(), quiet.current ? QUIET_MS : CHAT_MS)
    }
    void tick()
    const back = () => void (document.visibilityState === 'visible' && load())
    document.addEventListener('visibilitychange', back)
    return () => {
      alive.current = false
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', back)
    }
  }, [load])

  const act = useCallback(
    async (action: ChatAction): Promise<Did> => {
      try {
        const res = await fetch(`${API}/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(action) })
        const body = (await res.json().catch(() => null)) as { error?: string; code?: string; words?: string | null; chat?: ChatView | null } | null
        if (!res.ok) return { ok: false, words: body?.error ?? 'That didn’t work just now. Try again in a moment.', code: body?.code ?? null }
        if (body?.chat && alive.current) {
          // A read already on its way is older than this.
          asked.current++
          setChat(body.chat)
        }
        if (action.do !== 'typing') siteChatsChanged()
        return { ok: true, words: body?.words ?? null }
      } catch {
        return { ok: false, words: 'You’re offline.', code: 'OFFLINE' }
      }
    },
    [id],
  )

  const deliver = useCallback(
    async (m: Unsent): Promise<Did> => {
      setUnsent((now) => [...now.filter((u) => u.clientId !== m.clientId), { ...m, state: 'sending', words: null, code: null }])
      const did = await act({ do: 'send', text: m.text, photos: m.photos, clientId: m.clientId, by: m.by, join: m.join })
      setUnsent((now) => (did.ok ? now.filter((u) => u.clientId !== m.clientId) : now.map((u) => (u.clientId === m.clientId ? { ...u, state: did.code === 'OFFLINE' ? 'offline' : 'failed', words: did.words, code: did.code } : u))))
      return did
    },
    [act, setUnsent],
  )
  const drop = useCallback((clientId: string) => setUnsent((now) => now.filter((u) => u.clientId !== clientId)), [setUnsent])

  // Back online: what was written goes by itself, the same way it was meant to. The server refuses it if they left since.
  useEffect(() => {
    const online = () => {
      for (const m of unsentOf.get(id) ?? []) if (m.state === 'offline') void deliver(m)
    }
    window.addEventListener('online', online)
    return () => window.removeEventListener('online', online)
  }, [id, deliver])

  return { chat, gone, failed, unsent, act, deliver, drop, again: load }
}

export async function sendPhoto(id: string, file: File): Promise<{ ok: true; photo: Photo } | { ok: false; words: string }> {
  const form = new FormData()
  form.set('photo', file)
  try {
    const res = await fetch(`${API}/${id}/photo`, { method: 'POST', body: form })
    const body = (await res.json().catch(() => null)) as { photo?: Photo; error?: string } | null
    return res.ok && body?.photo ? { ok: true, photo: body.photo } : { ok: false, words: body?.error ?? 'That photo didn’t upload.' }
  } catch {
    return { ok: false, words: 'You’re offline.' }
  }
}
