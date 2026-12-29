'use client'

/** A lead's own rows among its contact's properties: can they be texted, and the deal's stage, which closes the lead. */
import * as React from 'react'
import { toast } from '@/lib/toast'
import { MessagesSquare, HandCoins } from 'lucide-react'
import { PropertyRow } from '@/components/views/property-layout'
import { EnumPanelField } from '@/components/views/properties'
import { formatDealValue } from '@/lib/crm/deal-format'
import type { LeadDetail } from '@/lib/leads/types'

/** A stage's dot: the first is where everyone starts, the last open one is close, then won and lost. Pure. */
export function stageDots(stages: LeadDetail['stages']): string[] {
  const open = stages.filter((s) => s.kind === 'open')
  return stages.map((s) => {
    if (s.kind === 'won') return 'bg-emerald-500'
    if (s.kind === 'lost') return 'bg-red-500'
    const i = open.indexOf(s)
    return i === 0 ? 'bg-gray-400' : i === open.length - 1 ? 'bg-amber-500' : 'bg-blue-500'
  })
}

const CAN_TEXT = [
  { value: 'yes', label: 'Can text' },
  { value: 'no', label: 'Don’t text' },
]

export function LeadProperties({ contactId, lead, onLead }: { contactId: string; lead: LeadDetail; onLead: (lead: LeadDetail | null) => void }) {
  const patch = async (body: { can_text?: boolean | null; stage?: string }) => {
    try {
      const res = await fetch(`/api/account/leads/${contactId}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const json = (await res.json().catch(() => ({}))) as { lead?: LeadDetail | null; error?: string }
      if (!res.ok || json.lead === undefined) return void toast.error(json.error ?? 'Your change wasn’t saved')
      onLead(json.lead)
    } catch {
      toast.error('Your change wasn’t saved')
    }
  }
  const dots = stageDots(lead.stages)
  // The row says why: "Can text, said yes on the call".
  const note = lead.can_text_note ? `, ${lead.can_text_note}` : ''
  const canText = lead.can_text === null ? null : lead.can_text ? 'yes' : 'no'
  const value = lead.deal?.value ? formatDealValue(lead.deal.value, lead.deal.currency) : null
  return (
    <>
      <PropertyRow>
        <div data-lead-can-text={canText ?? ''}>
          <EnumPanelField
            value={canText}
            options={CAN_TEXT.map((o) => (o.value === canText ? { ...o, label: o.label + note } : o))}
            onChange={(v) => void patch({ can_text: v === 'yes' ? true : v === 'no' ? false : null })}
            placeholder="Can they be texted?"
            icon={<MessagesSquare className="h-4 w-4 shrink-0 text-muted-foreground" />}
          />
        </div>
      </PropertyRow>
      {lead.stages.length > 0 && (
        <PropertyRow>
          <div data-lead-stage={lead.deal?.stage ?? ''} className="flex min-w-0 items-center">
            <EnumPanelField
              value={lead.deal?.stage ?? null}
              options={lead.stages.map((s, i) => ({ value: s.name, label: s.name, dot: dots[i] }))}
              onChange={(v) => v && void patch({ stage: v })}
              placeholder="Set deal stage"
              icon={<HandCoins className="h-4 w-4 shrink-0 text-muted-foreground" />}
            />
            {value && <span className="shrink-0 pr-2 text-sm text-muted-foreground">{value}</span>}
          </div>
        </PropertyRow>
      )}
    </>
  )
}
