import type { SupabaseClient } from '@supabase/supabase-js'
import { getServiceClient } from '@/lib/admin'
import type { GetStepTools } from 'inngest'
import { inngest } from './client'
import { isOnline } from '@/lib/local-agent/store'
import { DEVICE_ONLINE_EVENT } from '@/lib/local-agent/presence'
import { heldTurnError } from '@/lib/chat/app-message-hand-over'
import { APP_MESSAGE_TURN_REQUESTED_EVENT, parseHomeTurnRequested, type HomeTurnRequestedData } from '@/lib/chat/home-turn'
import {
  HOME_TURN_MAX_READ_STEPS,
  claimHomeTurn,
  continueHomeTurn,
  finishHomeTurn,
  holdHomeTurn,
  homeTurnLogLine,
  planHomeTurn,
  recordSkippedHomeTurn,
  type HomeTurnClaim,
  type HomeTurnPlan,
  type HomeTurnPlanResult,
  type HomeTurnReadState,
  type HomeTurnRow,
  type HomeTurnStepResult,
} from '@/lib/chat/home-turn-server'
import { hydrateChannelPlan, redactChannelPlan } from '@/lib/chat/channel-turn-server'
import { ownAgentSend, runOwnAgentHomeTurn, startOwnAgentHomeTurn } from '@/lib/chat/own-agent-turn'

/**
 * How long an in-app turn waits for another home turn's lease, and how many
 * times (10 min in all, as a text's): the person is waiting in the chat.
 */
export const APP_MESSAGE_TURN_LEASE_WAIT = '20s'
export const APP_MESSAGE_TURN_LEASE_WAITS = 30

/** How long a message waits before it is tried again on a computer that is running all it can. */
export const APP_MESSAGE_BUSY_WAIT = '1m'
/** How long a message waits for its computer to wake. After that the person asks again. */
export const APP_MESSAGE_COMPUTER_WAIT = '14d'

/**
 * Until the computer comes back (its `device/online` event). It may have come
 * back between the check and this wait, when no event will come: looked at
 * once more, a little later, before the long wait.
 */
async function waitForComputer(step: GetStepTools<typeof inngest>, deviceId: string): Promise<void> {
  const match = { event: DEVICE_ONLINE_EVENT, if: `async.data.deviceId == '${deviceId}'` }
  if (await step.waitForEvent('own-agent-online-soon', { ...match, timeout: '1m' })) return
  const online = await step.run('own-agent-online-now', async () => {
    const { data: device } = await getServiceClient().from('user_device').select('last_seen_at').eq('id', deviceId).maybeSingle<{ last_seen_at: string | null }>()
    return isOnline(device?.last_seen_at)
  })
  if (!online) await step.waitForEvent('own-agent-online', { ...match, timeout: APP_MESSAGE_COMPUTER_WAIT })
}

/** What the send and read steps return: still reading (the cursor), settled (outcomes only), or failed. */
export type AppMessageTurnStep =
  | { kind: 'reading'; state: HomeTurnReadState }
  | { kind: 'settled'; outcome: string; written: boolean }
  | { kind: 'failed'; error: string }

/**
 * Send (or read on) and, once the turn is read to its end, finish it in the
 * SAME step: so the reply's words never become a step output (as a text
 * turn's, src/lib/inngest/text-turn.ts). Only a turn still running at a
 * step's budget hands on its read state.
 */
export async function appMessageTurnStep(
  supabase: SupabaseClient,
  data: HomeTurnRequestedData,
  row: HomeTurnRow,
  run: () => Promise<HomeTurnStepResult>,
  lastStep: boolean,
  deps: { finish?: typeof finishHomeTurn } = {},
): Promise<AppMessageTurnStep> {
  const result = await run()
  if (result.kind === 'failed') return { kind: 'failed', error: result.error }
  if (!result.result.done && !lastStep) return { kind: 'reading', state: result.result.state }
  const read = result.result
  const finished = await (deps.finish ?? finishHomeTurn)(supabase, data, row, read)
  const outcome = read.done && read.end !== 'completed' ? `${finished.outcome}:${read.end}` : finished.outcome
  return { kind: 'settled', outcome, written: finished.written }
}

