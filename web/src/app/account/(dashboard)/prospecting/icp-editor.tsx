'use client'

import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { sourceHost } from '@/lib/crm/enrichment-details'
import type { IcpProvenance, IcpProvenanceMap } from '@/lib/prospecting/icp'
import type { Icp } from '@/lib/prospecting/types'
import { FILL } from './look'

/** Where a filled-in field came from, with a link when one page said it. */
export function ProvenanceLine({ provenance }: { provenance?: IcpProvenance }) {
  if (!provenance || provenance.from !== 'company_profile') return null
  const host = sourceHost(provenance.source_url)
  return (
    <p className="mt-1 flex items-center gap-[5px] text-xs leading-[17px] text-muted-foreground">
      <span aria-hidden="true" className="size-1.5 shrink-0 rounded-full bg-emerald-500" />
      {provenance.source_url ? (
        <a href={provenance.source_url} target="_blank" rel="noopener noreferrer" className="hover:text-foreground hover:underline">
          From {host ?? 'your website'}
        </a>
      ) : (
        'From your company profile'
      )}
    </p>
  )
}

/**
 * The whole search as a form: who to look for, what to avoid, and what we know
 * about the company that is looking. Shown in All choices for a new list and
 * under "Change who to look for" on one that is there. Every field saves into
 * the same `Icp`; the caller decides when that is stored.
 */

/** "11-50" as people say it. Anything else stays as it was typed. */
export function sizeWords(band: string): string {
  const range = /^\s*([\d,]+)\s*(?:-|–|to)\s*([\d,]+)\s*$/.exec(band)
  if (range) return `${range[1]} to ${range[2]} people`
  const more = /^\s*([\d,]+)\s*\+\s*$/.exec(band)
  return more ? `${more[1]} people or more` : band
}

const LABEL = 'block text-[13px] leading-[18px] text-muted-foreground'

