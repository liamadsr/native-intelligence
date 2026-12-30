'use client'

/** The Website page before there is one: what goes on it, and the one button that makes it. */
import * as React from 'react'
import { Building2, CircleDot, Image as ImageIcon, Tag, type LucideIcon } from 'lucide-react'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { askInChat } from '@/lib/chat/ask-in-chat'
import { openHomeThread } from '@/lib/chat/home-thread-client'
import type { SiteView } from '@/lib/sites/view-types'
import { Pill } from './parts'

const PLACES = ['GitHub', 'WordPress', 'Shopify', 'Webflow', 'Wix'] as const

function Row({ icon: Icon, title, line, action }: { icon: LucideIcon; title: string; line: string; action?: { label: string; run: () => void } }) {
  return (
    <li className="flex min-h-14 items-center gap-3 border-t border-foreground/[0.08] py-2.5">
      <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.75} />
      <div className="min-w-0 flex-1 text-sm leading-5">
        <p className="font-medium">{title}</p>
        <p className="line-clamp-2 text-muted-foreground">{line}</p>
      </div>
      {action && (
        <Pill size="sm" variant="secondary" aria-label={`${action.label}: ${title}`} onClick={action.run}>
          {action.label}
        </Pill>
      )}
    </li>
  )
}

export function SiteStart({ view, busy, inFront, onMake, onPhotos }: { view: SiteView; busy: boolean; inFront: boolean; onMake: () => void; onPhotos: () => void }) {
  const [asking, setAsking] = React.useState(false)
  const { start, canChange } = view
  const photos = start.photos
  const change = (label: string, run: () => void) => (canChange ? { label, run } : undefined)
  return (
    <div data-site-start="" className="mx-auto flex w-full max-w-[600px] flex-col items-center px-4 pb-12 pt-11 text-center">
      <AgentOrb state="resting" size={56} watched={inFront} />
      <h1 className="mt-5 text-balance font-heading text-[32px] font-light leading-[38px] sm:text-[40px] sm:leading-[46px]">Your website, made for you</h1>
      <p className="mt-3 max-w-[420px] text-base leading-[25px] text-muted-foreground">Your agent writes it and puts it together from what it knows about your business. You look first, then it goes online.</p>
      {view.site?.said && (
        <p role="status" className="mt-5 max-w-[460px] rounded-2xl bg-foreground/[0.05] px-4 py-3 text-sm leading-[22px]">
          {view.site.said}
        </p>
      )}
      <div className="mt-8 w-full text-left">
        <h2 className="pb-2 text-sm font-semibold">What goes on it</h2>
        <ul>
          <Row icon={Building2} title={start.name} line={start.facts ?? 'Your name, your address and your hours'} action={change('Change', () => askInChat('Our address and hours are…'))} />
          <Row icon={Tag} title="What you sell" line={start.told.length ? start.told.join(' · ') : 'Tell your agent what it is and what it costs'} action={change(start.told.length ? 'Change' : 'Tell it', () => askInChat('We sell…, and it costs…'))} />
          <Row icon={CircleDot} title="What people do on it" line="They write to you with a short form. It lands in Leads." action={change('Change', () => askInChat('People should be able to…'))} />
          <Row icon={ImageIcon} title="Photos" line={photos ? `${photos} so far. Without any, the page is words and color.` : 'None yet. Without any, the page is words and color.'} action={change('Add photos', onPhotos)} />
        </ul>
      </div>
      {canChange ? (
        <div className="mt-7 flex flex-wrap justify-center gap-2">
          <Pill className="h-11 px-6" disabled={busy} onClick={onMake}>
            Make my website
          </Pill>
          <Pill variant="ghost" className="h-11 px-5" onClick={() => setAsking(true)}>
            I already have one
          </Pill>
        </div>
      ) : (
        <p className="mt-7 text-sm text-muted-foreground">The workspace’s owner or an admin can make it.</p>
      )}
      <Dialog open={asking} onOpenChange={setAsking}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Where is it now?</DialogTitle>
            <DialogDescription>Your agent can change it for you where it is. You don’t have to move.</DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            {[...PLACES, 'Not sure'].map((p) => (
              <Pill
                key={p}
                variant="secondary"
                onClick={() => {
                  setAsking(false)
                  openHomeThread({ text: p === 'Not sure' ? 'I already have a website, but I’m not sure where it’s hosted. Can you help me connect it?' : `I already have a website on ${p}. Can you help me connect it?` })
                }}
              >
                {p}
              </Pill>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
