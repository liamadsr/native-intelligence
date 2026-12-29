import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { BATCH_WAITS_EVENT, type BatchWaitsData } from '@/lib/captures/batch-waits'
import { DEVICE_ONLINE_EVENT } from '@/lib/local-agent/presence'
import { postExtraction, runOwnerBatch } from './capture-finalizer'

/** How long a meeting's notes wait for the computer that writes them. */
export const BATCH_COMPUTER_WAIT = '14d'

/**
 * A free account's end-of-meeting pass, once its computer is back
 * (src/lib/captures/batch-waits.ts). The route asks for this again when the
 * computer goes away before the pass is done, so it never loops while it is
 * there; a pass somebody ran by hand meanwhile is left alone.
 */
export const batchWaitsForComputer = inngest.createFunction(
  {
    id: 'batch-waits-for-computer',
    retries: 1,
    // One wait per capture: a second refusal while one waits adds nothing.
    concurrency: [{ limit: 1, key: 'event.data.captureId' }],
    triggers: [{ event: BATCH_WAITS_EVENT }],
  },
  async ({ event, step }) => {
    const data = event.data as BatchWaitsData
    const online = await step.waitForEvent('computer-online', {
      event: DEVICE_ONLINE_EVENT,
      if: `async.data.deviceId == '${data.deviceId}'`,
      timeout: BATCH_COMPUTER_WAIT,
    })
    if (!online) return { status: 'given_up' as const }
    const owner = await step.run('still-open', async () => {
      const { data: row, error } = await getServiceClient()
        .from('captures')
        .select('user_id, batch_processed_at, status')
        .eq('id', data.captureId)
        .eq('workspace_id', data.workspaceId)
        .maybeSingle<{ user_id: string | null; batch_processed_at: string | null; status: string | null }>()
      if (error) throw new Error(`capture read failed: ${error.message}`)
      return row && !row.batch_processed_at && row.status !== 'archived' && row.user_id === data.userId ? row.user_id : null
    })
    if (!owner) return { status: 'skipped' as const }
    const ids = { captureId: data.captureId, workspaceId: data.workspaceId, ownerId: owner }
    const batch = await step.run('batch', () => runOwnerBatch(getServiceClient(), ids))
    if (batch === 'completed') await step.run('post-extraction', () => postExtraction(getServiceClient(), { ...ids, captureProcessed: false }))
    return { status: batch }
  },
)