export function IcpProseField({
  label,
  value,
  placeholder,
  provenance,
  rows = 2,
  onChange,
}: {
  label: string
  value: string
  placeholder: string
  provenance?: IcpProvenance
  rows?: number
  onChange: (next: string) => void
}) {
  const area = useRef<HTMLTextAreaElement>(null)
  // As tall as its text: a line when it is one line.
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${el.scrollHeight}px`
  }, [value])
  return (
    <div className="py-[9px]">
      <label className="block">
        <span className={LABEL}>{label}</span>
        <textarea
          ref={area}
          rows={value ? rows : 1}
          value={value}
          placeholder={placeholder}
          onChange={(e) => onChange(e.target.value)}
          className="mt-0.5 block w-full resize-none rounded-md bg-transparent text-[14.5px] leading-[21px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-4 focus-visible:ring-offset-background"
        />
      </label>
      <ProvenanceLine provenance={provenance} />
    </div>
  )
}

export function IcpChipField({
  label,
  values,
  placeholder = 'Add',
  provenance,
  words = (value) => value,
  autoFocus,
  onChange,
}: {
  label: string
  values: string[]
  /** Before there is one. */
  placeholder?: string
  provenance?: IcpProvenance
  /** How a value reads on its chip. */
  words?: (value: string) => string
  autoFocus?: boolean
  onChange: (next: string[]) => void
}) {
  const [draft, setDraft] = useState('')

  const add = (raw: string) => {
    const seen = new Set(values.map((v) => v.toLowerCase()))
    const next = [...values]
    for (const part of raw.split(',').map((p) => p.trim())) {
      if (!part || seen.has(part.toLowerCase())) continue
      seen.add(part.toLowerCase())
      next.push(part)
    }
    if (next.length !== values.length) onChange(next)
    setDraft('')
  }

  return (
    <div className="py-[9px]">
      <span className={LABEL}>{label}</span>
      <div className="mt-[5px] flex flex-wrap gap-1.5">
        {values.map((value, i) => (
          <span key={`${value}-${i}`} className={cn('inline-flex h-7 max-w-full items-center gap-1 rounded-full pl-[11px] pr-[5px] text-[13px]', FILL)}>
            <span className="truncate">{words(value)}</span>
            <button
              type="button"
              onClick={() => onChange(values.filter((_, j) => j !== i))}
              aria-label={`Remove ${words(value)}`}
              className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-foreground/[0.08] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
            >
              <X className="size-[11px]" />
            </button>
          </span>
        ))}
        <input
          value={draft}
          autoFocus={autoFocus}
          aria-label={`Add to ${label}`}
          placeholder={values.length === 0 ? placeholder : 'Add'}
          onChange={(e) => {
            if (e.target.value.includes(',')) add(e.target.value)
            else setDraft(e.target.value)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              add(draft)
            }
            if (e.key === 'Backspace' && draft === '' && values.length > 0) onChange(values.slice(0, -1))
          }}
          onBlur={() => add(draft)}
          className="h-7 w-[120px] rounded-md bg-transparent text-[13px] text-foreground outline-none placeholder:text-muted-foreground focus-visible:ring-2 focus-visible:ring-ring"
        />
      </div>
      <ProvenanceLine provenance={provenance} />
    </div>
  )
}

export function IcpSection({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="mt-[18px]">
      <h3 className="mb-0.5 text-[15px] font-semibold leading-[21px]">{title}</h3>
      {children}
    </section>
  )
}

export function IcpEditor({
  icp,
  provenance,
  heading,
  focus = null,
  children,
  onChange,
}: {
  icp: Icp
  provenance: IcpProvenanceMap
  /** Over the first fields. Left out where the window's own title says it. */
  heading?: string
  focus?: 'where' | 'who' | null
  /** Between who to look for and what to avoid: who to skip, on a new list. */
  children?: React.ReactNode
  onChange: (next: Icp) => void
}) {
  const target = <K extends keyof Icp['target']>(key: K, value: Icp['target'][K]) => onChange({ ...icp, target: { ...icp.target, [key]: value } })
  const anti = <K extends keyof Icp['anti']>(key: K, value: Icp['anti'][K]) => onChange({ ...icp, anti: { ...icp.anti, [key]: value } })

  const first = (
    <>
      <IcpProseField label="Who" value={icp.target.description} placeholder="Say it in your own words" provenance={provenance['target.description']} rows={1} onChange={(v) => target('description', v)} />
      <IcpChipField label="Where" values={icp.target.geographies} placeholder="Anywhere" autoFocus={focus === 'where'} provenance={provenance['target.geographies']} onChange={(v) => target('geographies', v)} />
      <IcpChipField label="Who to reach" values={icp.target.buyer_titles} placeholder="Anyone who decides" autoFocus={focus === 'who'} provenance={provenance['target.buyer_titles']} onChange={(v) => target('buyer_titles', v)} />
      <IcpChipField label="Kind of business" values={icp.target.industries} provenance={provenance['target.industries']} onChange={(v) => target('industries', v)} />
      <IcpChipField label="Size" values={icp.target.employee_bands} placeholder="Any size" words={sizeWords} provenance={provenance['target.employee_bands']} onChange={(v) => target('employee_bands', v)} />
      <IcpChipField label="What they’d use you for" values={icp.target.use_cases} provenance={provenance['target.use_cases']} onChange={(v) => target('use_cases', v)} />
      <IcpChipField label="Businesses like these" values={icp.target.comparables} placeholder="Name a few" provenance={provenance['target.comparables']} onChange={(v) => target('comparables', v)} />
    </>
  )

  return (
    <div>
      {heading ? <IcpSection title={heading}>{first}</IcpSection> : first}
      {children}
      <IcpSection title="What to avoid">
        <IcpChipField label="Never these kinds" values={icp.anti.exclude_industries} placeholder="None" onChange={(v) => anti('exclude_industries', v)} />
        <IcpChipField label="Never these words" values={icp.anti.exclude_keywords} placeholder="None" onChange={(v) => anti('exclude_keywords', v)} />
        <IcpChipField label="Competitors" values={icp.target.competitors} placeholder="Name them" provenance={provenance['target.competitors']} onChange={(v) => target('competitors', v)} />
        <IcpProseField label="Anything else to avoid" value={icp.anti.notes} placeholder="Say it in your own words" rows={1} onChange={(v) => anti('notes', v)} />
        <IcpProseField label="Words to add to every search" value={icp.search_hint} placeholder="None" rows={1} onChange={(v) => onChange({ ...icp, search_hint: v })} />
      </IcpSection>
      <IcpSection title="About you">
        <IcpProseField label="What you do" value={icp.source.what_we_sell} placeholder="Say it in a sentence" rows={1} provenance={provenance['source.what_we_sell']} onChange={(v) => onChange({ ...icp, source: { ...icp.source, what_we_sell: v } })} />
        <IcpChipField label="Customers you have" values={icp.source.our_customers} placeholder="Name a few" provenance={provenance['source.our_customers']} onChange={(v) => onChange({ ...icp, source: { ...icp.source, our_customers: v } })} />
      </IcpSection>
    </div>
  )
}
