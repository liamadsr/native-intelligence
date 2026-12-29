/**
 * What the person is told when an email could not be archived or deleted.
 * Gmail without permission to change mail (./gmail-permission.ts) names the
 * mailbox and has the button that fixes it; anything else is one plain line.
 * Client-safe.
 */
import { openConnectorFix } from '@/lib/integrations/connector-fix'
import { toast } from '@/lib/toast'

export type ThreadRemoval = 'archived' | 'deleted'

/** The Gmail permission message. `account`: the mailbox that was refused, when known. */
export function toastGmailNeedsPermission(what: ThreadRemoval, account?: string | null) {
  const mailbox = account?.trim() || null
  toast.error(`That email wasn’t ${what}`, {
    // A second refusal of the same mailbox replaces the first.
    id: `gmail-permission-${what}-${mailbox ?? ''}`,
    description: `Gmail needs your permission first${mailbox ? `, for ${mailbox}` : ''}. The email is back in your list.`,
    action: { label: 'Update access', onClick: () => openConnectorFix({ key: 'google:email', account: mailbox }) },
  })
}

/** Says why Mail's Archive or Delete failed, from the route's answer (null: no answer). */
export async function toastRemovalFailed(res: Response | null, what: ThreadRemoval): Promise<void> {
  const body = (await res?.json().catch(() => null)) as { code?: unknown; account?: unknown } | null | undefined
  if (body?.code === 'gmail_needs_permission') return toastGmailNeedsPermission(what, typeof body.account === 'string' ? body.account : null)
  // A raw provider error is never shown.
  toast.error(what === 'archived' ? 'Could not archive the email' : 'Could not delete the email')
}
