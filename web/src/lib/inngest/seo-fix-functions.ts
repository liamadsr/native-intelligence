/**
 * The site audit's fixes in the background (src/lib/seo/fixes/work.ts):
 *
 *   seo-fix-prepare   decide a batch from the live pages and start its run.
 *   seo-fix-live      read the live pages again once it is online: at once,
 *                     after one minute and after three more; what still isn't
 *                     there is looked at once more an hour later (a few
 *                     times, while the website doesn't answer).
 *   seo-fix-preview   the host's preview of a version made from the page (a
 *                     fix left out, words changed).
 *
 * Nothing here is on a schedule: each starts from a person's press.
 */
import { attachPreview, prepareFixes, secondRead } from '@/lib/seo/fixes/work'
import { getServiceClient } from '@/lib/supabase/service'
import { failFixes } from '@/lib/seo/fixes/fail'
import { inngest, SEO_FIX_LIVE, SEO_FIX_PREVIEW, SEO_FIX_REQUESTED, type SeoFixEventData } from './client'

export const seoFixPrepare = inngest.createFunction(
  {
    id: 'seo-fix-prepare',
    retries: 2,
    concurrency: [{ limit: 1, key: 'event.data.workspaceId' }, { limit: 4 }],
    triggers: [{ event: SEO_FIX_REQUESTED }],
    onFailure: async ({ event }: { event: { data?: { event?: { data?: unknown } } } }) => {
      const data = event.data?.event?.data as SeoFixEventData | undefined
      if (data?.changeId) await failFixes(getServiceClient(), data, 'I couldn’t read your website to get these ready.')
    },
  },
  async ({ event, step }) => step.run('prepare', () => prepareFixes(getServiceClient(), event.data as SeoFixEventData)),
)

/** Waits between the looks; the last look counts as a miss. */
const LOOKS = ['60s', '3m'] as const

export const seoFixLive = inngest.createFunction(
  { id: 'seo-fix-live', retries: 2, triggers: [{ event: SEO_FIX_LIVE }] },
  async ({ event, step }) => {
    const data = event.data as SeoFixEventData
    const svc = getServiceClient()
    for (let i = 0; i <= LOOKS.length; i++) {
      const look = await step.run(`look-${i}`, () => secondRead(svc, { ...data, last: i === LOOKS.length }))
      if (look.done) return look
      if (i < LOOKS.length) await step.sleep(`wait-${i}`, LOOKS[i])
    }
    await step.sleep('wait-an-hour', '1h')
    let look = await step.run('look-again', () => secondRead(svc, { ...data, last: true }))
    // The website didn't answer: that says nothing about the fixes, so a few more tries.
    for (let i = 0; i < 3 && look.unread; i++) {
      await step.sleep(`wait-another-${i}`, '1h')
      look = await step.run(`look-another-${i}`, () => secondRead(svc, { ...data, last: true }))
    }
    return look
  },
)

export const seoFixPreview = inngest.createFunction(
  { id: 'seo-fix-preview', retries: 1, triggers: [{ event: SEO_FIX_PREVIEW }] },
  async ({ event, step }) => {
    const { workspaceId, changeId, head } = event.data as SeoFixEventData
    if (!head) return { done: false }
    for (let i = 0; i < 12; i++) {
      await step.sleep(`wait-${i}`, '20s')
      if (await step.run(`look-${i}`, () => attachPreview(getServiceClient(), { workspaceId, changeId, head }))) return { done: true }
    }
    return { done: false }
  },
)
