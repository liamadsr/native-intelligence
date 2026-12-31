'use client'

/** "Find people at 14 more hotels": how many at each, who, and what it costs. */
import { useEffect, useState } from 'react'
import { Loader2, Users } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { ESTIMATED_PEOPLE_CALL_DOLLARS, MAX_ENTRIES_PER_TARGETED_RUN } from '@/lib/prospecting/spend'
import type { Icp } from '@/lib/prospecting/types'
import { countOf, dollars, type Noun } from '@/lib/prospecting/words'
import { cn } from '@/lib/utils'
import { FIELD, FILL, SMALL_MAIN } from './look'

export const MIN_PEOPLE_PER_COMPANY = 1
export const MAX_PEOPLE_PER_COMPANY = 10

/** A whole number from 1 to 10; anything unreadable keeps what it was. */
export function clampPeoplePerCompany(raw: string, fallback: number): number {
  const n = Number(raw.trim() || NaN)
  if (!Number.isFinite(n)) return Math.max(MIN_PEOPLE_PER_COMPANY, fallback)
  return Math.min(MAX_PEOPLE_PER_COMPANY, Math.max(MIN_PEOPLE_PER_COMPANY, Math.floor(n)))
}

/** About ten seconds each, said as a range. */
export function peopleMinutes(companies: number): string {
  const low = Math.max(1, Math.floor((companies * 9) / 60))
  return companies <= 5 ? 'under a minute' : `${low} to ${low + 1} minutes`
}

export function PeopleDialog({
  open,
  companyCount,
  capped = false,
  peoplePerCompany,
  noun,
  icp,
  free = false,
  busy = false,
  error = null,
  onCancel,
  onConfirm,
}: {
  open: boolean
  companyCount: number
  /** There are more than one search takes. */
  capped?: boolean
  peoplePerCompany: number
  noun: Noun
  icp: Icp | null
  /** It runs on the person's own plan. */
  free?: boolean
  busy?: boolean
  error?: string | null
  onCancel: () => void
  onConfirm: (peoplePerCompany: number) => void | Promise<void>
}) {
  const [text, setText] = useState(String(Math.max(1, peoplePerCompany)))
  useEffect(() => {
    if (open) setText(String(Math.max(1, peoplePerCompany)))
  }, [open, peoplePerCompany])

  const titles = (icp?.target.buyer_titles ?? []).filter((t) => t.trim() !== '')
  const confirm = () => void onConfirm(clampPeoplePerCompany(text, peoplePerCompany))

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !busy && onCancel()}>
      <DialogContent className="w-[min(460px,calc(100vw-2rem))] max-w-none gap-0 p-6 sm:rounded-3xl">
        <DialogTitle className="pr-8 text-[17px] font-semibold leading-6">Find people at {companyCount === 1 ? `one more ${noun.one}` : `${companyCount} more ${noun.many}`}</DialogTitle>
        <DialogDescription className="mt-1 text-sm leading-[21px]">
          I look on each {noun.one}’s own site and keep people I can place there. Many list nobody, so expect fewer than you ask for.
        </DialogDescription>
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!busy && companyCount > 0) confirm()
          }}
          noValidate
        >
          <label className="mt-2.5 flex items-center justify-between gap-3 text-[14.5px]">
            People at each {noun.one}, up to {MAX_PEOPLE_PER_COMPANY}
            <input
              type="number"
              min={MIN_PEOPLE_PER_COMPANY}
              max={MAX_PEOPLE_PER_COMPANY}
              step="1"
              value={text}
              disabled={busy}
              onChange={(e) => setText(e.target.value)}
              onBlur={() => setText(String(clampPeoplePerCompany(text, peoplePerCompany)))}
              className={cn(FIELD, 'h-[38px] w-[76px] flex-none text-right text-[14.5px] tabular-nums')}
            />
          </label>
          <p className="mt-3 text-[13px] leading-[18px] text-muted-foreground">Looking for</p>
          <ul className="mt-[5px] flex flex-wrap gap-1.5">
            {(titles.length > 0 ? titles : ['Anyone who decides']).map((title) => (
              <li key={title} className={cn('inline-flex h-7 items-center rounded-full px-[11px] text-[13px]', FILL)}>
                {title}
              </li>
            ))}
          </ul>
          {capped && <p className="mt-3 text-[13px] text-muted-foreground">One search looks at {countOf(MAX_ENTRIES_PER_TARGETED_RUN, noun)}. Press again for the rest.</p>}
          {error && (
            <p role="alert" className="mt-3 text-[13px] text-destructive">
              {error}
            </p>
          )}
          <div className="mt-6 flex items-center justify-between gap-3">
            <p className="text-[13px] text-muted-foreground">
              <b className="font-medium text-foreground">{free ? 'No charge' : `About ${dollars(companyCount * ESTIMATED_PEOPLE_CALL_DOLLARS)}`}</b>, {peopleMinutes(companyCount)}
            </p>
            <button type="submit" disabled={busy || companyCount === 0} className={SMALL_MAIN}>
              {busy ? <Loader2 aria-hidden className="animate-spin" /> : <Users aria-hidden />}
              Find people
            </button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
