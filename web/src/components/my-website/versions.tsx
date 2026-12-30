'use client'

/** Every version that went online: look at one, or go back to it. */
import * as React from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import type { SiteAction, SiteVersionView } from '@/lib/sites/view-types'
import { OnlineDot, Pill, when } from './parts'

const YES: Record<SiteVersionView['saidYes'], string> = { app: 'You put it online', text: 'You said yes by text', chat: 'You said yes', auto: 'The line on top came down' }

/** A version drawn small: its own colors, not a picture of it. */
function Small({ colors: c }: { colors: SiteVersionView['colors'] }) {
  return (
    <span aria-hidden className="flex h-[54px] w-[84px] shrink-0 flex-col gap-1 overflow-hidden rounded-lg border border-foreground/[0.1] p-1.5" style={{ background: c.bg }}>
      <span className="flex flex-1 items-center gap-1.5">
        <span className="flex flex-1 flex-col gap-1">
          <span className="h-1 w-full rounded-full" style={{ background: c.main }} />
          <span className="h-1 w-2/3 rounded-full" style={{ background: c.main }} />
        </span>
        {c.photo && <span className="h-6 w-8 rounded" style={{ background: c.main, opacity: 0.35 }} />}
      </span>
      <span className="flex gap-1">
        {[0, 1, 2].map((i) => (
          <span key={i} className="h-3 flex-1 rounded-sm" style={{ background: c.panel }} />
        ))}
      </span>
    </span>
  )
}

export function SiteVersions({ stamp, canChange, busy, onLook, act }: { stamp: string; canChange: boolean; busy: boolean; onLook: (v: SiteVersionView) => void; act: (a: SiteAction) => Promise<boolean> }) {
  const [rows, setRows] = React.useState<SiteVersionView[] | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [asking, setAsking] = React.useState<SiteVersionView | null>(null)
  const load = React.useCallback(async () => {
    const res = await fetch('/api/account/my-website?versions=1').catch(() => null)
    const json = res?.ok ? ((await res.json().catch(() => null)) as { versions: SiteVersionView[] } | null) : null
    setFailed(!json)
    if (json) setRows(json.versions)
  }, [])
  // `stamp` changes when another version goes online.
  React.useEffect(() => void load(), [load, stamp])
  const back = async (only?: 'front') => {
    const v = asking
    setAsking(null)
    if (v && (await act({ action: 'back', versionId: v.id, ...(only ? { only } : {}) }))) void load()
  }
  if (failed && !rows)
    return (
      <div className="flex items-center gap-3 px-[22px] py-4 text-sm text-muted-foreground">
        The versions didn’t load.
        <Pill size="sm" variant="secondary" onClick={() => void load()}>
          Try again
        </Pill>
      </div>
    )
  return (
    <div data-site-versions="" className="flex flex-col gap-2.5 px-[22px] pb-7 pt-2 max-md:px-4">
      <p className="text-sm leading-[22px] text-muted-foreground">Every time something goes online, the whole site is kept. Going back takes about a minute.</p>
      <ul>
        {rows?.map((v) => (
          <li key={v.id} className="flex min-h-[74px] flex-wrap items-center gap-x-4 gap-y-2 border-t border-foreground/[0.08] py-2.5">
            <Small colors={v.colors} />
            <div className="min-w-[160px] flex-1 text-sm">
              <p className="font-medium">{v.title}</p>
              {v.onlineAt && <p className="leading-5 text-muted-foreground">{`${when(v.onlineAt)}. ${YES[v.saidYes]}`}</p>}
            </div>
            {v.live ? (
              <OnlineDot>Online now</OnlineDot>
            ) : (
              <div className="flex gap-2">
                <Pill size="sm" variant="secondary" onClick={() => onLook(v)}>
                  Look at it
                </Pill>
                {canChange && (
                  <Pill size="sm" variant="secondary" disabled={busy} onClick={() => setAsking(v)}>
                    Go back to this
                  </Pill>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
      <Dialog open={!!asking} onOpenChange={(open) => !open && setAsking(null)}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>Go back to this one?</DialogTitle>
            <DialogDescription>
              {asking && `“${asking.title}”${asking.onlineAt ? `, from ${when(asking.onlineAt).replace(/^Today/, 'today')}` : ''}. The one online now is kept, so you can come back to it. If you only want the front page back, you look at it first.`}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-wrap gap-2">
            <Pill onClick={() => void back()}>All of it</Pill>
            <Pill variant="secondary" onClick={() => void back('front')}>
              Just the front page
            </Pill>
            <Pill variant="ghost" onClick={() => setAsking(null)}>
              Cancel
            </Pill>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  )
}
