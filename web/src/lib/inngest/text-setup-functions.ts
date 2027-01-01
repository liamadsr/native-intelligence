/** The scripted setup's jobs (src/lib/sms/setup/jobs.ts) for somebody who signed up with their phone. */
import { inngest } from './client'
import { getServiceClient } from '@/lib/admin'
import { appOrigin } from '@/lib/twilio/config'
import { TEXT_SETUP_JOB_EVENT, TEXT_SETUP_REMIND_EVENT, type SetupJob } from '@/lib/sms/setup/events'
import { runLeave, runLook, runReminder, runReword, runSend } from '@/lib/sms/setup/jobs'

/** The calendar is connected on the page right after the mail: this long for it, so the first look can say what is free. */
const CALENDAR_WAIT = '40s'

export const textSetupJob = inngest.createFunction(
  { id: 'text-setup-job', retries: 1, concurrency: [{ key: 'event.data.userId', limit: 1 }, { limit: 5 }], triggers: [{ event: TEXT_SETUP_JOB_EVENT }] },
  async ({ event, step }) => {
    const data = event.data as { userId: string; turn: string } & SetupJob
    if (data.kind === 'look') await step.sleep('calendar', CALENDAR_WAIT)
    return step.run(data.kind, async () => {
      const db = getServiceClient()
      const outcome =
        data.kind === 'look' ? await runLook(db, data.userId) : data.kind === 'send' ? await runSend(db, data.userId, data.turn) : data.kind === 'leave' ? await runLeave(db, data.userId, data.turn) : await runReword(db, data.userId, data.turn, data.change)
      console.info(`[text-setup] ${data.kind} ${outcome}`)
      return outcome
    })
  },
)

export const textSetupRemind = inngest.createFunction(
  { id: 'text-setup-remind', retries: 1, concurrency: [{ limit: 5 }], triggers: [{ event: TEXT_SETUP_REMIND_EVENT }] },
  async ({ event, step }) => {
    const { userId, at } = event.data as { userId: string; at: string }
    await step.sleepUntil('next-day', new Date(at))
    return step.run('remind', () => runReminder(getServiceClient(), userId, appOrigin()))
  },
)