/**
 * home/app-message-turn.requested → the person's message typed in the app's
 * chat, answered by their own Claude Code (docs/plans/models-and-jobs.md):
 * api/account/chat/hand-over wrote the message into their home thread
 * (marked handed over) and sent the event; this runs the home-turn steps
 * with reason 'app_message' (src/lib/chat/home-turn-server.ts). The plan
 * gathers every handed-over message no earlier such turn carried, so two
 * typed in a row while the first waits for the lease become one turn, and a
 * retried event finds nothing new.
 *
 * Its own function, not home/turn.requested: no 90 s debounce (the person is
 * waiting in the chat) and its own lease wait. It still takes the home
 * thread's lease (claimHomeTurn), so it never runs over a digest, a report or
 * a text in the same thread, and turns of one thread run one at a time
 * (the concurrency key, then the lease).
 *
 * Then own-agent-start (the session for their Claude Code, or our models at
 * once when it can't take it: the person's message never waits for it),
 * the waits, and the send, which is Claude Code's answer or the eve send on
 * our models marked as fallen back; the reply is written as the turn's
 * `home-turn:<row>` message, which the chat shows live. Never a channel post.
 * The person's words never ride a step output: the plan hands on ids only,
 * and the send step reads them back (channel-turn-server.ts).
 * One `[app-message-turn]` line per run.
 */
