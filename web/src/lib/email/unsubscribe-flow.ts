/**
 * What the open email's Unsubscribe does, from the tap to its result. It lives
 * here, not in the email, so closing the email never drops it (as the
 * composer's Send, ./undo-send.ts): five seconds with Undo, then the route,
 * then what happened, in one message that is replaced in its place.
 *
 * Unsubscribing never archives. Archive is a button of the done message, and
 * does what the email's own Archive does. Client only.
 *
 * Design: page "Unsubscribe" in the master design file.
 */
import { useSyncExternalStore } from 'react'
import { openConnectorFix } from '@/lib/integrations/connector-fix'
import { openExternalUrl } from '@/lib/open-external'
import { toast } from '@/lib/toast'
import { queueSend } from './undo-send'
import { unsubscribeSender, type UnsubscribeAnswer, type UnsubscribeMethodOffer, type UnsubscribeOffer, type UnsubscribeWay } from './unsubscribe-offer'

export type UnsubscribeStatus = { state: 'offered' } | { state: 'working' } | { state: 'done'; way: UnsubscribeWay; at: string }

const OFFERED: UnsubscribeStatus = { state: 'offered' }

/** By thread and way: a newer email that offers another way starts afresh. */
const statuses = new Map<string, UnsubscribeStatus>()
const listeners = new Set<() => void>()
const idOf = (threadId: string, key: string) => `${threadId}|${key}`

function setStatus(id: string, status: UnsubscribeStatus | null) {
  if (status) statuses.set(id, status)
  else statuses.delete(id)
  listeners.forEach((l) => l())
}

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Where the open email's unsubscribe stands: what was done here, else what the server remembers. */
export function useUnsubscribeStatus(threadId: string, offer: UnsubscribeOffer | null): UnsubscribeStatus {
  const here = useSyncExternalStore(
    subscribe,
    () => (offer ? statuses.get(idOf(threadId, offer.key)) : undefined),
    () => undefined,
  )
  return here ?? (offer?.done ? { state: 'done', ...offer.done } : OFFERED)
}

export interface UnsubscribeRequest {
  threadId: string
  /** The mailbox the email is in. */
  accountId: string | null
  offer: UnsubscribeOffer
  /** What Archive on this email does. */
  archive: () => void
  /** The email no longer offers what it showed. */
  onStale: () => void
}

export function startUnsubscribe(request: UnsubscribeRequest): void {
  const { threadId, accountId, offer, archive, onStale } = request
  const id = idOf(threadId, offer.key)
  if (statuses.has(id)) return
  const sender = unsubscribeSender(offer.sender)
  const message = `unsubscribe-${threadId}`

  if (offer.kind === 'link') {
    if (!offer.url?.startsWith('https://')) return
    void openExternalUrl(offer.url)
    toast.info(`Finish on ${sender}’s page`, {
      id: message,
      description: 'This sender only unsubscribes people on its own page. It just opened.',
    })
    return
  }

  const working = offer.kind === 'mailto' ? 'Sending an unsubscribe email…' : `Unsubscribing from ${sender}…`
  // Closing the message isn't Undo: it goes on, and only its result is said.
  let closed = false
  const again = (next: UnsubscribeMethodOffer = offer) => startUnsubscribe({ ...request, offer: { ...offer, url: undefined, ...next } })

  const run = async () => {
    if (!closed) toast.loading(working, { id: message, onDismiss: () => (closed = true) })
    const answer = await ask(threadId, accountId, offer.key)
    if (answer?.ok) {
      setStatus(id, { state: 'done', way: answer.way, at: answer.at })
      toast.success(answer.way === 'mailto' ? 'Unsubscribe email sent' : `Unsubscribed from ${sender}`, {
        id: message,
        action: { label: 'Archive', onClick: archive },
      })
      return
    }
    setStatus(id, null)
    sayWhy(answer, { message, sender, again })
    if (answer && (answer.reason === 'changed' || answer.reason === 'nothing_offered' || answer.reason === 'suspicious')) onStale()
  }

  setStatus(id, { state: 'working' })
  const queued = queueSend(run)
  toast.loading(working, {
    id: message,
    onDismiss: () => (closed = true),
    action: {
      label: 'Undo',
      onClick: () => {
        if (queued.undo()) setStatus(id, null)
      },
    },
  })
}

/** Null: the connection dropped, or the answer can't be read. */
async function ask(threadId: string, accountId: string | null, key: string): Promise<UnsubscribeAnswer | null> {
  try {
    const res = await fetch(`/api/account/email/threads/${encodeURIComponent(threadId)}/unsubscribe`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ key, account: accountId }),
    })
    if (!res.ok) return null
    const answer = (await res.json()) as UnsubscribeAnswer
    return typeof answer?.ok === 'boolean' ? answer : null
  } catch {
    return null
  }
}

function sayWhy(
  answer: Extract<UnsubscribeAnswer, { ok: false }> | null,
  { message: id, sender, again }: { message: string; sender: string; again: (next?: UnsubscribeMethodOffer) => void },
): void {
  const tryAgain = { label: 'Try again', onClick: () => again() }
  if (!answer) {
    toast.error('You may still be on the list', { id, description: 'The connection dropped before we heard back.', action: tryAgain })
    return
  }
  const provider = answer.provider === 'microsoft' ? 'Outlook' : 'Gmail'
  switch (answer.reason) {
    case 'no_answer':
      toast.error('You may still be on the list', { id, description: `${sender}’s unsubscribe link didn’t answer.`, action: tryAgain })
      return
    case 'permission':
      toast.error('The unsubscribe email wasn’t sent', {
        id,
        description: `${provider} needs your permission first${answer.mailbox ? `, for ${answer.mailbox}` : ''}.`,
        action: {
          label: 'Update access',
          onClick: () => openConnectorFix({ key: answer.provider === 'microsoft' ? 'microsoft:email' : 'google:email', account: answer.mailbox ?? null }),
        },
      })
      return
    case 'mailbox':
      toast.error('You may still be on the list', { id, description: `${answer.provider ? provider : 'Your mailbox'} didn’t answer.`, action: tryAgain })
      return
    case 'changed': {
      const { offer } = answer
      toast.warning('Nothing was sent yet', {
        id,
        description: `${sender} sent a newer email with a different way to unsubscribe.`,
        ...(offer ? { action: { label: 'Unsubscribe', onClick: () => again(offer) } } : {}),
      })
      return
    }
    case 'nothing_offered':
      toast.warning('Nothing was sent', { id, description: 'This email no longer offers a way to unsubscribe.' })
      return
    case 'suspicious':
      toast.warning('Nothing was sent', { id, description: 'This looks like phishing. Unsubscribing would tell the sender your address works.' })
  }
}

export function __resetUnsubscribeForTests(): void {
  statuses.clear()
}
