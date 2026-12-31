'use client'

/** "Your website", under Booking links on Availability: connect the business's own site, or open its page. */
import * as React from 'react'
import { ChevronRight, Link2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { TOUCH } from '@/components/calls/parts'
import { openAppPage } from '@/lib/navigation-events'
import type { WebsitePageView } from '@/lib/website-booking/types'
import { cn } from '@/lib/utils'
import { ConnectDialog } from './connect-dialog'
import { useWebsitePage, type WebsiteStore } from './use-website-page'

/** Where the hours customers can book are set. */
export const HOURS_PATH = '/account/settings/calls'

export function WebsiteSection({ onOpen }: { onOpen: () => void }) {
  const store = useWebsitePage()
  // Held here, not in the row: once the website is made the row is another one, and the key is on screen only now.
  const [connecting, setConnecting] = React.useState(false)
  return (
    <section className="mt-8" aria-labelledby="availability-website" data-website-section="">
      <h2 id="availability-website" className="text-sm font-medium">
        Your website
      </h2>
      <p className="mt-0.5 text-xs text-muted-foreground">Customers pick a time on your own site, and it lands on this calendar.</p>
      {store.failed && !store.view && <DidntLoad store={store} />}
      {store.view && (store.view.connection ? <ConnectedRow view={store.view} onOpen={onOpen} /> : <OffRow view={store.view} onConnect={() => setConnecting(true)} />)}
      {connecting && store.view && (
        <ConnectDialog
          view={store.view}
          store={store}
          onClose={() => setConnecting(false)}
          onTurnedOn={() => {
            setConnecting(false)
            onOpen()
          }}
        />
      )}
    </section>
  )
}

export function DidntLoad({ store }: { store: WebsiteStore }) {
  return (
    <div role="alert" className="mt-3 flex flex-wrap items-center gap-3">
      <p className="text-sm text-muted-foreground">Your website’s settings didn’t load.</p>
      <Button size="sm" variant="secondary" className={TOUCH} onClick={() => void store.reload()}>
        Try again
      </Button>
    </div>
  )
}

const ROW = 'mt-3 flex min-h-14 flex-wrap items-center gap-x-3 gap-y-2.5 rounded-lg border border-border px-4 py-2.5'

export function Tile() {
  return (
    <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[10px] bg-muted text-muted-foreground">
      <Link2 className="size-4" />
    </span>
  )
}

/** No website connected; with no booking hours yet, those come first. */
export function OffRow({ view, onConnect }: { view: WebsitePageView; onConnect: () => void }) {
  const ready = !!view.link
  return (
    <div className={ROW} data-website-off="">
      <Tile />
      <div className="min-w-0 flex-1 basis-48">
        <p className="text-sm font-medium">No website connected</p>
        <p className="text-xs leading-[18px] text-muted-foreground">
          {!ready ? 'Set the hours customers can book first. Then you can connect it.' : view.can_edit ? 'It keeps its own list of times until you connect it' : 'It keeps its own list of times. Only workspace admins can connect it.'}
        </p>
      </div>
      {view.can_edit &&
        (ready ? (
          <Button size="sm" className={TOUCH} onClick={onConnect}>
            Connect your website
          </Button>
        ) : (
          <Button size="sm" variant="secondary" className={TOUCH} onClick={() => openAppPage(HOURS_PATH)}>
            Set the hours
          </Button>
        ))}
    </div>
  )
}

/** The dot and word for how it is doing. */
export function statusOf(c: NonNullable<WebsitePageView['connection']>): { word: string; dot: string } {
  if (!c.enabled) return { word: c.practice?.state === 'worked' ? 'Off' : 'Not on yet', dot: 'bg-muted-foreground/50' }
  if (c.status === 'not_answering') return { word: 'Not answering', dot: 'bg-amber-500' }
  return c.status === 'working' ? { word: 'Working', dot: 'bg-green-500' } : { word: 'Waiting to hear from it', dot: 'bg-muted-foreground/50' }
}

export function Status({ of }: { of: NonNullable<WebsitePageView['connection']> }) {
  const { word, dot } = statusOf(of)
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-foreground">
      <span aria-hidden className={cn('size-1.5 rounded-full', dot)} />
      {word}
    </span>
  )
}

function ConnectedRow({ view, onOpen }: { view: WebsitePageView; onOpen: () => void }) {
  const c = view.connection!
  return (
    <button
      type="button"
      onClick={onOpen}
      data-website-connected=""
      className="mt-3 flex min-h-14 w-full items-center gap-3 rounded-lg border border-border px-4 py-2.5 text-left transition-colors hover:bg-muted/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Tile />
      <span className="min-w-0 flex-1">
        <span className="block break-words text-sm font-medium">{c.host}</span>
        <span className="block text-xs leading-[18px]">
          <Status of={c} />
        </span>
      </span>
      <ChevronRight aria-hidden className="size-4 shrink-0 text-muted-foreground" />
    </button>
  )
}
