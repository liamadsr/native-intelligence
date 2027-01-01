import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { answerThread } from '@/lib/site-chat/answer'
import { getThread, siteById } from '@/lib/site-chat/store'
import { emailOwner, remind, WAITING_EVENT } from '@/lib/site-chat/tell'
import { LIMITS } from '@/lib/site-chat/types'

/**
 * A visitor waits for a person (src/lib/site-chat/tell.ts): after a minute the
 * agent steps in where people go first, after three one reminder, two later
 * one email to the owner. Every step looks again first, so an answered chat
 * does nothing. /api/cron/site-chat does the same for an event that was lost.
 */
export const siteChatWaiting = inngest.createFunction(
  { id: 'site-chat-waiting', retries: 2, concurrency: [{ limit: 20 }], triggers: [{ event: WAITING_EVENT }] },
  async ({ event, step }) => {
    const ref = event.data as { threadId: string; workspaceId: string; since: string }
    await step.sleep('people-first', LIMITS.peopleFirstMs)
    const agent = await step.run('agent-steps-in', async () => {
      const db = getServiceClient()
      const t = await getThread(db, ref.workspaceId, ref.threadId)
      const site = t && (await siteById(db, t.siteId))
      if (!t || site?.answers !== 'people_first' || t.state !== 'waiting') return 'nothing'
      return answerThread(db, { siteId: t.siteId, workspaceId: t.workspaceId, threadId: t.id })
    })
    await step.sleep('reminder', LIMITS.remindMs - LIMITS.peopleFirstMs)
    const reminded = await step.run('remind', () => remind(getServiceClient(), ref))
    await step.sleep('email', LIMITS.emailMs)
    const emailed = await step.run('email-owner', () => emailOwner(getServiceClient(), ref))
    return { agent, reminded, emailed }
  },
)
