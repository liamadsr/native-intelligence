/**
 * What the phone company is told when a business's answering number rings.
 * The number that was called decides everything: this is a customer's call,
 * even from the owner's own phone (then it is a test, and nothing reaches the
 * calendar). It is never the owner's agent.
 *
 *   ring → POST /api/twilio/voice: the call gets its row and a one-time
 *          token, and is handed to the voice over SIP (as the meeting agent's
 *          leg is: src/lib/meeting-agent/dial-out.ts), which posts it back to
 *          /api/calls/live with the token;
 *   the voice doesn't pick up in a few seconds, calls are off, the month's
 *   minutes are used → the plain message, and the caller's words are taken
 *          down. No recording is made or kept;
 *   the owner is linking the number to Google Voice → the call that reads out
 *          a code is listened to for its digits.
 *
 * Every branch answers with something the caller can hear: a failure is the
 * plain message, never dead air. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { closedToFreeAccount, lacksPaidSeat } from '@/lib/billing/free-account.server'
import { liveApiKey } from '@/lib/calls/live-api'
import { TRUNK_SECRET_HEADER } from '@/lib/calls/caller'
import { bookingSetup } from '@/lib/customers/slots'
import { findBusinessNumber } from '@/lib/customers/numbers'
import { businessName } from '@/lib/customers/store'
import { meetingAgentSipUri } from '@/lib/meeting-agent/settings'
import { findBusinessPerson } from '@/lib/sms/store'
import { twilioVoiceWebhookUrl } from '@/lib/twilio/config'
import { normalizeE164 } from '@/lib/twilio/phone'
import { finishCall } from './after'
import { plainGreeting } from './session'
import { callLoad, minutesUsed, monthStart, openCall, patchCall, readCallSettings, writeCallSettings } from './store'
import { EMPTY_DETAILS, type CallDetails, type CallRow, type CallSettings, type CallTurn } from './types'

/** The header a customer's leg carries its one-time token in. */
export const CUSTOMER_TOKEN_HEADER = 'X-NI-Customer' // gitleaks:allow (a header name, not a secret)
/** Seconds the voice has to pick up before the plain message plays. */
export const PICKUP_SECONDS = 6
/** The longest a customer's call runs (the bridge's own cap is the same). */
export const CALL_SECONDS_MAX = 600
/** Calls one business has on the line at once, and one caller's in an hour. */
export const LIVE_CALLS_MAX = 3
export const CALLER_HOURLY_MAX = 8

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&apos;')
const twiml = (inner: string) => `<?xml version="1.0" encoding="UTF-8"?><Response>${inner}</Response>`

type Env = Record<string, string | undefined>
export type VoiceStep = 'after' | 'words' | 'code'

/** Where Twilio posts a call's next step (signed over this exact URL). */
export function voiceStepUrl(step: VoiceStep, callId: string): string {
  return `${twilioVoiceWebhookUrl()}/${step}?call=${encodeURIComponent(callId)}`
}

/** What handing a call to the voice needs, or null when this server isn't set up for calls. */
export function voiceRoute(env: Env = process.env): { sipUri: string; trunkSecret: string } | null {
  const sipUri = meetingAgentSipUri(env)
  const trunkSecret = env.GPT_LIVE_TRUNK_SECRET?.trim() ?? ''
  if (!sipUri || !liveApiKey(env) || !env.GPT_LIVE_WEBHOOK_SECRET?.trim() || !/^[0-9a-f]{16,128}$/i.test(trunkSecret)) return null
  return { sipUri, trunkSecret }
}

/** Hand the call to the voice. The caller hears ringing until it picks up. Pure. */
export function connectTwiml(route: { sipUri: string; trunkSecret: string }, token: string, callId: string): string {
  if (!/^[0-9a-f]{64}$/.test(token)) throw new Error('customer call: bad token')
  // The voice takes encrypted sound only, which Twilio sends when asked to.
  const secure = /;secure=true\b/i.test(route.sipUri) ? route.sipUri : `${route.sipUri};secure=true`
  const uri = `${secure}?${TRUNK_SECRET_HEADER}=${route.trunkSecret}&${CUSTOMER_TOKEN_HEADER}=${token}`
  return twiml(`<Dial answerOnBridge="true" timeout="${PICKUP_SECONDS}" timeLimit="${CALL_SECONDS_MAX}" action="${xml(voiceStepUrl('after', callId))}" method="POST"><Sip>${xml(uri)}</Sip></Dial>`)
}

/** The plain message, then the caller's words as text. Pure. */
export function plainTwiml(business: string, callId: string | null): string {
  const say = `<Say>${xml(plainGreeting(business))}</Say>`
  if (!callId) return twiml(`${say}<Hangup/>`)
  return twiml(`<Gather input="speech" action="${xml(voiceStepUrl('words', callId))}" method="POST" timeout="8" speechTimeout="3" actionOnEmptyResult="true">${say}</Gather>`)
}

export function thanksTwiml(): string {
  return twiml("<Say>Thanks. We'll call you back.</Say><Hangup/>")
}

