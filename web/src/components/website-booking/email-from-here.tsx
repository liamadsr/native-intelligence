'use client'

/**
 * Writing to a customer from the app instead of the website: the app's own
 * composer, with the words in it. The person sends it, never this. Asking for
 * the words tells the website to stay quiet, so a mailbox is looked for first,
 * and an email that isn't sent yet is said on the card.
 */
import * as React from 'react'
import * as DialogPrimitive from '@radix-ui/react-dialog'
import { readComposeDraft, writeComposeDraft } from '@/lib/email/compose-drafts'
import { plainTextToHtml } from '@/lib/email/plain-text-to-html'
import type { ContactWebsiteBooking } from '@/lib/website-booking/types'
import { rememberFocus } from '@/components/calls/return-focus'
import { ask } from './api'
import { firstName } from './words'

const EmailComposer = React.lazy(() => import('@/components/email/email-composer').then((m) => ({ default: m.EmailComposer })))

interface Mailbox {
  id: string
  email: string
}
interface StatusAccount {
  id: string
  account_email: string
  capability: string
  is_enabled: boolean
  is_primary?: boolean
}

const NO_MAILBOX = 'Connect your email in Settings, Connectors first, or write to them yourself'

async function mailboxes(): Promise<Mailbox[] | null> {
  try {
    const res = await fetch('/api/oauth/status')
    if (!res.ok) return null
    const { accounts } = (await res.json()) as { accounts?: StatusAccount[] }
    return (accounts ?? [])
      .filter((a) => a.capability === 'email' && a.is_enabled)
      .sort((a, b) => Number(!!b.is_primary) - Number(!!a.is_primary))
      .map((a) => ({ id: a.id, email: a.account_email }))
  } catch {
    return null
  }
}

const keyOf = (bookingId: string) => `website:${bookingId}`

interface Writing {
  key: string
  name: string
  boxes: Mailbox[]
  accountId: string
  /** The website was told to stay quiet about it. */
  instead: boolean
}

/** `onQuiet`: the website won't email them now; the booking as it is after that. */
export function useEmailFromHere(onQuiet: (booking: ContactWebsiteBooking | null) => void) {
  const [busy, setBusy] = React.useState<string | null>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [writing, setWriting] = React.useState<Writing | null>(null)
  const [open, setOpen] = React.useState(false)
  const back = React.useRef<((e: Event) => void) | null>(null)
  /** Sent, or on its way: what the browser still keeps of it is not waiting for anyone. */
  const [gone, setGone] = React.useState<ReadonlySet<string>>(new Set())
  const mark = (key: string, sent: boolean) =>
    setGone((all) => {
      const next = new Set(all)
      if (sent) next.add(key)
      else next.delete(key)
      return next
    })

  /** `instead`: of the website's email, with the words written; `again`: that one, not sent yet; `new`: an empty one. */
  const start = async (to: { bookingId: string; name: string; email: string | null; how: 'instead' | 'again' | 'new' }) => {
    if (busy) return
    back.current = rememberFocus()
    setBusy(to.bookingId)
    setFailed(null)
    const boxes = await mailboxes()
    if (!boxes?.length) {
      setBusy(null)
      return setFailed(boxes ? NO_MAILBOX : 'Your email couldn’t be reached. Try again')
    }
    const key = to.how === 'new' ? `${keyOf(to.bookingId)}:new` : keyOf(to.bookingId)
    const put = (draft: { to: string | null; subject: string; text: string }) =>
      writeComposeDraft(key, { mode: 'new', sourceId: null, to: draft.to ? [draft.to] : [], cc: [], bcc: [], subject: draft.subject, html: draft.text ? plainTextToHtml(draft.text) : '', savedAt: Date.now() })
    if (to.how === 'instead') {
      const out = await ask<{ booking: ContactWebsiteBooking | null; draft?: { to: string | null; subject: string; text: string } }>(`website-bookings/${to.bookingId}`, 'PATCH', { action: 'tell_from_here' })
      if (!out.ok || !out.data.draft) {
        setBusy(null)
        return setFailed(out.ok ? 'The email couldn’t be written. Try again' : out.error)
      }
      put(out.data.draft)
      onQuiet(out.data.booking)
    } else if (to.how === 'new' && !readComposeDraft(key)) put({ to: to.email, subject: '', text: '' })
    mark(key, false)
    setWriting({ key, name: firstName(to.name), boxes, accountId: boxes[0].id, instead: to.how !== 'new' })
    setBusy(null)
    setOpen(true)
  }

  /** The website was told to stay quiet, and the email in its place is still here. */
  const unsent = (bookingId: string) => !gone.has(keyOf(bookingId)) && !!readComposeDraft(keyOf(bookingId))

  const reopen = (key: string) => {
    mark(key, false)
    setOpen(true)
  }
  const node = writing && (
    <DialogPrimitive.Root open={open} onOpenChange={setOpen}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-black/80 data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content data-website-email="" onCloseAutoFocus={(e) => back.current?.(e)} className="fixed left-1/2 top-[12%] z-50 max-h-[84dvh] w-full max-w-[680px] -translate-x-1/2 overflow-y-auto rounded-lg border bg-background shadow-lg">
          <div className="flex items-start gap-3 px-4 py-3">
            <div className="min-w-0 flex-1">
              <DialogPrimitive.Title className="text-sm font-medium">Email {writing.name}</DialogPrimitive.Title>
              <DialogPrimitive.Description className="text-[13px] leading-[18px] text-muted-foreground">
                {writing.instead ? `Your website won’t email ${writing.name} about this now. It goes when you press Send.` : 'It goes when you press Send.'}
              </DialogPrimitive.Description>
            </div>
          </div>
          <div className="border-t border-border/40">
            <React.Suspense fallback={<p role="status" className="p-4 text-sm text-muted-foreground">Opening your email</p>}>
              <EmailComposer
                mode="new"
                source={null}
                accountId={writing.accountId}
                fromAddress={writing.boxes.find((b) => b.id === writing.accountId)?.email ?? null}
                fromOptions={writing.boxes}
                onFromChange={(accountId) => setWriting({ ...writing, accountId })}
                ownAddresses={new Set(writing.boxes.map((b) => b.email.toLowerCase()))}
                draftKey={writing.key}
                onSent={() => {
                  mark(writing.key, true)
                  setOpen(false)
                }}
                onSendFailed={() => mark(writing.key, false)}
                onReopen={() => reopen(writing.key)}
                onSavedToMailbox={() => setOpen(false)}
                onClose={() => setOpen(false)}
                onDiscard={() => {
                  setOpen(false)
                  if (writing.instead) setFailed(`You threw that email away, so ${writing.name} hasn’t been told`)
                }}
                className="rounded-none bg-transparent shadow-none ring-0 backdrop-blur-none dark:bg-transparent"
              />
            </React.Suspense>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  )
  return { start, busy, failed, unsent, node }
}
