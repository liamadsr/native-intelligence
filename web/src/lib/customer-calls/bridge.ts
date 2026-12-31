/**
 * A customer's call, from the voice picking up to its notes. The same bridge
 * as the owner's own calls (src/lib/calls/live-bridge.ts), with a customer's
 * hand-offs: what they said is read (./understand.ts), the business's rules
 * decide the next line (./brain.ts), and that line is said. No hand-off here
 * ever runs the owner's agent.
 *
 * It also sees to what the voice can't: that the opening said it is an AI
 * taking notes, that no price was said that isn't ours, that a silent line is
 * let go after two tries, and that the call hangs up once goodbye was said.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { runLiveCall, type LiveCallControl, type LiveCallDeps } from '@/lib/calls/live-bridge'
import type { CallTurnResult } from '@/lib/calls/call-turn-server'
import { CallTranscript } from '@/lib/calls/transcript'
import { finishCall } from './after'
import { callDeps } from './book'
import { CallBrain, type BrainDeps } from './brain'
import { brainContext, type CallSetup } from './setup'
import { CANT_HEAR, NOTICE, customerGreeting } from './session'
import { patchCall } from './store'
import type { CallRow, CallTurn } from './types'
import { hearCaller, type Heard, type HearInput } from './understand'

/** No word from them for this long at the start: said once, then again, then the call is let go. */
export const SILENT_MS = 12_000
/** How often what was said is saved while they talk (the strip on Leads reads it, and a lost call keeps it). */
const SAVE_MS = 4_000
/** A listening step that failed this fast is tried once more. */
const RETRY_WITHIN_MS = 5_000
/** A goodbye that was never heard ends the call anyway. */
const GOODBYE_MAX_MS = 12_000

export const TROUBLE = "Sorry, I missed that. Could you say it again?"

export interface CustomerCallDeps {
  supabase: SupabaseClient
  live?: typeof runLiveCall
  liveDeps?: Omit<LiveCallDeps, 'supabase' | 'runTurn' | 'onEvent'>
  hear?: (input: HearInput) => Promise<Heard>
  brainDeps?: BrainDeps
  finish?: typeof finishCall
  save?: typeof patchCall
  every?: (fn: () => void, ms: number) => () => void
  now?: () => number
}

/** The dollar amounts in a line. Pure. */
export function amountsIn(text: string): number[] {
  return [...text.matchAll(/\$\s?(\d[\d,]*(?:\.\d{1,2})?)/g)].map((m) => Number(m[1].replace(/,/g, '')))
}

/**
 * The read-back was said, as far as its price, before they said yes. The voice
 * may say it in its own way, so its length is what is held to, and any price
 * in it must be one we gave. Pure.
 */
export function wasRead(said: string, line: string, lenient: boolean, allowed: ReadonlySet<number>): boolean {
  if (said.length < line.length * (lenient ? 0.5 : 0.75)) return false
  const amounts = amountsIn(said)
  if (!amounts.every((a) => allowed.has(a))) return false
  // Said in figures, each amount is there as often as in the line: the total comes last, so one cut off before it was not read.
  const times = (list: number[], a: number) => list.filter((x) => x === a).length
  const needed = amountsIn(line)
  if (amounts.length) return needed.every((a) => times(amounts, a) >= times(needed, a))
  return !amountsIn(line).length || /\b(hundred|thousand|dollars?)\b/i.test(said)
}

/** The opening said what it must. Pure. */
export function saidNotice(text: string): boolean {
  return /\b(a\.?i\.?|artificial)\b/i.test(text) && /\bnotes?\b/i.test(text)
}

const startTimer = (fn: () => void, ms: number) => {
  const t = setInterval(fn, ms)
  t.unref?.()
  return () => clearInterval(t)
}

