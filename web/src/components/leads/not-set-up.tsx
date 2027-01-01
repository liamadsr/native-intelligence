'use client'

/** Leads before anyone can get in: the ways to connect, instead of an empty list. */
import * as React from 'react'
import { FileText, Mail, Phone } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { openTarget } from '@/lib/chat-cards/open-card'
import { useSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'

const WAYS = [
  { icon: Mail, title: 'Your email', line: 'New people who write to you about work.', button: 'Connect email', settings: 'integrations' },
  { icon: FileText, title: 'Your website form', line: 'Enquiries from the form on your site.', button: 'Connect the form', settings: null },
  { icon: Phone, title: 'Your phone', line: 'Calls and texts to the business.', button: 'Set up the phone', settings: 'phone' },
] as const

export function LeadsNotSetUp() {
  const { openSettings } = useSettingsOverlay()
  return (
    <div data-leads-not-set-up="" className="flex h-full flex-col items-center justify-center gap-5 overflow-y-auto px-6 pb-16">
      <div className="space-y-1 text-center">
        <p className="text-sm font-medium">Nobody can reach you here yet</p>
        <p className="text-sm text-muted-foreground">Connect one way people get in touch. Start with the one you check most.</p>
      </div>
      <ul className="w-full max-w-lg divide-y divide-border">
        {WAYS.map(({ icon: Icon, title, line, button, settings }) => (
          <li key={title} className="flex items-center gap-3 py-3">
            <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-medium">{title}</p>
              <p className="text-sm text-muted-foreground">{line}</p>
            </div>
            <Button size="sm" variant="secondary" onClick={() => (settings ? openSettings(settings) : openTarget({ type: 'page', slug: 'website' }, { from: 'leads' }))}>
              {button}
            </Button>
          </li>
        ))}
      </ul>
      <p className="text-center text-sm text-muted-foreground">Or add someone yourself with the plus above.</p>
    </div>
  )
}
