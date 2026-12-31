'use client'

import * as React from 'react'
import { unlessShown } from '@/lib/no-ai'
import { toast } from '@/lib/toast'
import type { CallSettings, CallsPage } from '@/lib/customer-calls/types'

/** PATCH /api/account/calls, as the page sends it. */
export type CallsPatch = Partial<Omit<CallSettings, 'steps' | 'base' | 'code_until' | 'can_text'>> & {
  steps?: Partial<CallSettings['steps']>
  hours?: Partial<Omit<CallsPage['hours'], 'kind'>>
  base_address?: string
  listen_for_code?: true
}
export type Saved = { ok: true; page: CallsPage } | { ok: false; error: string | null }

const URL = '/api/account/calls'
const NOT_SAVED = 'Your change wasn’t saved. Try again'

const guess = (page: CallsPage, patch: CallsPatch): CallsPage => {
  const { steps, hours, base_address: _a, listen_for_code: _l, ...fields } = patch
  return { ...page, settings: { ...page.settings, ...fields, steps: { ...page.settings.steps, ...steps } }, hours: { ...page.hours, ...hours } }
}

/**
 * Settings › Calls' data. Changes show at once and are saved one after the
 * other (the server writes the settings whole, so two at a time would lose
 * one); a change that fails goes back to what the server last said.
 */
export function useCallsPage() {
  const [page, setPage] = React.useState<CallsPage | null>(null)
  const [failed, setFailed] = React.useState(false)
  const known = React.useRef<CallsPage | null>(null)
  const queue = React.useRef<Promise<unknown>>(Promise.resolve())
  const waiting = React.useRef(0)
  const edits = React.useRef(0)

  const reload = React.useCallback(async () => {
    const at = edits.current
    try {
      const res = await fetch(URL)
      if (!res.ok) throw new Error('read failed')
      const next = (await res.json()) as CallsPage
      // A change was made while this was read: its own answer is newer.
      if (at !== edits.current || waiting.current) return
      known.current = next
      setPage(next)
      setFailed(false)
    } catch {
      if (!known.current) setFailed(true)
    }
  }, [])
  React.useEffect(() => void reload(), [reload])

  const save = React.useCallback((patch: CallsPatch): Promise<Saved> => {
    edits.current++
    waiting.current++
    setPage((p) => p && guess(p, patch))
    const run = async (): Promise<Saved> => {
      let out: Saved
      try {
        const res = await fetch(URL, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
        const json = (await res.json().catch(() => ({}))) as CallsPage & { error?: string }
        if (res.ok && json.settings) {
          known.current = json
          // Whether customers are answered is never left to a guess.
          const stayed = patch.on !== undefined && json.settings.on !== patch.on
          out = stayed ? { ok: false, error: patch.on ? 'Your agent didn’t turn on, so it isn’t answering customers yet. Try again' : 'Your agent didn’t turn off, so it still answers customers. Try again' } : { ok: true, page: json }
        } else out = { ok: false, error: unlessShown(json.error ?? NOT_SAVED) }
      } catch {
        out = { ok: false, error: 'Could not reach the server. Your change isn’t saved' }
      }
      waiting.current--
      // Another change is on its way and shows already.
      if (!waiting.current || !out.ok) setPage(known.current)
      return out
    }
    const result = queue.current.then(run)
    queue.current = result
    return result
  }, [])

  /** A change with no place of its own to say it failed. */
  const change = React.useCallback(
    async (patch: CallsPatch): Promise<Saved> => {
      const out = await save(patch)
      if (!out.ok && out.error) toast.error(out.error)
      return out
    },
    [save],
  )

  return { page, failed, reload, save, change }
}
export type CallsStore = ReturnType<typeof useCallsPage>
