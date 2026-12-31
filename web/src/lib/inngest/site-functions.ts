import { getServiceClient } from '@/lib/admin'
import { doWork, SITE_WORK_EVENT, type SiteWork } from '@/lib/sites/make'
import { doBlog, doReading, OLD_WORK_EVENT, type OldWork } from '@/lib/sites/old/bring'
import { OWN_REREAD_EVENT } from '@/lib/sites/own/address'
import { rereadOld } from '@/lib/sites/own/reread'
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

/**
 * Reading the website a business already has (src/lib/sites/old/bring.ts), or
 * saving its blog. Each part is a step of under a minute, and a step that ran
 * is not run again. One at a time per old website, a few at once in all.
 */
export const siteOld = inngest.createFunction(
  { id: 'site-old', retries: 1, concurrency: [{ key: 'event.data.oldId', limit: 1 }, { limit: 5 }], triggers: [{ event: OLD_WORK_EVENT }] },
  async ({ event, step }) => {
    const work = event.data as OldWork
    const deps = { step: <T>(name: string, run: () => Promise<T>) => step.run(name, run) as Promise<T> }
    return work.kind === 'blog' ? doBlog(getServiceClient(), work, deps) : doReading(getServiceClient(), work, deps)
  },
)

/** Just before an address moves here: what the old website says that it didn't when it was read (src/lib/sites/own/reread.ts). */
export const siteOwnReread = inngest.createFunction(
  { id: 'site-own-reread', retries: 0, concurrency: [{ key: 'event.data.siteId', limit: 1 }, { limit: 5 }], triggers: [{ event: OWN_REREAD_EVENT }] },
  async ({ event, step }) => step.run('read', () => rereadOld(getServiceClient(), (event.data as { siteId: string }).siteId)),
)
