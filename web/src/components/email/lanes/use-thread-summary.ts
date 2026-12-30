'use client'

/** The two lines under a long thread's title, held in this page's memory and nowhere else. */
import { useEffect, useState } from 'react'
import { SUMMARY_FROM } from '@/lib/email/summary-from'
import { threadUrl } from './use-lanes'

const KEEP = 60
const said = new Map<string, Promise<string | null>>()

function ask(key: string, threadId: string, accountId: string | null): Promise<string | null> {
  let line = said.get(key)
  if (!line) {
    line = fetch(threadUrl(threadId, 'summary'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ account: accountId }) })
      .then(async (res) => {
        if (!res.ok) throw new Error()
        return ((await res.json()) as { summary?: string | null }).summary ?? null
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

/** null until it is written, or when there is none. A new email makes a new one. */
export function useThreadSummary(threadId: string, accountId: string | null, emails: number, newestId: string | null): string | null {
  const key = `${accountId ?? ''}:${threadId}:${newestId ?? ''}`
  const [line, setLine] = useState<{ key: string; words: string | null } | null>(null)
  useEffect(() => {
    if (emails < SUMMARY_FROM || !newestId) return
    let here = true
    void ask(key, threadId, accountId).then((words) => here && setLine({ key, words }))
    return () => {
      here = false
    }
  }, [key, threadId, accountId, emails, newestId])
  return line?.key === key ? line.words : null
}
