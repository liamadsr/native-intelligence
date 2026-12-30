import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { BATCH_WAITS_EVENT, type BatchWaitsData } from '@/lib/captures/batch-waits'
import { DEVICE_ONLINE_EVENT } from '@/lib/local-agent/presence'
import { isOnline } from '@/lib/local-agent/store'
import { postExtraction, runOwnerBatch } from './capture-finalizer'

/** How long a meeting's notes wait for the computer that writes them. */
export const BATCH_COMPUTER_WAIT = '14d'
const BATCH_COMPUTER_WAIT_MS = 14 * 24 * 60 * 60_000
/** Before another try on a computer that is on: it was busy, or the pass broke off. */
export const BATCH_RETRY_WAIT = '15m'

/**
 * A free account's end-of-meeting pass, once its computer is back
 * (src/lib/captures/batch-waits.ts), or a little later when it never went
 * away. The route asks for this again when a try fails, until the capture is
 * two weeks old; a pass somebody ran by hand meanwhile is left alone.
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
    const match = { event: DEVICE_ONLINE_EVENT, if: `async.data.deviceId == '${data.deviceId}'` }
    if (!(await step.waitForEvent('computer-online-soon', { ...match, timeout: BATCH_RETRY_WAIT }))) {
      // The event comes only when a computer that was away returns: one that is on now sends none.
      const on = await step.run('computer-on-now', async () => {
        const { data: device } = await getServiceClient().from('user_device').select('last_seen_at').eq('id', data.deviceId).maybeSingle<{ last_seen_at: string | null }>()
        return isOnline(device?.last_seen_at)
      })
      if (!on && !(await step.waitForEvent('computer-online', { ...match, timeout: BATCH_COMPUTER_WAIT }))) return { status: 'given_up' as const }
    }
    const owner = await step.run('still-open', async () => {
      const { data: row, error } = await getServiceClient()
        .from('captures')
        .select('user_id, batch_processed_at, status, created_at')
        .eq('id', data.captureId)
        .eq('workspace_id', data.workspaceId)
        .maybeSingle<{ user_id: string | null; batch_processed_at: string | null; status: string | null; created_at: string }>()
      if (error) throw new Error(`capture read failed: ${error.message}`)
      if (row && Date.now() - Date.parse(row.created_at) > BATCH_COMPUTER_WAIT_MS) return null
      return row && !row.batch_processed_at && row.status !== 'archived' && row.user_id === data.userId ? row.user_id : null
    })
    if (!owner) return { status: 'skipped' as const }
    const ids = { captureId: data.captureId, workspaceId: data.workspaceId, ownerId: owner }
    const batch = await step.run('batch', () => runOwnerBatch(getServiceClient(), ids))
    if (batch === 'completed') await step.run('post-extraction', () => postExtraction(getServiceClient(), { ...ids, captureProcessed: false }))
    return { status: batch }
  },
)
