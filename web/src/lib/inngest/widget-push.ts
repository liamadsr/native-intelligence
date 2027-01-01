import { inngest } from './client'
import { getServiceClient } from '@/lib/supabase/service'
import { liveWidgetPushDeps, sweepWidgetPushes } from '@/lib/widget/push'

/**
 * Every minute: the iPhone widgets whose person's things changed are told to
 * read again, each at most once every few minutes (src/lib/widget/push.ts).
 * One at a time: the sweep counts on being the only one.
 */
export const widgetPush = inngest.createFunction(
  {
    id: 'widget-push',
    retries: 0,
    concurrency: [{ limit: 1 }],
    triggers: [{ cron: '* * * * *' }],
  },
  async ({ step }) => {
    const result = await step.run('sweep', () => sweepWidgetPushes(getServiceClient(), liveWidgetPushDeps()))
    if (result.sent || result.gone || result.failed) console.info(`[widget-push] changes=${result.changes} sent=${result.sent} gone=${result.gone} failed=${result.failed}`)
    return { status: 'done', ...result }
  },
)
