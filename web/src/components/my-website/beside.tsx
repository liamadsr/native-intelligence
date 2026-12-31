'use client'

/** A new website beside the one it was made from: the two pages, and where each old page went. */
import * as React from 'react'
import type { Went } from '@/lib/sites/old/went'
import type { SiteView } from '@/lib/sites/view-types'
import { cn } from '@/lib/utils'
import { OldFrame } from './bring'
import { SiteFrame, type Screen } from './site-frame'

export function useWent(on: boolean, stamp: string): Went | null {
  const [went, setWent] = React.useState<Went | null>(null)
  React.useEffect(() => {
    if (!on) return setWent(null)
    let gone = false
    void fetch('/api/account/my-website/old')
      .then(async (res) => (res.ok ? ((await res.json()) as Went) : null))
      .catch(() => null)
      .then((next) => !gone && setWent(next))
    return () => {
      gone = true
    }
  }, [on, stamp])
  return went
}

export function BesideOld({ from, went, slug, html, screen, title, onPage }: { from: NonNullable<SiteView['from']>; went: Went | null; slug: string; html: string; screen: Screen; title: string; onPage: (slug: string) => void }) {
  const side = 'flex min-w-0 flex-1 flex-col gap-2'
  const label = (name: string, line: string) => (
    <p className="flex items-baseline gap-2 text-[13px]">
      <span className="font-medium">{name}</span>
      <span className="min-w-0 truncate text-muted-foreground">{line}</span>
    </p>
  )
  return (
    <div className="flex items-start gap-4">
      <div className={side}>
        {label('Old', from.host)}
        <OldFrame url={went?.beside[slug] ?? from.url} frame={from.frame} width={screen === 'phone' ? 390 : 1232} />
      </div>
      <div className={side}>
        {label('New', 'Only you can see it')}
        <SiteFrame html={html} screen={screen} title={title} onPage={onPage} />
      </div>
    </div>
  )
}

export function WhereItWent({ went }: { went: Went }) {
  const [open, setOpen] = React.useState(false)
  const cell = 'border-t border-foreground/[0.08] py-2.5 text-sm leading-5'
  return (
    <section aria-label="What went where" className="pt-3">
      <h2 className="pb-2 text-sm font-semibold">What went where</h2>
      <ul>
        {went.rows.map((r) => (
          <li key={r.url} className={cn('grid grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)] gap-3', cell)}>
            <span className="break-words font-medium">{r.title}</span>
            <span className="break-words text-muted-foreground">{r.to ? `${r.to.title}${r.to.part ? `, under “${r.to.part}”` : ''}` : 'Left out'}</span>
          </li>
        ))}
      </ul>
      {!!went.cut.length && (
        <>
          <button type="button" aria-expanded={open} className="mt-3 text-sm underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" onClick={() => setOpen(!open)}>
            {open ? 'Hide what was cut' : 'Show me what you cut'}
          </button>
          {open && <ul className="mt-2 flex flex-col gap-1.5 text-sm leading-[22px] text-muted-foreground">{went.cut.map((c) => <li key={c} className="break-words">{c}</li>)}</ul>}
        </>
      )}
    </section>
  )
}
