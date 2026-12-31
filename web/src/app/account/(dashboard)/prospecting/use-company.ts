'use client'

/**
 * The company that is looking, and the searches made for it. Reading a website
 * runs on the server and takes about a minute; the page asks every five
 * seconds until it is done, so a reload in the middle picks it up again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { errorCode, errorMessage, fetchSource, makeKinds, researchSource, type SourcePayload } from './api'
import type { CompanyStage } from './ready-screen'
import { sourceDomainErrorMessage } from './ui-helpers'

const POLL_MS = 5_000
const GIVE_UP_MS = 3 * 60_000

export function useCompany({ enabled }: { enabled: boolean }) {
  /** undefined: not here yet. null: it couldn't be read. */
  const [source, setSource] = useState<SourcePayload | null | undefined>(undefined)
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [suggesting, setSuggesting] = useState(false)
  const [gaveUp, setGaveUp] = useState(false)

  const load = useCallback(async () => {
    try {
      setSource(await fetchSource())
    } catch {
      setSource((was) => was ?? null)
    }
  }, [])

  useEffect(() => {
    if (enabled) void load()
  }, [enabled, load])

  const reading = source?.source?.enrichment_status === 'pending' && !gaveUp
  useEffect(() => {
    if (!enabled || !reading) return
    const until = Date.now() + GIVE_UP_MS
    const timer = setInterval(() => {
      if (Date.now() > until) setGaveUp(true)
      else void load()
    }, POLL_MS)
    return () => clearInterval(timer)
  }, [enabled, reading, load])

  // One small model call per company profile. Asked for once: a refusal leaves
  // the box to type in, and the next visit asks again.
  const asked = useRef<string | null>(null)
  const companyId = source?.source?.id ?? null
  const missing = enabled && !!companyId && !reading && source?.kinds_stale === true
  useEffect(() => {
    if (!missing || !companyId || asked.current === companyId) return
    asked.current = companyId
    setSuggesting(true)
    makeKinds()
      .then((kinds) => setSource((was) => (was?.source?.id === companyId ? { ...was, kinds, kinds_stale: false } : was)))
      .catch(() => {})
      .finally(() => setSuggesting(false))
  }, [missing, companyId])

  const readWebsite = useCallback(async (domain: string): Promise<boolean> => {
    setSending(true)
    setError(null)
    setGaveUp(false)
    try {
      const next = await researchSource(domain)
      asked.current = null
      setSource(next)
      return true
    } catch (err) {
      setError(sourceDomainErrorMessage(errorCode(err), errorMessage(err, 'I couldn’t read that website. Try again.')))
      return false
    } finally {
      setSending(false)
    }
  }, [])

  const saveWhatWeDo = useCallback(
    async (does: string): Promise<boolean> => {
      setSending(true)
      setError(null)
      try {
        const kinds = await makeKinds(does)
        asked.current = companyId
        setSource((was) => was && { ...was, kinds, kinds_stale: false })
        void load()
        return true
      } catch (err) {
        setError(errorMessage(err, 'That didn’t save. Try again.'))
        return false
      } finally {
        setSending(false)
      }
    },
    [companyId, load],
  )

  const company = source?.source ?? null
  const stage: CompanyStage = !company
    ? 'no_company'
    : reading
      ? 'reading'
      : source?.kinds || source?.kinds_stale
        ? 'ready'
        : // Never read, so there is nothing it "couldn't tell".
          company.enrichment_status
          ? 'unknown'
          : 'no_company'

  /** Still being read after three minutes: nobody knows what it says yet. */
  const slow = gaveUp && company?.enrichment_status === 'pending'

  return { slow, source: source ?? null, loaded: source !== undefined, stage, sending, error, suggesting, reload: load, readWebsite, saveWhatWeDo }
}
