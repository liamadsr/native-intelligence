/**
 * The Dreamer's runs (docs/plans/dreamer.md; src/lib/dreamer/run.ts),
 * requested by the hourly member scan (./agent-events.ts agentEventDigest)
 * at 03:00 (the nightly reflection), 07:00, 11:00, 15:00 and 19:00 local.
 *
 * dreamerRun, one per person and slot (Inngest id
 * `dreamer:<user>:<workspace>:<local date>:<hour>`), one at a time per
 * person and five overall (the plan's limit). One step: the gates (home
 * thread, the kill switch, a dormant workspace, the usage limits) and the
 * start through startServerHelper (kind 'dreamer', whose admission holds one
 * working per person and six a UTC day). Its output is the outcome and the
 * run id only. The run itself is a work run (src/lib/inngest/work-run-functions.ts);
 * it reports only to the main agent (notify_parent), never to the person.
 *
 * A run set to a model on the person's computer waits while a meeting uses
 * that computer (jobHeldByMeeting, 2026-12-07): its calls would only be held
 * there, and one already in flight can't be interrupted. It looks again every
 * DREAMER_MEETING_WAIT, and after DREAMER_MEETING_CHECKS looks the slot is
 * skipped (`in_meeting`); the next slot is four hours later.
 */
import { getServiceClient } from '@/lib/admin'
import { checkUsageLimits } from '@/lib/ai/auth'
import { startServerHelper } from '@/lib/chat/start-helper'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { DREAMER_REQUESTED_EVENT, dreamerLogLine, parseDreamerRequest, runDreamerFor, type DreamerRunDeps } from '@/lib/dreamer/run'
import { jobHeldByMeeting } from '@/lib/local-agent/local-model-calls'
import { inngest } from './client'
import { workspaceDormancy } from './flow-functions'

/** The live gates and start (each a seam in runDreamerFor). */
export function defaultDreamerDeps(): DreamerRunDeps {
  return {
    pausedState: readAgentPausedState,
    // Fails CLOSED (runDreamerFor): a dormancy that can't be read throws, and the run skips.
    isDormant: async (supabase, workspaceId) => {
      const state = await workspaceDormancy(supabase as Parameters<typeof workspaceDormancy>[0], workspaceId)
      if (state === 'unknown') throw new Error('dormancy could not be read')
      return state === 'dormant'
    },
    // Opted in to the ChatGPT free tier: a person on their own plan passes, as a home turn's check does.
    checkUsage: (userId, workspaceId) => checkUsageLimits(userId, undefined, { chatgptPlan: true, workspaceId, ownAgent: 'dreamer' }),
    startHelper: startServerHelper,
  }
}

/** How long a run waits between looks while a meeting uses its computer, and how many looks (an hour). */
export const DREAMER_MEETING_WAIT = '10m'
export const DREAMER_MEETING_CHECKS = 7

export const dreamerRun = inngest.createFunction(
  {
    id: 'dreamer-run',
    retries: 1,
    // One at a time per person; the plan's limit (5) overall.
    concurrency: [{ limit: 1, key: 'event.data.userId' }, { limit: 5 }],
    triggers: [{ event: DREAMER_REQUESTED_EVENT }],
  },
  async ({ event, step }) => {
    const data = parseDreamerRequest(event.data)
    if (!data) {
      console.info(dreamerLogLine(null, { status: 'skipped', reason: 'bad_event' }))
      return { status: 'skipped', reason: 'bad_event' }
    }
    for (let look = 0; look < DREAMER_MEETING_CHECKS; look++) {
      const held = await step.run(`meeting-${look}`, () => jobHeldByMeeting(getServiceClient(), data.userId, 'dreamer'))
      if (!held) break
      if (look === DREAMER_MEETING_CHECKS - 1) {
        const skipped = { status: 'skipped' as const, reason: 'in_meeting' as const }
        console.info(dreamerLogLine(data, skipped))
        return skipped
      }
      await step.sleep(`meeting-wait-${look}`, DREAMER_MEETING_WAIT)
    }
    const result = await step.run('start', () => runDreamerFor(getServiceClient(), data, defaultDreamerDeps()))
    console.info(dreamerLogLine(data, result))
    return result
  },
)
