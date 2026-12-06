/**
 * A job waiting for one of the person's computers (docs/plans/models-and-jobs.md
 * §4, phase 3; src/lib/ai/jobs/waits.ts):
 *
 *   ai-job-wait  on `ai-job/wait.started` (a wait recorded by startJobWait):
 *                1. checks now: over already (the computer took the job, or
 *                   is online and will), it is marked 'ran';
 *                2. sleeps in `step.waitForEvent('device/online')` for THAT
 *                   person's THAT computer (sent once per offline-to-online
 *                   transition by the heartbeat, src/lib/local-agent/presence.ts),
 *                   until the wait's end;
 *                3. back: 'ran' (the computer takes the job itself); out: the
 *                   rule's outcome (skip, or a fall back offered in the chat
 *                   when it needs the person's yes), said in the job's chat.
 *                Run now or Cancel (`ai-job/wait.resolved`) stops the sleep.
 *                No cron.
 *
 * A wake-up can't be lost (C3): Inngest hears only events sent after the
 * sleep began, so a computer that came back between step 1's check and the
 * sleep would be missed. The sleep is therefore cut into pieces of at most
 * WAIT_RECHECK_MS, each followed by the same check, and step 3 checks the
 * computer once more before the rule's outcome. A missed wake-up costs at
 * most one piece, never the job.
 */
import { getServiceClient } from '@/lib/admin'
import { DEVICE_ONLINE_EVENT } from '@/lib/local-agent/presence'
import { checkWaitNow, finishWait, WAIT_RESOLVED_EVENT, WAIT_STARTED_EVENT, type WaitStartedData } from '@/lib/ai/jobs/waits'
import { inngest } from './client'

/** The longest a wait sleeps before it checks the computer itself again. */
export const WAIT_RECHECK_MS = 10 * 60_000

/** The pieces a wait sleeps in: each piece's end, the last one the wait's own. Pure. */
export function waitPieces(startMs: number, expiresAt: string): string[] {
  const end = Date.parse(expiresAt)
  if (!Number.isFinite(end) || end <= startMs) return [expiresAt]
  const out: string[] = []
  for (let t = startMs + WAIT_RECHECK_MS; t < end; t += WAIT_RECHECK_MS) out.push(new Date(t).toISOString())
  out.push(new Date(end).toISOString())
  return out
}

export const aiJobWait = inngest.createFunction(
  {
    id: 'ai-job-wait',
    retries: 3,
    cancelOn: [{ event: WAIT_RESOLVED_EVENT, match: 'data.waitId' }],
    triggers: [{ event: WAIT_STARTED_EVENT }],
  },
  async ({ event, step }) => {
    const data = event.data as WaitStartedData
    if (!data?.waitId || !data.userId || !data.deviceId || !data.expiresAt) return { skipped: 'bad_event' }
    const now = await step.run('check-now', () => checkWaitNow(getServiceClient(), data.waitId))
    if (now === 'done') return { done: 'at_start' }
    // Memoized: a replay sleeps in the same pieces.
    const pieces = await step.run('plan-pieces', () => waitPieces(Date.now(), data.expiresAt))
    for (let i = 0; i < pieces.length; i++) {
      const back = await step.waitForEvent(i === 0 ? 'computer-back' : `computer-back-${i}`, {
        event: DEVICE_ONLINE_EVENT,
        timeout: new Date(pieces[i]),
        if: 'async.data.userId == event.data.userId && async.data.deviceId == event.data.deviceId',
      })
      if (back) {
        const status = await step.run(i === 0 ? 'computer-back' : `computer-back-finish-${i}`, () => finishWait(getServiceClient(), data.waitId, true))
        return { status }
      }
      if (i < pieces.length - 1) {
        const again = await step.run(`check-again-${i + 1}`, () => checkWaitNow(getServiceClient(), data.waitId))
        if (again === 'done') return { done: `piece_${i + 1}` }
      }
    }
    const status = await step.run('wait-over', () => finishWait(getServiceClient(), data.waitId, false))
    return { status }
  },
)
