/** The scripted setup's background jobs (src/lib/inngest/text-setup-functions.ts), and when the one reminder goes. */
import { inngest } from '@/lib/inngest/client'

export const TEXT_SETUP_JOB_EVENT = 'text-setup/job'
export const TEXT_SETUP_REMIND_EVENT = 'text-setup/remind'

export type SetupJob = { kind: 'look' } | { kind: 'send' } | { kind: 'leave' } | { kind: 'reword'; change: string }

/** `key` names the answer the job is for: the row keeps the same one (SetupFind.turn), so a late job can't act for a newer answer. */
export async function requestSetupJob(userId: string, job: SetupJob, key: string): Promise<void> {
  await inngest.send({ name: TEXT_SETUP_JOB_EVENT, id: `text-setup-${job.kind}-${key}`, data: { userId, turn: key, ...job } })
}

/** Guam and the Northern Marianas: ten hours ahead of UTC. Everywhere else +1 reaches is between UTC-10 and UTC-2:30. */
const FAR_WEST = /^\+1(?:670|671)/

/**
 * The next day, at an hour that is between 8 AM and 9 PM wherever the number is
 * from, without guessing its time zone: 20:00 UTC is 10 AM in Hawaii and
 * 5:30 PM in Newfoundland in summer. Pure.
 */
export function reminderAt(nowMs: number, phone: string): Date {
  const at = new Date(nowMs)
  at.setUTCHours(FAR_WEST.test(phone) ? 23 : 20, 0, 0, 0)
  // At least half a day on, so it is the next day for them.
  while (at.getTime() - nowMs < 12 * 60 * 60_000) at.setUTCDate(at.getUTCDate() + 1)
  return at
}

export async function scheduleReminder(userId: string, phone: string, nowMs: number = Date.now()): Promise<void> {
  try {
    await inngest.send({ name: TEXT_SETUP_REMIND_EVENT, id: `text-setup-remind-${userId}`, data: { userId, at: reminderAt(nowMs, phone).toISOString() } })
  } catch (err) {
    console.warn('[text-setup] reminder not set:', err instanceof Error ? err.message : err)
  }
}