const codeTwiml = (callId: string) => twiml(`<Gather input="speech dtmf" action="${xml(voiceStepUrl('code', callId))}" method="POST" timeout="25" speechTimeout="4" actionOnEmptyResult="true"/>`)

const DIGITS: Readonly<Record<string, string>> = { zero: '0', oh: '0', one: '1', two: '2', to: '2', too: '2', three: '3', four: '4', for: '4', five: '5', six: '6', seven: '7', eight: '8', nine: '9' }
/** The code in what the phone company's call said: its longest run of digits, two to eight long, or null. Pure. */
export function codeIn(said: string): string | null {
  const runs: string[] = []
  let run = ''
  for (const w of said.toLowerCase().replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/)) {
    const d = /^\d+$/.test(w) ? w : DIGITS[w]
    // "for", "to" and "too" are words unless they sit inside a run.
    if (d && (run || !['for', 'to', 'too', 'oh'].includes(w))) run += d
    else {
      if (run) runs.push(run)
      run = ''
    }
  }
  if (run) runs.push(run)
  return runs.filter((r) => r.length >= 2 && r.length <= 8).sort((a, b) => b.length - a.length)[0] ?? null
}

/** What the phone company sends for a hidden number: "anonymous", "restricted", "blocked", "unknown", "unavailable" on a keypad. */
const HIDDEN = new Set(['+266696687', '+7378742833', '+2562533', '+8656696', '+86282452253'])

/** The caller's own number, or null: hidden, or the business's own number put there by the forwarding. Pure. */
export function callerNumber(from: string, own: ReadonlyArray<string | null>): string | null {
  const phone = normalizeE164(from)
  return !phone || HIDDEN.has(phone) || own.includes(phone) ? null : phone
}

export interface RingDeps {
  now?: () => number
  env?: Env
}

/** The answering number rang. Always TwiML; null for a number that isn't a business's. Throws only when nothing could be read. */
export async function answerRing(db: SupabaseClient, params: { to: string; from: string; callSid: string }, deps: RingDeps = {}): Promise<{ twiml: string; outcome: string } | null> {
  const now = (deps.now ?? Date.now)()
  const number = await findBusinessNumber(db, params.to)
  if (!number) return null
  const name = await businessName(db, number.workspaceId)
  let callId: string | null = null
  try {
    const settings = await readCallSettings(db, number.workspaceId)
    const phone = callerNumber(params.from, [settings.business_phone, normalizeE164(params.to)])
    const base = { workspaceId: number.workspaceId, userId: number.ownerUserId, callSid: params.callSid, phone }
    if (settings.code_until && Date.parse(settings.code_until) > now) {
      const call = await openCall(db, { ...base, kind: 'code' })
      return { twiml: codeTwiml(call.id), outcome: 'code' }
    }
    // One of its own people calling is trying it out, and always a customer's call all the same.
    const test = phone ? !!(await findBusinessPerson(db, phone, number.workspaceId)) : false
    const load = await callLoad(db, number.workspaceId, phone, now)
    const call = await openCall(db, { ...base, kind: test ? 'test' : 'customer' })
    callId = call.id
    if (call.again && call.state !== 'ringing') return { twiml: plainTwiml(name, call.id), outcome: 'plain:again' }
    const why = await cantAnswer(db, { settings, test, load, workspaceId: number.workspaceId, ownerUserId: number.ownerUserId, now }, deps.env)
    if (why) return { twiml: plainTwiml(name, call.id), outcome: `plain:${why}` }
    return { twiml: connectTwiml(voiceRoute(deps.env)!, call.token, call.id), outcome: test ? 'connect:test' : 'connect' }
  } catch (err) {
    console.error(`[customer-call] ALERT ring not handled: ${err instanceof Error ? err.message : String(err)}`)
    return { twiml: plainTwiml(name, callId), outcome: 'plain:error' }
  }
}

/** Why a try in the browser can't start, or null: the same limits as a call. */
export async function cantTry(db: SupabaseClient, a: { settings: CallSettings; workspaceId: string; ownerUserId: string; now: number }): Promise<string | null> {
  const load = await callLoad(db, a.workspaceId, null, a.now)
  return overLimits(db, { ...a, load })
}

/** Why the plain message plays instead of the agent, or null. */
async function cantAnswer(db: SupabaseClient, a: { settings: CallSettings; test: boolean; load: { live: number; fromCaller: number }; workspaceId: string; ownerUserId: string; now: number }, env?: Env): Promise<string | null> {
  if (!voiceRoute(env)) return 'not_set_up'
  if (!a.settings.on && !a.test) return 'off'
  if (a.load.fromCaller >= CALLER_HOURLY_MAX && !a.test) return 'caller_limit'
  return overLimits(db, a)
}

async function overLimits(db: SupabaseClient, a: { settings: CallSettings; load: { live: number }; workspaceId: string; ownerUserId: string; now: number }): Promise<string | null> {
  if (a.load.live >= LIVE_CALLS_MAX) return 'busy'
  if ((await lacksPaidSeat(a.ownerUserId)) || (await closedToFreeAccount(a.ownerUserId, "a customer's call", a.workspaceId))) return 'no_seat'
  const { timeZone } = await bookingSetup(db, { workspaceId: a.workspaceId, ownerUserId: a.ownerUserId })
  return (await minutesUsed(db, a.workspaceId, monthStart(a.now, timeZone))) >= a.settings.minutes_per_month ? 'no_minutes' : null
}

