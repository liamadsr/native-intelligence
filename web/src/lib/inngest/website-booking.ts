/**
 * The passes that keep a business's own website and its calendar here in step
 * (src/lib/website-booking/sync.ts): every five minutes for each live
 * connection, and at once when something changed. One at a time per connection.
 */
import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { WEBSITE_SYNC_EVENT } from '@/lib/website-booking/hears'
import { liveConnections, syncConnection } from '@/lib/website-booking/sync'

export const websiteBookingSweep = inngest.createFunction(
  { id: 'website-booking-sweep', retries: 1, singleton: { mode: 'skip' }, triggers: [{ cron: '*/5 * * * *' }] },
  async ({ step }) => {
    const ids = await step.run('live-connections', () => liveConnections(getServiceClient()))
    if (ids.length) await step.sendEvent('sync', ids.map((connectionId) => ({ name: WEBSITE_SYNC_EVENT, data: { connectionId } })))
    return ids.length
  },
)

export const websiteBookingSync = inngest.createFunction(
  { id: 'website-booking-sync', retries: 1, concurrency: [{ limit: 1, key: 'event.data.connectionId' }], triggers: [{ event: WEBSITE_SYNC_EVENT }] },
  async ({ event, step }) => step.run('sync', () => syncConnection(getServiceClient(), String(event.data.connectionId))),
)
