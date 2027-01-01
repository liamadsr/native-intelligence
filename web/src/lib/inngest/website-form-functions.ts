import { getServiceClient } from '@/lib/admin'
import { readFormEntry } from '@/lib/website-forms/read'
import { ENTRY_EVENT } from '@/lib/website-forms/take'
import { inngest } from './client'

/** An entry came through a form's own link: read it (src/lib/website-forms/read.ts). */
export const websiteFormEntry = inngest.createFunction(
  { id: 'website-form-entry', retries: 1, concurrency: [{ limit: 5 }], triggers: [{ event: ENTRY_EVENT }] },
  async ({ event, step }) => ({ read: await step.run('read', () => readFormEntry(getServiceClient(), String(event.data.entryId))) }),
)
