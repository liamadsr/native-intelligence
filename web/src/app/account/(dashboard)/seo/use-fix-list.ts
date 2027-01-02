'use client'

/**
 * One audit's fix list and the presses on it. Read once, then again every few
 * seconds while something is going on (being written, going online), slower
 * while a yes is waited for (it can be given by text, in another window), and
 * not at all otherwise. One press at a time; each ends with the list read
 * again, so the page shows what is, not what was asked.
 */
import * as React from 'react'
import { toast } from '@/lib/toast'
import type { FixListView } from '@/lib/seo/fixes/types'
import { errorCode, errorMessage, fetchFixList, pressFix, pressQuestion } from './api'

export function pollEvery(list: FixListView | null): number | null {
  if (list?.busy) return 15_000
  switch (list?.work?.phase) {
    case 'preparing':
    case 'going':
    case 'checking':
      return 4_000
    case 'review':
      return 12_000
    default:
      return list?.fixed[0]?.items.some((i) => i.state === 'not_showing') ? 60_000 : null
  }
}

export type Pressed = { ok: true; data: Record<string, unknown> } | { ok: false; code: string | null }

export function useFixList(auditId: string, ready: boolean) {
  const [list, setList] = React.useState<FixListView | null>(null)
  const [failed, setFailed] = React.useState(false)
  /** The press being done ("start", "undo"), or null. */
  const [pressing, setPressing] = React.useState<string | null>(null)
  const asked = React.useRef(0)
  const held = React.useRef(false)

  const load = React.useCallback(async (): Promise<FixListView | null> => {
    const ask = ++asked.current
    try {
      const next = await fetchFixList(auditId)
      if (ask !== asked.current) return null
      setList(next)
      setFailed(false)
      return next
    } catch {
      if (ask === asked.current) setFailed(true)
      return null
    }
  }, [auditId])

  React.useEffect(() => {
    if (ready) void load()
  }, [ready, load])

  const every = pollEvery(list)
  React.useEffect(() => {
    if (!ready || !every) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const arm = () => {
      timer = setTimeout(async () => {
        if (!document.hidden && !held.current) await load()
        if (!stopped) arm()
      }, every)
    }
    arm()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [ready, every, load])

  const press = React.useCallback(
    async (name: string, run: () => Promise<Record<string, unknown>>, quiet: readonly string[] = []): Promise<Pressed> => {
      if (held.current) return { ok: false, code: 'HELD' }
      held.current = true
      setPressing(name)
      try {
        const data = await run()
        await load()
        return { ok: true, data }
      } catch (err) {
        const code = errorCode(err)
        if (!code || !quiet.includes(code)) toast.error(errorMessage(err, 'I couldn’t do that just now. Try again in a moment.'))
        await load()
        return { ok: false, code }
      } finally {
        held.current = false
        setPressing(null)
      }
    },
    [load],
  )
  const fix = React.useCallback((body: { action: string } & Record<string, unknown>, quiet?: readonly string[]) => press(body.action, () => pressFix(auditId, body), quiet), [auditId, press])
  const question = React.useCallback((body: { action: string } & Record<string, unknown>) => press(body.action, () => pressQuestion(auditId, body)), [auditId, press])
  return { list, failed, pressing, load, fix, question }
}

export type FixListHandle = ReturnType<typeof useFixList>
