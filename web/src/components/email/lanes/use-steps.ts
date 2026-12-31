'use client'

/**
 * The steps under an open email's reply (lib/email/steps.ts), and how the last
 * send's went. A step starts ticked, unless it came in while the reply was
 * already open: what Send does never grows under the person's finger.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { MailStep } from '@/lib/email/steps'
import { toast } from '@/lib/toast'
import { threadUrl } from './use-lanes'

const ask = async (threadId: string, body: Record<string, unknown>): Promise<MailStep[] | null> => {
  const res = await fetch(threadUrl(threadId, 'steps'), { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null)
  const data = res?.ok ? ((await res.json().catch(() => null)) as { steps?: MailStep[] } | null) : null
  return data?.steps ?? null
}

export const UNKNOWN = 'We don’t know if this was done. Check before doing it again.'
const running = (s: MailStep) => s.status === 'running' || s.status === 'offered'

/**
 * How the steps sent with an email went: `asked` as the button had them,
 * `taken` as the send answered. They run after the send, so this asks until
 * each has an end, for two minutes at most. One nobody knows of is said so.
 */
export async function howStepsWent(threadId: string, asked: readonly MailStep[], taken: readonly MailStep[], wait = 1_200): Promise<MailStep[]> {
  let known = new Map(taken.map((s) => [s.id, s]))
  for (let i = 0; i < 100 && [...known.values()].some(running); i += 1) {
    await new Promise((r) => setTimeout(r, wait))
    const now = await ask(threadId, {})
    if (now) known = new Map([...known, ...now.filter((s) => known.has(s.id)).map((s) => [s.id, s] as const)])
  }
  return asked.map((s) => {
    const end = known.get(s.id)
    return end && !running(end) ? end : { ...s, status: 'unknown' as const, problem: UNKNOWN }
  })
}

const NO_STEPS: readonly MailStep[] = []
const NO_IDS: readonly string[] = []

export interface StepsModel {
  offered: readonly MailStep[]
  ticks: Readonly<Record<string, boolean>>
  tick: (id: string, on: boolean) => void
  /** The ones Send would do now, as the reply's card counts them. */
  taken: readonly string[]
  take: (ids: readonly string[]) => void
  /** Done, or not, with the last send. */
  settled: readonly MailStep[]
  settle: (steps: readonly MailStep[]) => void
  retry: (id: string) => Promise<void>
  leave: (id: string) => void
  /** The step being tried again. */
  trying: string | null
}

export function useSteps({ on, threadId, accountId, draftId, open, mine }: {
  on: boolean
  threadId: string
  accountId: string | null
  /** The reply that is ready; null: none. */
  draftId: string | null
  /** The reply is being looked at. */
  open: boolean
  /** The person wrote last: their send may have done something. */
  mine: boolean
}): StepsModel {
  const [offered, setOffered] = useState<{ draft: string; steps: readonly MailStep[] } | null>(null)
  const [ticks, setTicks] = useState<Record<string, boolean>>({})
  const [settled, setSettled] = useState<{ thread: string; steps: readonly MailStep[] } | null>(null)
  const [taken, setTaken] = useState<readonly string[]>(NO_IDS)
  const take = useCallback((ids: readonly string[]) => setTaken((was) => (was.join() === ids.join() ? was : ids)), [])
  const [trying, setTrying] = useState<string | null>(null)
  const now = useRef({ threadId, open })
  now.current = { threadId, open }

  useEffect(() => {
    if (!on || !draftId) return
    let here = true
    void ask(threadId, { draft: draftId, account: accountId, zone: Intl.DateTimeFormat().resolvedOptions().timeZone }).then((steps) => {
      if (!here || !steps) return
      const ticked = !now.current.open
      setTicks((t) => ({ ...Object.fromEntries(steps.map((s) => [s.id, ticked])), ...t }))
      setOffered({ draft: draftId, steps })
    })
    return () => {
      here = false
    }
  }, [on, threadId, accountId, draftId])

  const put = useCallback((thread: string, steps: readonly MailStep[]) => {
    setSettled((s) => {
      const before = s?.thread === thread ? s.steps : []
      const fresh = new Map(steps.map((x) => [x.id, x]))
      return { thread, steps: [...before.map((x) => fresh.get(x.id) ?? x), ...steps.filter((x) => !before.some((b) => b.id === x.id))] }
    })
  }, [])

  useEffect(() => {
    if (!on || !mine) return
    let here = true
    void ask(threadId, {}).then(async (steps) => {
      if (!here || !steps?.length) return
      setSettled((s) => (s?.thread === threadId ? s : { thread: threadId, steps }))
      // Opened while one still runs: how it ends is shown here too.
      const going = steps.filter((s) => s.status === 'running')
      if (!going.length) return
      const ends = await howStepsWent(threadId, going, going)
      if (here) put(threadId, ends)
    })
    return () => {
      here = false
    }
  }, [on, threadId, mine, put])

  return {
    offered: draftId && offered?.draft === draftId ? offered.steps : NO_STEPS,
    ticks,
    tick: useCallback((id: string, value: boolean) => setTicks((t) => ({ ...t, [id]: value })), []),
    taken,
    take,
    settled: settled?.thread === threadId ? settled.steps : NO_STEPS,
    settle: useCallback((steps: readonly MailStep[]) => put(threadId, steps), [put, threadId]),
    retry: useCallback(async (id: string) => {
      setTrying(id)
      const steps = await ask(threadId, { retry: id })
      // No answer isn't "nothing was done": what is kept says how it stands.
      const kept = steps?.length ? steps : ((await ask(threadId, {})) ?? []).filter((s) => s.id === id)
      if (now.current.threadId !== threadId) return
      setTrying(null)
      if (kept.length) put(threadId, kept)
      else toast.error(UNKNOWN)
    }, [put, threadId]),
    leave: useCallback((id: string) => {
      setSettled((s) => s && { ...s, steps: s.steps.filter((x) => x.id !== id) })
      void ask(threadId, { leave: id })
    }, [threadId]),
    trying,
  }
}
