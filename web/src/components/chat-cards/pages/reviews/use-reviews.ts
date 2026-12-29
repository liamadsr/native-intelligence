'use client'

/**
 * The Reviews page's pull requests, read live from GitHub: every open one,
 * page after page, and beside them the closed ones, 20 at a time as the
 * person asks. Reading again keeps what is on screen until the answer is in.
 *
 * GitHub works out whether one merges only when asked, so some first come
 * back "unknown": while any is, the open ones are asked for again, three
 * times at most. Its search also trails a merge by a few seconds: one merged
 * from here is closed at once (`merged`), whatever the search still says.
 */
import * as React from 'react'
import { mergeUnknown } from '@/lib/github/needs-you'
import type { ReviewPr } from '@/lib/github/reviews'

interface Answer {
  total?: number
  cursor?: string | null
  prs?: ReviewPr[]
  error?: string
  code?: string
}

export interface ReviewsError {
  message: string
  code?: string
}

class Refused extends Error {
  constructor(public readonly say: ReviewsError) {
    super(say.message)
  }
}

/** The most pages of open ones a page reads (30 a page). */
const MAX_OPEN_PAGES = 10
const ASK_AGAIN_MS = [3_000, 8_000, 20_000]

async function readPage(query: string, state: 'open' | 'closed', after: string | null): Promise<Answer> {
  let res: Response
  try {
    res = await fetch(`/api/account/github/reviews?${query}&state=${state}${after ? `&after=${encodeURIComponent(after)}` : ''}`)
  } catch {
    throw new Refused({ message: 'Could not reach the server.' })
  }
  const json = (await res.json().catch(() => ({}))) as Answer
  if (!res.ok) throw new Refused({ message: json.error ?? 'Could not load your pull requests.', code: json.code })
  return json
}

const refusal = (err: unknown): ReviewsError => (err instanceof Refused ? err.say : { message: 'Could not load your pull requests.' })
const join = (a: readonly ReviewPr[], b: readonly ReviewPr[]): ReviewPr[] => [...new Map([...a, ...b].map((p) => [p.id, p])).values()]

interface Closed {
  prs: ReviewPr[]
  cursor: string | null
  total: number
  loading: boolean
  /** The first of them were asked for, and GitHub answered or refused. */
  read: boolean
  failed: boolean
}
const NO_CLOSED: Closed = { prs: [], cursor: null, total: 0, loading: true, read: false, failed: false }

export function useReviews(query: string) {
  const [open, setOpen] = React.useState<ReviewPr[]>([])
  const [closed, setClosed] = React.useState<Closed>(NO_CLOSED)
  /** The query whose open ones are all in. */
  const [openReadFor, setOpenReadFor] = React.useState<string | null>(null)
  const openRead = openReadFor === query
  const [loading, setLoading] = React.useState(true)
  const [reading, setReading] = React.useState(true)
  const [error, setError] = React.useState<ReviewsError | null>(null)
  const [mergedHere, setMergedHere] = React.useState<ReviewPr[]>([])
  const seq = React.useRef(0)
  const asks = React.useRef(0)

  const readOpen = React.useCallback(
    async (n: number, fresh: boolean) => {
      let all: ReviewPr[] = []
      let after: string | null = null
      for (let page = 0; page < MAX_OPEN_PAGES; page++) {
        const answer: Answer = await readPage(query, 'open', after)
        if (n !== seq.current) return
        all = join(all, answer.prs ?? [])
        after = answer.cursor ?? null
        if (fresh) {
          setOpen(all)
          setLoading(false)
        }
        if (!after) break
      }
      setOpen(all)
      setOpenReadFor(query)
      setLoading(false)
    },
    [query],
  )

  const load = React.useCallback(
    async (fresh: boolean) => {
      const n = ++seq.current
      asks.current = 0
      setReading(true)
      setError(null)
      if (fresh) {
        setOpen([])
        setOpenReadFor(null)
        setMergedHere([])
        setClosed(NO_CLOSED)
        setLoading(true)
      } else {
        // No next page while the first is read again: its cursor is the old list's.
        setClosed((c) => ({ ...c, loading: true, failed: false }))
      }
      const openDone = readOpen(n, fresh).catch((err) => {
        if (n !== seq.current) return
        setError(refusal(err))
        setLoading(false)
      })
      const closedDone = readPage(query, 'closed', null).then(
        (a) => {
          if (n === seq.current) setClosed({ prs: a.prs ?? [], cursor: a.cursor ?? null, total: a.total ?? 0, loading: false, read: true, failed: false })
        },
        () => {
          if (n === seq.current) setClosed((c) => ({ ...c, loading: false, read: true, failed: true }))
        },
      )
      await Promise.all([openDone, closedDone])
      if (n === seq.current) setReading(false)
    },
    [query, readOpen],
  )

  React.useEffect(() => {
    void load(true)
  }, [load])

  const { cursor, loading: closedLoading } = closed
  const moreClosed = React.useCallback(async () => {
    if (!cursor || closedLoading) return
    const n = seq.current
    setClosed((c) => ({ ...c, loading: true, failed: false }))
    try {
      const a = await readPage(query, 'closed', cursor)
      if (n === seq.current) setClosed((c) => ({ ...c, prs: join(c.prs, a.prs ?? []), cursor: a.cursor ?? null, loading: false }))
    } catch {
      if (n === seq.current) setClosed((c) => ({ ...c, loading: false, failed: true }))
    }
  }, [query, cursor, closedLoading])

  // Whether some still have to be asked about again.
  const unknown = open.some((p) => !p.draft && mergeUnknown(p))
  React.useEffect(() => {
    if (!unknown || !openRead || reading) return
    const wait = ASK_AGAIN_MS[asks.current]
    if (wait === undefined) return
    const timer = setTimeout(() => {
      asks.current += 1
      // Quietly: a failure leaves the rows as they are.
      void readOpen(seq.current, false).catch(() => {})
    }, wait)
    return () => clearTimeout(timer)
    // `open` too: each answer still unknown sets the next, longer wait.
  }, [unknown, openRead, reading, open, readOpen])

  const merged = React.useCallback(
    (pr: ReviewPr) => {
      setMergedHere((all) => join(all, [{ ...pr, state: 'merged', updatedAt: new Date().toISOString() }]))
      void load(false)
    },
    [load],
  )

  // One merged from here is closed even where the search still lists it as open, or no longer lists it at all.
  const prs = React.useMemo(() => {
    const here = new Map(mergedHere.map((p) => [p.id, p]))
    return join(mergedHere, join(closed.prs, open)).map((p) => (p.state === 'open' ? (here.get(p.id) ?? p) : p))
  }, [open, closed.prs, mergedHere])

  return { prs, closed, loading, openRead, reading, error, reload: React.useCallback(() => void load(false), [load]), moreClosed, merged }
}
