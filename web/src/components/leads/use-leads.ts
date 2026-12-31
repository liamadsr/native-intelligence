'use client'

/**
 * Reading leads on the screen. The table has no realtime of its own: whatever
 * changes a lead touches its contact too (lib/leads/store.ts), so a contact's
 * event reads it again.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useEntityListSync } from '@/hooks/use-entity-sync'
import type { LeadDetail, LeadListItem } from '@/lib/leads/types'

/** The minute, for the clocks. */
export function useMinute(): number {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

export function useLeads() {
  const [leads, setLeads] = useState<LeadListItem[]>([])
  const [nudgeMinutes, setNudgeMinutes] = useState<number | null>(120)
  const [notSetUp, setNotSetUp] = useState(false)
  const [loading, setLoading] = useState(true)
  const [failed, setFailed] = useState(false)
  const seq = useRef(0)
  const reload = useCallback(async () => {
    const n = ++seq.current
    try {
      const res = await fetch('/api/account/leads')
      const json = (await res.json().catch(() => null)) as { leads?: LeadListItem[]; nudge_minutes?: number | null; not_set_up?: boolean } | null
      if (n !== seq.current) return
      if (!res.ok || !json?.leads) return setFailed(true)
      setLeads(json.leads)
      setNudgeMinutes(json.nudge_minutes ?? null)
      setNotSetUp(json.not_set_up === true)
      setFailed(false)
    } catch {
      if (n === seq.current) setFailed(true)
    } finally {
      if (n === seq.current) setLoading(false)
    }
  }, [])
  useEffect(() => void reload(), [reload])
  // A deal's stage closes a lead: its row is a table's (`data_row`).
  useEntityListSync(['contact', 'data_row'], () => void reload(), { debounceMs: 800 })
  return { leads, nudgeMinutes, notSetUp, loading, failed, reload }
}

/** One contact's lead; null while it is read, and for someone who never got in touch. */
export function useLead(contactId: string) {
  const [lead, setLead] = useState<LeadDetail | null>(null)
  const current = useRef(contactId)
  current.current = contactId
  const seq = useRef(0)
  // What the page itself just did is newer than any read still on its way.
  const put = useCallback((next: LeadDetail | null) => {
    seq.current++
    setLead(next)
  }, [])
  const reload = useCallback(async () => {
    const n = ++seq.current
    try {
      const res = await fetch(`/api/account/leads/${contactId}`)
      if (!res.ok || current.current !== contactId) return
      const json = (await res.json()) as { lead: LeadDetail | null }
      if (current.current === contactId && n === seq.current) setLead(json.lead)
    } catch {
      /* The page is the contact's: it stands without its lead. */
    }
  }, [contactId])
  useEffect(() => {
    setLead(null)
    void reload()
  }, [reload])
  useEntityListSync(['contact', 'contact_interaction', 'data_row', 'email_draft'], () => void reload(), {
    debounceMs: 800,
    match: (d) => {
      if (d.entityType === 'contact') return !('id' in d) || !d.id || d.id === contactId
      if (d.entityType === 'contact_interaction') return !d.fields || d.fields.contact_id === contactId
      return true
    },
  })
  // A reply being written: its end is an event like any other, and this is for the one that is lost.
  const writing = lead?.writing === true
  useEffect(() => {
    if (!writing) return
    const timer = setInterval(() => void reload(), 10_000)
    return () => clearInterval(timer)
  }, [writing, reload])
  return { lead, setLead: put, reload }
}
