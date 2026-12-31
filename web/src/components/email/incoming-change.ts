'use client'

/**
 * A choice in the open email's "Why it's here" menu (./incoming-label.tsx):
 * written, said in one message with Undo, and Incoming's list read again. It
 * goes on when the email closes, since taking one out opens the next.
 */
import { toast } from '@/lib/toast'
import { incomingAfter, ruleSubject, type IncomingAction, type ThreadIncoming } from '@/lib/email/important'
import { backInInbox, dropFromInbox, refreshInbox } from '@/components/inbox/inbox-store'

export interface IncomingChange {
  threadId: string
  accountId: string | null
  incoming: ThreadIncoming
  action: IncomingAction
  /** Takes it off Incoming's list where the email is open beside it: the next one opens. */
  drop?: (threadId: string, accountId: string | null) => () => void
  /** The open email's label follows: the choice, a refusal, Undo. */
  onChange?: (incoming: ThreadIncoming) => void
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function said(change: IncomingChange): string {
  const subject = capital(ruleSubject(change.incoming))
  if (change.action === 'take_out') return 'Now only in Mail'
  if (change.action === 'show') return 'Now in Incoming'
  return change.action === 'never' ? `${subject}: only in Mail from now on` : `${subject}: in Incoming from now on`
}

export async function changeIncoming(change: IncomingChange): Promise<void> {
  const { threadId, accountId, incoming, action, onChange, drop = dropFromInbox } = change
  const post = (body: Record<string, unknown>) =>
    fetch(`/api/account/email/threads/${encodeURIComponent(threadId)}/incoming`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ account: accountId, ...body }),
    }).catch(() => null)

  onChange?.(incomingAfter(incoming, action))
  // Off the list at once, and kept off by a read that crosses the write.
  const written = action === 'take_out' || action === 'never' ? drop(threadId, accountId) : null
  const res = await post({ action, ...(action === 'never' || action === 'always' ? { rule: { sender: incoming.sender?.email, kind: incoming.kind ?? 'any' } } : {}) })
  written?.()
  if (!written && res?.ok) backInInbox(threadId, accountId)
  refreshInbox()
  if (!res?.ok) {
    onChange?.(incoming)
    toast.error('That didn’t save. The email is as it was.')
    return
  }
  const { before } = (await res.json().catch(() => ({}))) as { before?: unknown }
  toast.success(said(change), {
    action: before
      ? {
          label: 'Undo',
          onClick: () => {
            onChange?.(incoming)
            void post({ undo: before }).then((back) => {
              if (written && back?.ok) backInInbox(threadId, accountId)
              refreshInbox()
              if (back?.ok) return
              onChange?.(incomingAfter(incoming, action))
              toast.error('That couldn’t be undone.')
            })
          },
        }
      : undefined,
  })
}
