import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { getValidToken, getValidTokenForAccount } from '@/lib/oauth/token-manager'
import { backFromAway, tellAwayOnce } from '@/lib/leads/away'
import { leadChannel, type LeadChannel } from '@/lib/leads/channel'
import { LEAD_ARRIVED_EVENT } from '@/lib/leads/door'
import { takeLeadsFromMail } from '@/lib/leads/intake'
import { tellDueLeads } from '@/lib/leads/notify'
import { writeLeadReply } from '@/lib/leads/reply'
import { textDueLeads } from '@/lib/leads/text-owner'
import { LEAD_COLUMNS, type LeadRow } from '@/lib/leads/types'
import { takeChatMail } from '@/lib/site-chat/mail'
import { siteChatOn } from '@/lib/site-chat/switch'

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
    // An answer to somebody from the website's chat comes back into that chat, whatever Leads makes of the mail.
    if (!attempt && siteChatOn(workspaceId)) await step.run('website-chat', () => takeChatMail(getServiceClient(), { userId, workspaceId, provider, accountId, threadIds }))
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
    // Two weeks unused: the reading stopped, and one text says so. Back in use: the next time gets its own.
    if (taken.skipped === 'dormant') await step.run('tell-away', () => tellAwayOnce(getServiceClient(), { workspaceId, userId }))
    else if (!taken.skipped) await step.run('not-away', () => backFromAway(getServiceClient(), workspaceId))
    if (!taken.leadIds.length) return taken

    const told = await step.run('tell', async () => tellDueLeads(getServiceClient(), await freshLeads(taken.leadIds)))
    // The replies are their own run, so waiting for the mail pipeline's draft never holds up the next mail.
    await step.sendEvent('write-replies', { name: LEAD_REPLY_EVENT, data: { leadIds: taken.leadIds } })
    return { ...taken, told }
  },
)

/** Someone came in by a form, a quote, a text or a booking link (src/lib/leads/door.ts): told in the app, then as any other lead. */
export const leadArrived = inngest.createFunction(
  { id: 'lead-arrived', retries: 2, concurrency: [{ limit: 5 }], triggers: [{ event: LEAD_ARRIVED_EVENT }] },
  async ({ event, step }) => {
    const { leadIds } = event.data as { leadIds: string[] }
    const told = await step.run('tell', async () => tellDueLeads(getServiceClient(), await freshLeads(leadIds)))
    await step.sendEvent('write-replies', { name: LEAD_REPLY_EVENT, data: { leadIds } })
    return told
  },
)

export const LEAD_REPLY_EVENT = 'leads/write-reply'

/**
 * The reply waiting on each new lead's page, then the text that carries it:
 * at once for a booking, a call or a website's form, and for a mail once its
 * own draft had its chance. Someone who texted has the assistant's answer
 * coming: it sends the text itself (src/lib/leads/text-owner.ts heldForLead),
 * and the nudge cron does when no answer ever comes.
 */
export const leadWriteReply = inngest.createFunction(
  { id: 'lead-write-reply', retries: 1, concurrency: [{ limit: 3 }], triggers: [{ event: LEAD_REPLY_EVENT }] },
  async ({ event, step }) => {
    const { leadIds } = event.data as { leadIds: string[] }
    const of = async (channels: readonly LeadChannel[]) => (await freshLeads(leadIds)).filter((l) => l.turn !== 'yours' ? channels.includes('call') : channels.includes(leadChannel(l)))
    const write = async (channels: readonly LeadChannel[]) => {
      const db = getServiceClient()
      let written = 0
      for (const lead of await of(channels)) {
        try {
          if ((await writeLeadReply(db, lead, { asked: false })) === 'written') written++
        } catch (err) {
          // The page offers Write a reply when there is none.
          console.error('[leads] reply not written:', err instanceof Error ? err.message : err)
        }
      }
      return written
    }
    const text = async (channels: readonly LeadChannel[]) => textDueLeads(getServiceClient(), await of(channels), { settled: true })
    const now = await step.run('calls', () => write(['call', 'email']))
    const textedNow = await step.run('text-calls', () => text(['call', 'email']))
    await step.sleep('mail-draft-first', DRAFT_GRACE)
    const mails = await step.run('mails', () => write(['thread']))
    const textedMails = await step.run('text-mails', () => text(['thread']))
    return { calls: now, mails, texted: textedNow + textedMails }
  },
)

/** The leads still waiting for an answer, or just booked. */
async function freshLeads(ids: readonly string[]): Promise<LeadRow[]> {
  const { data, error } = await getServiceClient().from('lead').select(LEAD_COLUMNS).in('id', [...ids]).or('turn.eq.yours,booked_for.not.is.null')
  if (error) throw new Error(error.message)
  return (data ?? []) as unknown as LeadRow[]
}
