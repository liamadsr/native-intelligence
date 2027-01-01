'use client'

/** The look of every page a texted link opens: the moving orb, a headline, and one thing to do. */
import type { ReactNode } from 'react'
import { AgentOrb, type OrbState } from '@/components/agent-orb/agent-orb'

export function OrbScreen({ orb, title, children }: { orb: OrbState; title: string; children?: ReactNode }) {
  return (
    <main className="flex min-h-dvh flex-col items-center bg-background px-6 pt-[14dvh] pb-10 text-center text-foreground">
      <AgentOrb state={orb} size={132} />
      <h1 className="mt-10 max-w-xl font-heading text-4xl font-light tracking-tight text-balance break-words sm:text-5xl">{title}</h1>
      {children}
    </main>
  )
}

/** The one button these pages have. */
export const ORB_BUTTON = 'h-auto min-h-14 w-full rounded-full px-6 py-3 text-lg break-words whitespace-normal'