/** Run one call to its end and write what came of it. Rejects only when the voice can't be attached to. */
export async function runCustomerCall(args: { sessionId: string; call: CallRow; setup: CallSetup; apiKey: string }, deps: CustomerCallDeps): Promise<CallBrain> {
  const { call, setup } = args
  const db = deps.supabase
  const now = deps.now ?? Date.now
  const save = deps.save ?? patchCall
  const test = call.kind === 'test'
  const { timeZone } = setup.booking
  const transcript = new CallTranscript()
  const brain: CallBrain = new CallBrain(
    brainContext(setup, { test, hasNumber: !!call.caller_phone || test }),
    deps.brainDeps ??
      callDeps(db, {
        business: setup.business,
        settings: setup.settings,
        kind: setup.booking.rules.bookingKind,
        timeZone,
        phone: () => call.caller_phone ?? brain.details.phone,
        callerPhone: call.caller_phone,
        test,
      }),
  )
  const today = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(now()))
  const startedAt = now()
  let control: LiveCallControl | null = null
  let ending: number | null = null
  let lastHeardAt = startedAt
  let silentTries = 0
  let callerSpoke = false
  let noticeChecked = false
  let saved = 0
  /** Every amount we gave it to say, and the business's own: any other is a mistake. */
  const allowed = new Set<number>([...setup.settings.prices.map((p) => p.cents / 100), ...(setup.settings.fee_cents ? [setup.settings.fee_cents / 100] : []), ...setup.settings.answers.flatMap((a) => amountsIn(a.text))])

  const turns = (): CallTurn[] => transcript.turns()
  const hear = deps.hear ?? ((input: HearInput) => hearCaller(db, input))

  const runTurn = async ({ words }: { words: string }): Promise<CallTurnResult> => {
    // Goodbye was said: nothing more is started.
    if (ending !== null) return { kind: 'quiet', outcome: 'ending' }
    const ms = transcript.lastCallerEndMs() ?? 0
    let heard: Heard
    try {
      const input: HearInput = { userId: setup.business.ownerUserId, workspaceId: setup.business.workspaceId, today, known: brain.known(), asked: brain.asked, before: turns(), words }
      const asked = now()
      // A garbled answer is worth one more try while they still wait; a slow one isn't.
      heard = await hear(input).catch((err) => (now() - asked < RETRY_WITHIN_MS ? hear(input) : Promise.reject(err)))
    } catch (err) {
      console.warn(`[customer-call] call=${call.id} not understood: ${err instanceof Error ? err.name : 'error'}`)
      return { kind: 'notice', text: TROUBLE, outcome: 'not_understood' }
    }
    const was = `${brain.outcome}:${brain.bookingId}`
    const step = await brain.next(heard, ms, words, (since, line, lenient) => wasRead(transcript.agentBefore(since, heard.answerWords ?? ''), line, lenient, allowed))
    // Booked or moved: on the call's row now, so a restart in the next minute still knows it.
    if (!test && brain.bookingId && was !== `${brain.outcome}:${brain.bookingId}`) {
      const booked = { outcome: brain.outcome, booking_id: brain.bookingId, details: brain.details, turns: turns() }
      await save(db, call.id, booked, ['live'], call.session_id).catch((err) => console.error(`[customer-call] ALERT call=${call.id} booking not kept on the call: ${err instanceof Error ? err.message : String(err)}`))
    }
    if (step.say) for (const a of amountsIn(step.say)) allowed.add(a)
    if (step.end) ending = now()
    if (!step.say) return { kind: 'quiet', outcome: `customer:${heard.intent}` }
    return { kind: 'notice', text: step.say, outcome: `customer:${brain.outcome ?? heard.intent}` }
  }

  const tick = () => {
    const at = now()
    if (ending !== null && control) {
      const { endMs } = transcript.agentSince(0)
      const sinceEnding = at - ending
      // The words come ahead of the sound: hang up once their time on the call's clock is over.
      if (sinceEnding > GOODBYE_MAX_MS || (sinceEnding > 3_500 && endMs !== null && at - startedAt > endMs + 1_200)) control.close()
      return
    }
    if (!callerSpoke && control && at - lastHeardAt > SILENT_MS) {
      lastHeardAt = at
      silentTries++
      control.say(silentTries === 1 ? "Hello? I can't hear anything. Is someone there?" : CANT_HEAR)
      if (silentTries >= 2) ending = at
    }
    const list = turns()
    const size = list.reduce((n, t) => n + t.text.length, 0)
    if (size !== saved) {
      saved = size
      void save(db, call.id, { turns: list, details: brain.details }, ['live'], call.session_id).catch(() => {})
    }
  }
  const stop = (deps.every ?? startTimer)(tick, Math.min(SAVE_MS, 1_000))

  try {
    await (deps.live ?? runLiveCall)(
      {
        sessionId: args.sessionId,
        caller: { userId: setup.business.ownerUserId, workspaceId: setup.business.workspaceId, via: 'customer' },
        apiKey: args.apiKey,
        greeting: customerGreeting(setup.name, setup.settings.first_words),
      },
      {
        ...deps.liveDeps,
        supabase: db,
        runTurn,
        onEvent: (event, c) => {
          control = c
          if (event.type === 'session.input_transcript.delta') {
            // It has the floor for the first time: check what was said before.
            if (!noticeChecked) {
              noticeChecked = true
              if (!saidNotice(transcript.agentSince(0).text)) c.say(`Just so you know, ${NOTICE.charAt(0).toLowerCase()}${NOTICE.slice(1)}`.replace("i'm", "I'm"))
            }
            transcript.addInput(event.delta, event.start_ms, event.end_ms)
            callerSpoke = true
            lastHeardAt = now()
          } else if (event.type === 'session.output_transcript.delta') transcript.addOutput(event.delta, event.start_ms, event.end_ms)
        },
      },
    )
  } finally {
    stop()
  }
  await (deps.finish ?? finishCall)(db, {
    call,
    setup,
    turns: turns(),
    details: brain.details,
    outcome: brain.outcome,
    bookingId: brain.bookingId,
    seconds: Math.max(1, Math.round((now() - startedAt) / 1000)),
  })
  return brain
}
