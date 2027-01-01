'use client'

/**
 * Landing demo of a shared context package feeding the live agent on a call:
 * the package as it opens on the app's Knowledge page, in the full-width
 * window (DemoWindow: the package as the active filter, shared
 * with the sales team, one row per piece), and floating over it the live agent's heads-up as
 * the HUD draws it (LiveChatRowView, components/live-chat/live-chat.tsx, on
 * the HUD's glass), each tip lighting the row it was drawn from. Content is
 * FICTIONAL.
 */
import { useEffect, useMemo, useState } from 'react'
import { Users } from 'lucide-react'
import { LiveChatRowView } from '@/components/live-chat/live-chat'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { DEFAULT_ORB_LOOK } from '@/lib/agent-orb/orb-look'
import { GlassBackdrop } from '@/components/agent-ui/glass-backdrop'
import { cn } from '@/lib/utils'
import { DemoWindow } from './demo-window'

const ITEMS = [
  { title: 'Product overview', meta: 'What Atlas Pro is, who it’s for', kind: 'doc' },
  { title: 'Pricing & discounts', meta: 'List prices, floors, approval rules', kind: 'pricing' },
  { title: 'Competitor battlecard', meta: 'BridgeCRM, Northtrail', kind: 'battlecard' },
  { title: 'Objection plays', meta: 'Price, security, timing', kind: 'playbook' },
  { title: 'Demo script', meta: '15-minute walkthrough', kind: 'script' },
  { title: 'Deal history', meta: 'What we promised, what worked, what stalled', kind: 'history' },
]

// Each tip names the piece of the package it came from (an index into ITEMS).
const TIPS: { text: string; item: number; nudge: 'insight' | 'suggestion' | 'reminder' }[] = [
  { text: 'BridgeCRM came up. Lead with the migration story: Atlas imports their data in a day.', item: 2, nudge: 'insight' },
  { text: 'The discount floor is 15%. Anything deeper needs approval, so lead with ROI first.', item: 1, nudge: 'suggestion' },
  { text: 'Security question: the SOC 2 Type II answer is in the overview. Share it now.', item: 0, nudge: 'reminder' },
  { text: 'Close with the ROI walkthrough from the demo script’s last section.', item: 4, nudge: 'suggestion' },
]

const PACKAGE = 'Atlas Pro · Sales Pack'
const TIP_MS = 4200
const AGENT = 'Sales Agent'

export function ContextPackageDemo() {
  const [tip, setTip] = useState(0)
  useEffect(() => {
    const t = setInterval(() => setTip((i) => (i + 1) % TIPS.length), TIP_MS)
    return () => clearInterval(t)
  }, [])
  const avatar = useMemo(() => <AgentOrb look={DEFAULT_ORB_LOOK} state="resting" size={20} />, [])
  const current = TIPS[tip]

  return (
    <div className="relative">
      <DemoWindow title="Knowledge" className="h-[500px]" tabs={[{ label: PACKAGE }, { label: 'All knowledge' }]} activeTab={PACKAGE}>
        <p className="flex items-center gap-1.5 px-6 pb-1 pt-3 text-xs text-muted-foreground">
          <Users className="h-3.5 w-3.5" />
          Shared with Sales
        </p>
        <div className="px-3 pt-1">
          {ITEMS.map((item, i) => (
            <div
              key={item.title}
              className={cn(
                'flex items-center gap-3 rounded-lg px-3 py-2 transition-colors duration-500',
                i === current.item ? 'bg-primary/[0.07] ring-1 ring-primary/25' : '',
              )}
            >
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm font-medium">{item.title}</p>
                <p className="truncate text-xs text-muted-foreground">{item.meta}</p>
              </div>
              <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground">{item.kind}</span>
            </div>
          ))}
        </div>
      </DemoWindow>

      {/* The live agent's heads-up, on the HUD's glass, drawn from the lit row. */}
      <div aria-hidden inert className="pointer-events-none absolute -bottom-3 right-2 isolate w-[330px] max-w-[calc(100%-1rem)] select-none p-2.5 [zoom:0.8] sm:-right-3">
        <GlassBackdrop />
        <div key={tip} className="animate-in fade-in slide-in-from-bottom-1 duration-300">
          <LiveChatRowView row={{ kind: 'say', id: `tip-${tip}`, text: current.text, nudgeKind: current.nudge }} name={AGENT} avatar={avatar} thinking={false} />
        </div>
        <p className="px-1.5 pt-1.5 text-[11px] text-[hsl(0_0%_36%)] dark:text-[hsl(0_0%_72%)]">
          From the package: {ITEMS[current.item].title}
        </p>
      </div>
    </div>
  )
}
