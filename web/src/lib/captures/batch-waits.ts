/**
 * The end-of-meeting pass of a free account whose computer can't take it now:
 * our models never write those notes, so the pass waits for the computer
 * (src/lib/inngest/batch-waits.ts). The recording and its transcript are saved
 * either way, and Reprocess still works by hand.
 */
export const BATCH_WAITS_EVENT = 'capture/batch.waits_for_computer'
/** The live-agent route's 409 for such a pass. */
export const OWN_AGENT_AWAY_CODE = 'OWN_AGENT_AWAY'

export interface BatchWaitsData {
  captureId: string
  workspaceId: string
  userId: string
  deviceId: string
}

/** Ask for the pass once the computer is back. Never throws: Reprocess is still there. */
export async function queueBatchForComputer(data: BatchWaitsData): Promise<void> {
  try {
    const { inngest } = await import('@/lib/inngest/client')
    await inngest.send({ name: BATCH_WAITS_EVENT, data: { ...data } })
  } catch (err) {
    console.warn('[capture] the notes pass was not queued for the computer:', err instanceof Error ? err.message : err)
  }
}
