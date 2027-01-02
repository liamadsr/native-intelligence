'use client'

/** "How Maya got here", over a chat from the website. Nothing where the visit isn't known. */
import { ChevronRight } from 'lucide-react'
import { Fragment } from 'react'
import { Pill } from '@/components/keep-website/parts'
import { openTarget } from '@/lib/chat-cards/open-card'
import { lasted } from '@/lib/site-visits/days'
import { fromWords, sourceName } from '@/lib/site-visits/sources'
import type { VisitView } from '@/lib/site-visits/types'
import { agoWords, clockIn } from './parts'
import { useRead, VISITS_URL } from './use-visits'

const SHOWN = 6
/** `live`: the chat is still open, so the visit may go on. */
export function HowTheyGotHere({ chat, name, live }: { chat: string; name: string | null; live: boolean }) {
  const { data: v } = useRead<VisitView>(`${VISITS_URL}?chat=${chat}`, live)
  if (!v?.own.length) return null
  const steps = v.own.filter((s) => s.kind === 'page')
  const skipped = Math.max(0, steps.length - SHOWN)
  const clock = clockIn(v.own[0].at, v.zone)
  const title = `How ${name ?? 'they'} got here`
  const next = <ChevronRight aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
  return (
    <section aria-label={title} data-visit-strip="" className="mt-3 rounded-[14px] border border-foreground/[0.1] px-3.5 py-3 text-[13.5px] leading-[21px]">
      <div className="flex items-center gap-2.5">
        <h2 className="min-w-0 flex-1 truncate font-semibold leading-5">{title}</h2>
        <Pill size="sm" variant="ghost" onClick={() => openTarget({ type: 'website_visit', id: v.id }, { from: 'website-chat' })}>See the visit</Pill>
      </div>
      <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1">
        <span><span className="font-medium">{sourceName(v.source)}</span> <span className="text-muted-foreground">{clock}</span></span>
        {skipped > 0 && <>{next}<span className="text-muted-foreground">{skipped} more</span></>}
        {steps.slice(skipped).map((s, i) => (
          <Fragment key={`${s.at}-${i}`}>
            {next}
            <span><span className="font-medium">{s.title.replace(/, again$/, '')}</span> <span className="text-muted-foreground">{s.open ? 'now' : lasted(s.seconds ?? 0)}</span></span>
          </Fragment>
        ))}
      </div>
      {v.before && <p className="mt-1 text-[13px] leading-[19px] text-muted-foreground">Also here {agoWords(v.before.at, v.zone)}, {fromWords(v.before.source)}.</p>}
    </section>
  )
}
