'use client'

/**
 * Mail's folder counts for its list in the wide layout's column, which is
 * there whichever page is on screen. While a Mail card is mounted they are
 * the card's own (chat-cards/mail-card-controls.ts); without one they are
 * read here, by the card's own request for every mailbox: once, again when
 * the person's mail changes, and as the window comes back. No timer.
 */
import { useEffect, useState } from 'react'
import type { FolderCounts } from '@/components/email/mail-folders'
import { getJsonOnce } from '@/lib/email/inflight-get'
import { createClient } from '@/lib/supabase/client'

const COUNTS_URL = '/api/account/email/counts?readable=1'
/** A mailbox syncing changes many threads at once: one read after they settle. */
const SETTLE_MS = 1500

/** `read`: no card says them, so read here. `fromCard`: what the card says, a number at a time. */
export function useMailCounts(read: boolean, fromCard: FolderCounts): FolderCounts {
  const [own, setOwn] = useState<FolderCounts>(() => defined(fromCard))
  useEffect(() => {
    if (!read) return
    let alive = true
    let timer: ReturnType<typeof setTimeout> | null = null
    const load = () =>
      void getJsonOnce<FolderCounts>(COUNTS_URL)
        .then((counts) => {
          if (alive && counts) setOwn(counts)
        })
        // Offline: the last numbers stay.
        .catch(() => {})
    const soon = () => {
      if (timer) clearTimeout(timer)
      timer = setTimeout(load, SETTLE_MS)
    }
    load()
    window.addEventListener('focus', soon)
    const supabase = createClient()
    // Row-level security sends the person their own mail only.
    const channel = supabase
      .channel(`mail-counts:${Math.random().toString(36).slice(2, 10)}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'email_thread_index' }, soon)
      .subscribe()
    return () => {
      alive = false
      if (timer) clearTimeout(timer)
      window.removeEventListener('focus', soon)
      void supabase.removeChannel(channel)
    }
  }, [read])
  // What a card says is kept, for the moment between it going and the next read here.
  const [said, setSaid] = useState(fromCard)
  if (!read && said !== fromCard) {
    setSaid(fromCard)
    setOwn((was) => ({ ...was, ...defined(fromCard) }))
  }
  return own
}

const defined = (counts: FolderCounts): FolderCounts => Object.fromEntries(Object.entries(counts).filter(([, n]) => n !== undefined))
