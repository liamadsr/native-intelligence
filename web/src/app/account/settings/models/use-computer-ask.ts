'use client'

/**
 * Asking one of the person's computers for a change, and following the
 * request until the computer answers, for Settings › Model providers: the
 * Configured providers' local model and background-job switches and Add
 * provider menu, and a job's picker when a place it offers needs setting up first.
 *
 * A change is only ASKED (POST /api/account/local-models): the computer shows
 * its own confirm, and only a yes there changes anything. The request is
 * followed (GET /api/account/local-models/<id>) every two seconds for up to
 * two minutes; no answer by then counts as `expired`.
 */
import { useEffect, useRef, useState } from 'react'

export const LOCAL_MODELS_URL = '/api/account/local-models'

/** How often a request is followed, and how many times before it counts as unanswered. */
export const ASK_POLL_MS = 2000
export const ASK_POLL_TRIES = 150

export type Ask =
  | { kind: 'asking' }
  | { kind: 'waiting'; id: string }
  | { kind: 'done'; status: string; message: string | null }
  | { kind: 'error'; message: string }

/** What a request to a computer asks for: a local model, an agent's yes for background jobs, or a model server's yes for jobs. */
export type AskBody =
  | { server: string; model: string | null }
  | { backgroundAgent: { worker: string; allow: boolean } }
  /** One model server's yes for jobs (`jobs: true`: the computer's confirm) or its take-back. */
  | { serverForJobs: { server: string; jobs: boolean } }

/**
 * Ask a computer, then follow the request until it's answered. `onAnswer`
 * hears every final status (confirmed, declined, expired, failed). `post`
 * takes the computer, so one row can ask any of the person's computers.
 */
export function useComputerAsk(onAnswer?: (status: string) => void) {
  const [ask, setAsk] = useState<Ask | null>(null)
  const answered = useRef(onAnswer)
  answered.current = onAnswer

  useEffect(() => {
    if (ask?.kind !== 'waiting') return
    let live = true
    let tries = 0
    const finish = (status: string, message: string | null) => {
      setAsk({ kind: 'done', status, message })
      answered.current?.(status)
    }
    const tick = async () => {
      if (!live) return
      tries++
      try {
        const res = await fetch(`${LOCAL_MODELS_URL}/${ask.id}`, { cache: 'no-store' })
        const body = (await res.json().catch(() => null)) as { request?: { status: string; message: string | null } } | null
        const status = body?.request?.status
        if (status && status !== 'pending' && status !== 'delivered') {
          if (live) finish(status, body?.request?.message ?? null)
          return
        }
      } catch {
        // Keep following: a blip isn't an answer.
      }
      if (live && tries < ASK_POLL_TRIES) setTimeout(() => void tick(), ASK_POLL_MS)
      else if (live) finish('expired', null)
    }
    void tick()
    return () => {
      live = false
    }
  }, [ask])

  async function post(deviceId: string, what: AskBody) {
    setAsk({ kind: 'asking' })
    try {
      const res = await fetch(LOCAL_MODELS_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId, ...what }),
      })
      const body = (await res.json().catch(() => null)) as { request?: { id: string }; error?: string } | null
      if (!res.ok || !body?.request) return setAsk({ kind: 'error', message: body?.error ?? 'Couldn’t ask your computer.' })
      setAsk({ kind: 'waiting', id: body.request.id })
    } catch {
      setAsk({ kind: 'error', message: 'Couldn’t ask your computer.' })
    }
  }

  return { ask, post, clear: () => setAsk(null) }
}