export const appMessageTurn = inngest.createFunction(
  {
    id: 'app-message-turn',
    retries: 2,
    concurrency: [{ limit: 1, key: 'event.data.conversationId' }],
    triggers: [{ event: APP_MESSAGE_TURN_REQUESTED_EVENT }],
  },
  async ({ event, step }) => {
    const data = parseHomeTurnRequested(event.data)
    if (!data || data.reason !== 'app_message') {
      console.info(appMessageTurnLogLine({ conversationId: '-', outcome: 'bad_event' }))
      return { status: 'skipped', reason: 'bad_event' }
    }

    let plan: Extract<HomeTurnPlanResult, { ok: true }> | null = null
    let row: HomeTurnRow | null = null
    for (let attempt = 0; ; attempt++) {
      const suffix = attempt === 0 ? '' : `-${attempt}`
      const planned = (await step.run(`plan${suffix}`, async () => redactChannelPlan(await planHomeTurn(getServiceClient(), data)))) as HomeTurnPlanResult
      if (!planned.ok) {
        // A skip with messages to carry records its row: the chat reads it as this message's end.
        const record = planned.record
        if (record) await step.run(`record-skip${suffix}`, () => recordSkippedHomeTurn(getServiceClient(), data, { reason: planned.reason, record }))
        console.info(appMessageTurnLogLine({ conversationId: data.conversationId, messages: record?.channelMessages?.length, outcome: planned.reason }))
        return { status: 'skipped', reason: planned.reason }
      }
      const claim = (await step.run(`claim${suffix}`, () => claimHomeTurn(getServiceClient(), data, planned))) as HomeTurnClaim
      if (claim.kind === 'duplicate') {
        console.info(appMessageTurnLogLine({ conversationId: data.conversationId, messages: planned.channelMessages?.length, outcome: 'duplicate' }))
        return { status: 'skipped', reason: 'duplicate' }
      }
      if (claim.kind === 'busy') {
        if (attempt >= APP_MESSAGE_TURN_LEASE_WAITS) {
          // Recorded, so the chat stops waiting and shows its failure line.
          await step.run('record-busy', () =>
            recordSkippedHomeTurn(getServiceClient(), data, {
              reason: 'busy',
              record: { dedupeKey: planned.dedupeKey, reports: [], workItemIds: [], sessionId: planned.sessionId, channelMessages: planned.channelMessages },
            }),
          )
          console.info(appMessageTurnLogLine({ conversationId: data.conversationId, messages: planned.channelMessages?.length, outcome: 'busy' }))
          return { status: 'skipped', reason: 'busy' }
        }
        await step.sleep(`lease-wait-${attempt + 1}`, APP_MESSAGE_TURN_LEASE_WAIT)
        continue
      }
      plan = planned
      row = claim.row
      break
    }

    if (!plan || !row) return { status: 'skipped', reason: 'busy' }
    const turnPlan: HomeTurnPlan = plan
    const turnRow = row
    const messages = turnPlan.channelMessages?.length
    // The job set to the person's own Claude Code or Codex (src/lib/chat/own-agent-turn.ts): its answer, or our models at once.
    const own = await runOwnAgentHomeTurn(
      step,
      data,
      turnRow,
      async () => {
        const supabase = getServiceClient()
        return startOwnAgentHomeTurn(supabase, data, () => hydrateChannelPlan(supabase, data, turnPlan), turnRow)
      },
      getServiceClient,
    )
    // A free account (our models closed) and the computer can't take it now:
    // the turn ends unsent, so its messages stay for the next one, and that
    // one is asked for when the computer wakes (or in a minute, when it is
    // only busy). The chat shows why meanwhile (appMessageRowState).
    if (own.kind === 'unavailable') {
      await step.run('own-agent-hold', () => holdHomeTurn(getServiceClient(), turnRow, turnPlan.dedupeKey, heldTurnError(own)))
      console.info(appMessageTurnLogLine({ conversationId: data.conversationId, rowId: turnRow.id, messages, outcome: `held:${own.why}` }))
      if (own.why === 'not_ready') return { status: 'skipped', reason: 'own_agent_not_ready', rowId: turnRow.id }
      if (own.why === 'busy') await step.sleep('own-agent-busy', APP_MESSAGE_BUSY_WAIT)
      else await waitForComputer(step, own.deviceId)
      await step.sendEvent('own-agent-again', { id: `app-message-again:${turnRow.id}`, name: APP_MESSAGE_TURN_REQUESTED_EVENT, data: { ...data } })
      return { status: 'skipped', reason: 'own_agent_unavailable', rowId: turnRow.id }
    }
    let step_ = (await step.run('send', async () => {
      const supabase = getServiceClient()
      const hydrated = await hydrateChannelPlan(supabase, data, turnPlan)
      return appMessageTurnStep(supabase, data, turnRow, () => ownAgentSend(supabase, data, hydrated, turnRow, own), false)
    })) as AppMessageTurnStep
    for (let n = 1; n <= HOME_TURN_MAX_READ_STEPS && step_.kind === 'reading'; n++) {
      const state = step_.state
      step_ = (await step.run(`read-${n}`, async () => {
        const supabase = getServiceClient()
        return appMessageTurnStep(supabase, data, turnRow, () => continueHomeTurn(supabase, data, turnPlan, turnRow, state), n === HOME_TURN_MAX_READ_STEPS)
      })) as AppMessageTurnStep
    }
    if (step_.kind === 'failed') {
      console.info(appMessageTurnLogLine({ conversationId: data.conversationId, rowId: turnRow.id, messages, outcome: step_.error }))
      return { status: 'failed', reason: step_.error, rowId: turnRow.id }
    }
    if (step_.kind !== 'settled') return { status: 'failed', reason: 'unsettled', rowId: turnRow.id }
    console.info(appMessageTurnLogLine({ conversationId: data.conversationId, rowId: turnRow.id, messages, outcome: step_.outcome }))
    return { status: 'done', outcome: step_.outcome, rowId: turnRow.id, written: step_.written }
  },
)

/** The one log line per run. Counts and ids only (never a word of a message). */
export function appMessageTurnLogLine(args: { conversationId: string; rowId?: string; messages?: number; outcome: string }): string {
  return homeTurnLogLine({ conversationId: args.conversationId, rowId: args.rowId, reports: args.messages, outcome: args.outcome })
    .replace('[home-turn]', '[app-message-turn]')
    .replace(' reports=', ' messages=')
}
