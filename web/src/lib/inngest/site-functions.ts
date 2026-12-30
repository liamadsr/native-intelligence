import { getServiceClient } from '@/lib/admin'
import { doWork, SITE_WORK_EVENT, type SiteWork } from '@/lib/sites/make'
import { inngest } from './client'

/**
 * Writing a customer's website, or one change to it (src/lib/sites/make.ts).
 * One at a time per site. The run says on the site why it stopped, so nothing
 * is retried here: a second try is the owner's, from the page.
 */
export const siteWork = inngest.createFunction(
  { id: 'site-work', retries: 0, concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: 5 }], triggers: [{ event: SITE_WORK_EVENT }] },
  async ({ event, step }) => step.run('write', () => doWork(getServiceClient(), event.data as SiteWork)),
)
