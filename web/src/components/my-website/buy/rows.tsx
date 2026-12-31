'use client'

import * as React from 'react'
import { cn } from '@/lib/utils'

/** A part of the page with its lines: "What you pay", "Who owns it". */
export function Rows({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title}>
      <h2 className="pb-2 text-[15px] font-medium leading-6">{title}</h2>
      <dl>{children}</dl>
    </section>
  )
}
export function Row({ label, value, sub, action, plain = false }: { label: string; value: React.ReactNode; sub?: string; action?: React.ReactNode; plain?: boolean }) {
  return (
    <div className={cn('flex min-h-[46px] items-center gap-x-3 border-t border-foreground/[0.1] py-2 text-sm leading-5', plain && 'first:border-t-0')}>
      <div className="flex min-w-0 flex-1 flex-wrap gap-x-4">
        <dt className="w-[150px] shrink-0 text-muted-foreground max-md:w-full">{label}</dt>
        <dd className="min-w-0 flex-1 break-words">
          {value}
          {sub && <span className="block text-[13px] text-muted-foreground">{sub}</span>}
        </dd>
      </div>
      {action}
    </div>
  )
}
