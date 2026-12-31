'use client'

/** The questions "Your website" asks first: turning it off, a new key, disconnecting it, and where the emails go. */
import * as React from 'react'
import { Loader2 } from 'lucide-react'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Failed, TOUCH } from '@/components/calls/parts'
import { useReturnFocus } from '@/components/calls/return-focus'
import type { WebsiteConnectionView, WebsitePageView } from '@/lib/website-booking/types'
import { ask, type Answer } from './api'
import { SecretRows, type Secrets } from './secrets'

/** Asked, then done: it stays open, with the reason, until the server has done it. */
export function SureDialog({ title, lines, keep, act, onAct, onClose }: { title: string; lines: string[]; keep: string; act: string; onAct: () => Promise<string | null | true>; onClose: () => void }) {
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const back = useReturnFocus()
  const go = async () => {
    setBusy(true)
    setFailed(null)
    const out = await onAct()
    if (out === true) return
    setBusy(false)
    setFailed(out)
  }
  return (
    <AlertDialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <AlertDialogContent className="max-w-[440px]" onCloseAutoFocus={back}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-2">
              {lines.map((l) => (
                <p key={l}>{l}</p>
              ))}
            </div>
          </AlertDialogDescription>
        </AlertDialogHeader>
        <Failed>{failed}</Failed>
        <AlertDialogFooter className="gap-2 sm:space-x-0">
          <AlertDialogCancel disabled={busy} className={TOUCH}>
            {keep}
          </AlertDialogCancel>
          {/* Not the dialog's own action button: that one closes before the server has answered. */}
          <Button variant="destructive" className={TOUCH} disabled={busy} onClick={() => void go()}>
            {busy && <Loader2 className="animate-spin motion-reduce:animate-none" />}
            {act}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

const said = <T,>(out: Answer<T>, then: (data: T) => void): string | null | true => {
  if (!out.ok) return out.error
  then(out.data)
  return true
}

type Props = { connection: WebsiteConnectionView; things: string; onClose: () => void; onPage: (page: WebsitePageView) => void }

export function TurnOffDialog({ connection, things, onClose, onPage }: Props) {
  return (
    <SureDialog
      title={`Stop booking through ${connection.host}?`}
      lines={[`The website goes back to its own list of times. ${things} already booked stay on your calendar.`, 'After that the two don’t see each other’s bookings, so one hour could be booked twice.']}
      keep="Keep it on"
      act="Turn it off"
      onAct={async () => said(await ask<{ page: WebsitePageView }>('website-booking/on', 'DELETE'), (d) => onPage(d.page))}
      onClose={onClose}
    />
  )
}

export function DisconnectDialog({ connection, things, onClose, onPage }: Props) {
  return (
    <SureDialog
      title={`Disconnect ${connection.host}?`}
      lines={[`Its key stops working, and the website goes back to its own list of times. ${things} already booked stay on your calendar.`, 'To connect it again, you’ll need a new key.']}
      keep="Keep it"
      act="Disconnect"
      onAct={async () => said(await ask<WebsitePageView>('website-booking', 'DELETE'), onPage)}
      onClose={onClose}
    />
  )
}

/** A new key: asked first, then shown this once. */
export function NewKeyDialog({ connection, onClose, onMade }: { connection: WebsiteConnectionView; onClose: () => void; onMade: () => void }) {
  const [secrets, setSecrets] = React.useState<Secrets | null>(null)
  // Remembered here: the second dialog opens from the first, which is gone by the end.
  const back = useReturnFocus()
  if (!secrets) {
    return (
      <SureDialog
        title="Make a new key?"
        lines={[`The key and signing secret that ${connection.host} has now stop working at once. It can’t see your open times again until the new ones are in the site.`]}
        keep="Keep the old one"
        act="Make a new key"
        onAct={async () =>
          said(await ask<Secrets>('website-booking/key', 'POST'), (d) => {
            setSecrets({ key: d.key, secret: d.secret, steps: d.steps })
            onMade()
          })
        }
        onClose={onClose}
      />
    )
  }
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] max-w-[480px] overflow-y-auto px-7 py-[26px] max-sm:px-5" onInteractOutside={(e) => e.preventDefault()} onCloseAutoFocus={back}>
        <DialogHeader>
          <DialogTitle className="leading-6">The new key for your website</DialogTitle>
          <DialogDescription>Whoever looks after {connection.host} puts these two in place of the old ones.</DialogDescription>
        </DialogHeader>
        <SecretRows secrets={secrets} />
        <DialogFooter>
          <Button className={TOUCH} onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

export function EmailToDialog({ connection, onClose, onPage }: { connection: WebsiteConnectionView; onClose: () => void; onPage: (page: WebsitePageView) => void }) {
  const [to, setTo] = React.useState(connection.owner_email ?? '')
  const [busy, setBusy] = React.useState(false)
  const [failed, setFailed] = React.useState<string | null>(null)
  const id = React.useId()
  const back = useReturnFocus()
  const save = async (e: React.FormEvent) => {
    e.preventDefault()
    e.stopPropagation()
    if (busy) return
    setBusy(true)
    setFailed(null)
    const out = await ask<WebsitePageView>('website-booking', 'PATCH', { owner_email: to.trim() || null })
    setBusy(false)
    if (out.ok) onPage(out.data)
    else setFailed(out.error)
  }
  return (
    <Dialog open onOpenChange={(open) => !open && !busy && onClose()}>
      <DialogContent className="max-w-[440px]" onCloseAutoFocus={back}>
        <form onSubmit={(e) => void save(e)} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>Where the emails go</DialogTitle>
            <DialogDescription>Every email about your website’s bookings. Leave it empty to use your own address.</DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <Label htmlFor={id}>Email address</Label>
            <Input id={id} type="email" autoFocus autoComplete="off" value={to} maxLength={254} onChange={(e) => setTo(e.target.value)} className={`ph-no-capture ${TOUCH}`} />
          </div>
          <Failed>{failed}</Failed>
          <DialogFooter className="gap-2 sm:space-x-0">
            <Button type="button" variant="ghost" className={TOUCH} onClick={onClose} disabled={busy}>
              Cancel
            </Button>
            <Button type="submit" className={TOUCH} disabled={busy}>
              Save
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