/** The voice's leg is over, or never picked up: hang up, or play the plain message. */
export async function afterDial(db: SupabaseClient, call: CallRow, dialStatus: string): Promise<string> {
  // They were put through, or it is over: nothing more to play.
  if (call.state === 'ended' || (call.state === 'live' && dialStatus === 'completed')) return twiml('<Hangup/>')
  // It was put through and its words are kept, but closing it failed: the cron does that.
  if (dialStatus === 'completed' && call.turns?.length) return twiml('<Hangup/>')
  // The voice is out of time: its token no longer opens this call. One that got in just before
  // gives it back, and that voice's end no longer closes the call.
  if (!(await patchCall(db, call.id, { token_hash: null }, ['ringing']))) await patchCall(db, call.id, { state: 'ringing', session_id: null }, ['live'])
  return plainTwiml(await businessName(db, call.workspace_id), call.id)
}

/** The caller's words after the plain message: kept, and on Leads as a message. */
export async function takeWords(db: SupabaseClient, call: CallRow, said: string): Promise<string> {
  if (call.state === 'ended') return twiml('<Hangup/>')
  const text = said.replace(/\s+/g, ' ').trim().slice(0, 2_000)
  // With what they said before the plain message, when they did.
  const message = [call.details?.message, text].filter(Boolean).join(' ').slice(0, 600) || null
  const details = { ...EMPTY_DETAILS, ...call.details, message }
  const turns: CallTurn[] = [...(call.turns ?? []), ...(text ? [{ who: 'caller' as const, text, ms: (call.turns?.at(-1)?.ms ?? -1) + 1 }] : [])]
  // Kept first: whatever fails below, the cron closes the call with their words and tells the owner.
  await patchCall(db, call.id, { turns, details, ...(message ? { outcome: 'message' as const } : {}) }, ['ringing', 'live'])
  try {
    await closeWords(db, call, turns, details)
  } catch (err) {
    console.error(`[customer-call] ALERT call=${call.id} words kept, not closed: ${err instanceof Error ? err.message : String(err)}`)
  }
  return text ? thanksTwiml() : twiml('<Hangup/>')
}

async function closeWords(db: SupabaseClient, call: CallRow, turns: CallTurn[], details: CallDetails): Promise<void> {
  const business = { workspaceId: call.workspace_id, ownerUserId: call.user_id }
  const [settings, booking] = await Promise.all([readCallSettings(db, call.workspace_id), bookingSetup(db, business)])
  await finishCall(db, {
    call,
    setup: { business, settings, booking },
    turns,
    details: { ...details, time_zone: booking.timeZone },
    outcome: details.message ? 'message' : 'silent',
    bookingId: null,
    // The agent never spoke: none of the month's minutes.
    seconds: 0,
  })
}

/** The phone company's code: kept for the page that waits for it. */
export async function takeCode(db: SupabaseClient, call: CallRow, said: string, now = Date.now()): Promise<string> {
  const text = said.replace(/\s+/g, ' ').trim().slice(0, 600)
  // A size or a street has digits too: only words about a code, or bare digits, are one.
  const code = /\b(codes?|verif\w*|google)\b/i.test(text) || /^[\d\s]+$/.test(text) ? codeIn(text) : null
  // Not the phone company: a customer who called while the number was listening for it.
  if (!code && call.kind === 'code' && call.state !== 'ended') {
    await patchCall(db, call.id, { kind: 'customer', ...(text ? { turns: [{ who: 'caller', text, ms: 0 }], details: { ...EMPTY_DETAILS, message: text } } : {}) }, ['ringing', 'live'])
    return plainTwiml(await businessName(db, call.workspace_id), call.id)
  }
  if (call.kind === 'code' && call.state !== 'ended') {
    await patchCall(db, call.id, { state: 'ended', outcome: 'code', ended_at: new Date(now).toISOString(), details: { ...EMPTY_DETAILS, message: code } }, ['ringing', 'live'])
    const settings = await readCallSettings(db, call.workspace_id)
    await writeCallSettings(db, call.workspace_id, { ...settings, code_until: null })
  }
  return twiml('<Hangup/>')
}

/** The one-time token a customer's leg carries, or null. Pure. */
export function customerTokenOf(headers: ReadonlyArray<{ name: string; value: string }>): string | null {
  const raw = headers.find((h) => h.name.toLowerCase() === CUSTOMER_TOKEN_HEADER.toLowerCase())?.value?.trim() ?? ''
  return /^[0-9a-f]{64}$/.test(raw) ? raw : null
}

/** Whether a call says it is a customer's leg at all, well formed or not. Pure. */
export function claimsCustomerLeg(headers: ReadonlyArray<{ name: string }>): boolean {
  return headers.some((h) => h.name.toLowerCase() === CUSTOMER_TOKEN_HEADER.toLowerCase())
}
