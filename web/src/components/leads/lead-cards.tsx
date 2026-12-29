'use client'

/** The two other cards at the top of a lead's page: a finished booking, and "is this the same person?". */
import * as React from 'react'
import { CalendarCheck, Users } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LeadClockChip } from '@/components/views/list/lead-cell'
import { openEntity } from '@/lib/entities/actions'
import { firstName, leadClock, leadWaysIn, type LeadDetail } from '@/lib/leads/types'

const CARD = 'space-y-3 rounded-xl border border-border bg-muted/30 p-4'
export const LEAD_CHIP = 'inline-flex shrink-0 items-center gap-1 rounded-full border border-border/60 bg-muted/40 px-2 py-0.5 text-[11px] font-normal text-muted-foreground whitespace-nowrap'

/** Where they came from, under the name: every way in, the first one first. */
export function LeadWaysChip({ lead }: { lead: LeadDetail }) {
  return (
    <span data-lead-ways="" className={LEAD_CHIP}>
      {leadWaysIn(lead.source, lead.later_sources)}
    </span>
  )
}

/** Booked: when they are expected, and that nothing is needed. */
export function LeadBookedCard({ name, lead }: { name: string; lead: LeadDetail }) {
  if (lead.group !== 'booked' || !lead.booking) return null
  const at = new Date(lead.booking.at)
  const when = `${at.toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' })} at ${at.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' }).replace(':00', '')}`
  const clock = leadClock({ group: 'booked', waiting_since: null, booked_for: lead.booking.at }, 0, null)
  return (
    <section data-lead-booked="" aria-label="Booked" className={CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <CalendarCheck aria-hidden className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
        <p className="min-w-0 flex-1 text-sm font-medium">{firstName(name)} booked</p>
        {clock && <LeadClockChip clock={clock} chipClass={LEAD_CHIP} />}
      </div>
      <p className="break-words text-sm leading-relaxed">
        {when}.{lead.booking.what ? ` ${lead.booking.what.replace(/[.\s]+$/, '')}.` : ''}
      </p>
      <p className="text-sm text-muted-foreground">Nothing to answer.</p>
    </section>
  )
}

/** Someone already in the contacts has this name: only the person knows. Until they say, both stay. */
export function SamePersonCard({ contactId, name, lead, onLead }: { contactId: string; name: string; lead: LeadDetail; onLead: (lead: LeadDetail | null) => void }) {
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const other = lead.maybe_same_as
  if (!other) return null

  const ask = async (url: string, method: string, body: unknown): Promise<{ lead?: LeadDetail | null } | null> => {
    setBusy(true)
    setFailed(null)
    try {
      const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = (await res.json().catch(() => ({}))) as { lead?: LeadDetail | null; error?: string }
      if (res.ok) return json
      setFailed(json.error ?? 'That didn’t work. Try again')
    } catch {
      setFailed('Could not reach the server. Try again')
    } finally {
      setBusy(false)
    }
    return null
  }
  // The one already there keeps their history and gets this lead; its page opens in place of this one.
  const same = async () => {
    if (await ask(`/api/account/contacts/${other.id}/merge`, 'POST', { source_id: contactId })) openEntity({ type: 'contact', id: other.id, label: other.name })
  }
  const apart = async () => {
    const json = await ask(`/api/account/leads/${contactId}`, 'PATCH', { maybe_same_as: null })
    if (json?.lead !== undefined) onLead(json.lead)
  }

  return (
    <section data-lead-same="" aria-label="Is this the same person?" className={CARD}>
      <div className="flex items-center gap-2.5">
        <Users aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <p className="min-w-0 flex-1 text-sm font-medium">Is this the same {name}?</p>
      </div>
      <ul className="space-y-1 text-sm leading-relaxed">
        {other.evidence.map((line) => (
          <li key={line} className="break-words">
            {line}
          </li>
        ))}
      </ul>
      <p className="text-sm text-muted-foreground">Until you say, they stay two rows.</p>
      {failed && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {failed}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" onClick={() => void same()} disabled={busy}>
          Yes, same person
        </Button>
        <Button size="sm" variant="secondary" onClick={() => void apart()} disabled={busy}>
          No, keep them apart
        </Button>
      </div>
    </section>
  )
}
