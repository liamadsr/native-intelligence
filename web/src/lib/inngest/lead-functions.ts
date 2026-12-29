import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { getValidToken, getValidTokenForAccount } from '@/lib/oauth/token-manager'
import { takeLeadsFromMail } from '@/lib/leads/intake'
import { tellDueLeads } from '@/lib/leads/notify'
import { writeLeadReply } from '@/lib/leads/reply'
import { LEAD_COLUMNS, type LeadRow } from '@/lib/leads/types'

export const LEAD_MAIL_EVENT = 'leads/mail-arrived'

/** Mails that could not be read are tried again this much later, this many times. */
const AGAIN_MS = 5 * 60_000
const AGAIN_MAX = 4

/** How long the mail pipeline's own draft gets before Leads asks for one. */
const DRAFT_GRACE = '3m'

/**
 * New mail and Leads (src/lib/leads/intake.ts): sent by the push's sync with
 * the threads that have a new newest message. One pass at a time per person,
 * so two pushes never make one person twice. Steps return ids and counts only
 * (no stored mail).
 */
export const leadMailArrived = inngest.createFunction(
  {
    id: 'lead-mail-arrived',
    retries: 2,
    concurrency: [{ key: 'event.data.userId', limit: 1 }, { limit: 5 }],
    triggers: [{ event: LEAD_MAIL_EVENT }],
  },
  async ({ event, step }) => {
    const { userId, workspaceId, provider, accountId, threadIds, mailboxEmail } = event.data as {
      userId: string
      workspaceId: string
      provider: 'google' | 'microsoft'
      accountId: string | null
      threadIds: string[]
      mailboxEmail: string | null
      attempt?: number
    }
    const attempt = event.data.attempt ?? 0
    const taken = await step.run('take-leads', () =>
      takeLeadsFromMail(getServiceClient(), {
        userId,
        workspaceId,
        provider,
        accountId,
        threadIds,
        mailboxEmail,
        getAccessToken: async () => (accountId ? await getValidTokenForAccount(accountId) : await getValidToken(userId, provider, 'email'))?.token ?? null,
      }),
    )
    if (taken.again.length && attempt < AGAIN_MAX) {
      await step.sendEvent('try-again', { name: LEAD_MAIL_EVENT, data: { ...event.data, threadIds: taken.again, attempt: attempt + 1 }, ts: Date.now() + AGAIN_MS })
    }
    if (!taken.leadIds.length) return taken

    const told = await step.run('tell', async () => tellDueLeads(getServiceClient(), await waitingLeads(taken.leadIds)))
    // The replies are their own run, so waiting for the mail pipeline's draft never holds up the next mail.
    await step.sendEvent('write-replies', { name: LEAD_REPLY_EVENT, data: { leadIds: taken.leadIds } })
    return { ...taken, told }
  },
)

export const LEAD_REPLY_EVENT = 'leads/write-reply'

/** The reply waiting on each new lead's page: a caller's at once, a mail's once its own draft had its chance. */
export const leadWriteReply = inngest.createFunction(
  { id: 'lead-write-reply', retries: 1, concurrency: [{ limit: 3 }], triggers: [{ event: LEAD_REPLY_EVENT }] },
  async ({ event, step }) => {
    const { leadIds } = event.data as { leadIds: string[] }
    const write = async (mail: boolean) => {
      const db = getServiceClient()
      let written = 0
      for (const lead of await waitingLeads(leadIds)) {
        if (!!lead.provider_thread_id !== mail) continue
        try {
          if ((await writeLeadReply(db, lead, { asked: false })) === 'written') written++
        } catch (err) {
          // The page offers Write a reply when there is none.
          console.error('[leads] reply not written:', err instanceof Error ? err.message : err)
        }
      }
      return written
    }
    const calls = await step.run('calls', () => write(false))
    await step.sleep('mail-draft-first', DRAFT_GRACE)
    const mails = await step.run('mails', () => write(true))
    return { calls, mails }
  },
)

async function waitingLeads(ids: readonly string[]): Promise<LeadRow[]> {
  const { data, error } = await getServiceClient().from('lead').select(LEAD_COLUMNS).in('id', [...ids]).eq('turn', 'yours')
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as LeadRow[]
}
