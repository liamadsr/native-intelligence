'use client'

/** Settled and Still open under a long thread's title, held in this page's memory and nowhere else. */
import { useEffect, useState } from 'react'
import { SUMMARY_FROM, type ThreadSummary } from '@/lib/email/summary-from'
import { threadUrl } from './use-lanes'

const KEEP = 60
const said = new Map<string, Promise<ThreadSummary | null>>()

function ask(key: string, threadId: string, accountId: string | null): Promise<ThreadSummary | null> {
  let line = said.get(key)
  if (!line) {
    line = fetch(threadUrl(threadId, 'summary'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: accountId }) })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        return ((await res.json()) as { summary?: ThreadSummary | null }).summary ?? null
      })
      .catch(() => {
        // Asked again the next time it is opened.
        said.delete(key)
        return null
      })
    said.set(key, line)
    if (said.size > KEEP) said.delete(said.keys().next().value!)
  }
  return line
}

/** undefined while the first is being written; null when there is none. A new email makes a new one, and the one before stands until it is there. */
export function useThreadSummary(threadId: string, accountId: string | null, emails: number, newestId: string | null): ThreadSummary | null | undefined {
  const key = `${accountId ?? ''}:${threadId}:${newestId ?? ''}`
  const [line, setLine] = useState<{ thread: string; words: ThreadSummary | null } | null>(null)
  useEffect(() => {
    if (emails < SUMMARY_FROM || !newestId) return
    let here = true
    void ask(key, threadId, accountId).then((words) => here && setLine({ thread: threadId, words }))
    return () => {
      here = false
    }
  }, [key, threadId, accountId, emails, newestId])
  if (emails < SUMMARY_FROM || !newestId) return null
  return line?.thread === threadId ? line.words : undefined
}
