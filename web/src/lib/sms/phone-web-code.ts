/**
 * A six-digit code on a web page, for somebody who isn't signed in: signing up
 * from the home page, and signing in with a phone number (phone_web_code,
 * migration 764).
 *
 *   start   the number is checked and texted a code. The row is bound to this
 *           browser by a token in an HttpOnly cookie (the "challenge"), so a
 *           code read over a shoulder is no use in another browser.
 *   check   five tries, ten minutes, each counted before it is compared.
 *           Nothing about the number's account is said before the code is right.
 *   then    signing up, and nobody has the number: the account is made and the
 *           browser signed in. Somebody has it: "is it yours?".
 *
 * A code proves who holds the phone today, and numbers get handed on. So it
 * only ever opens an account that has nothing but the number. One with an email
 * needs that too: Google's sign-in, or a link we send there. And "I just got
 * this number" makes a new account and leaves the old one shut.
 */
import { createHash, createHmac, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendSignInLink, signInAddress } from '@/lib/auth/sign-in-link'
import { startPhoneSession } from '@/lib/auth/phone-session'
import { sendSms } from '@/lib/twilio/client'
import { twilioConfig } from '@/lib/twilio/config'
import { cannotGetTexts } from '@/lib/twilio/number-type'
import { isNanpNumber, normalizeE164 } from '@/lib/twilio/phone'
import { SMS_CONSENT_VERSION, verificationText } from './consent'
import { PHONE_CODE_MAX_ATTEMPTS, codeKey, generatePhoneCode, hashPhoneCode, hashesMatch } from './phone-verification'
import { makeTextAccount, welcomeTextAccount } from './setup/account'
import { NUMBER_CHECK_USD, SEGMENT_USD, spendTextSignup } from './setup/store'
import { createPhoneAccount } from './signup-account'
import { placesLeft } from './signup'
import { findLinkedPhone, recordOutbound, unlinkedNumberOptedOut, type LinkedPhone } from './store'

const MINUTE = 60_000
// How many codes one number, one address and everybody get is in take_phone_web_code (migration 764).
/** After the right code, this long to answer what it asks. */
export const PROVED_MS = 15 * MINUTE

export type WebCodeIntent = 'signup' | 'signin'

export type StartFailure = 'invalid' | 'country' | 'consent' | 'limited' | 'stopped' | 'cannot_text' | 'full' | 'off' | 'failed'
export type StartWebCode = { ok: true; challenge: string } | { ok: false; reason: StartFailure }

/** What the page shows next, once the code is right. */
export type Proved =
  | { next: 'in'; made: boolean }
  /** Signing up, and the number has an account. */
  | { next: 'known' }
  /** The account has an email: that too. `google`: their Google sign-in opens it. */
  | { next: 'second'; google: boolean }
  /** Signing in, and nobody has the number. */
  | { next: 'none' }
  | { next: 'full' | 'recent' | 'stopped' | 'failed' }
export type CheckWebCode = Proved | { next: 'wrong'; left: number } | { next: 'expired' | 'tries' }

interface Row {
  id: string
  phone_e164: string
  intent: WebCodeIntent
  code_hash: string
  attempts: number
  consent_version: string | null
  expires_at: string
  verified_at: string | null
  consumed_at: string | null
}
const COLUMNS = 'id, phone_e164, intent, code_hash, attempts, consent_version, expires_at, verified_at, consumed_at'
const challengeHash = (token: string) => createHash('sha256').update(`phone-web-code:${token}`).digest('hex')
/** The code's binding: this row's challenge and number. */
const codeHash = (code: string, challenge: string, phone: string, key: string) => hashPhoneCode(code, { userId: `web:${challengeHash(challenge)}`, phone }, key)

export interface WebCodeDeps {
  now?: () => number
  send?: typeof sendSms
  code?: () => string
  cannotText?: (phone: string) => Promise<boolean>
  configured?: () => boolean
  session?: (userId: string) => Promise<boolean>
  make?: typeof makeTextAccount
  welcome?: typeof welcomeTextAccount
  address?: typeof signInAddress
  link?: typeof sendSignInLink
}

/** Whether the home page shows its phone field (text_signup_limits.home_open, with texting set up). Never throws. */
export async function homeSignupOpen(db: SupabaseClient): Promise<boolean> {
  if (!twilioConfig()) return false
  try {
    const { data, error } = await db.from('text_signup_limits').select('home_open, accounts_per_day').maybeSingle<{ home_open: boolean; accounts_per_day: number }>()
    return !error && data?.home_open === true && data.accounts_per_day > 0
  } catch {
    return false
  }
}

/** Text a code. Never throws. */
export async function startWebCode(
  db: SupabaseClient,
  args: { phone: unknown; intent: WebCodeIntent; consent: unknown; consentVersion: unknown; ip: string | null },
  deps: WebCodeDeps = {},
): Promise<StartWebCode> {
  const phone = normalizeE164(args.phone)
  if (!phone) return { ok: false, reason: 'invalid' }
  if (!isNanpNumber(phone)) return { ok: false, reason: 'country' }
  const signup = args.intent === 'signup'
  if (signup && (args.consent !== true || args.consentVersion !== SMS_CONSENT_VERSION)) return { ok: false, reason: 'consent' }
  const key = codeKey()
  if (!key || !(deps.configured ?? (() => twilioConfig() !== null))()) return { ok: false, reason: 'off' }
  const now = (deps.now ?? Date.now)()
  const ipHash = args.ip ? createHmac('sha256', key).update(`phone-web-ip:${args.ip}`).digest('hex') : null

  try {
    const linked = await findLinkedPhone(db, phone)
    if (await hasStopped(db, phone, linked)) return { ok: false, reason: 'stopped' }
    // The same answer whether or not the number has an account.
    if (signup && !(await homeOpen(db))) return { ok: false, reason: 'off' }
    if (signup && !(await placesLeft(db, now))) return { ok: false, reason: 'full' }

    const challenge = randomBytes(24).toString('base64url')
    const code = (deps.code ?? generatePhoneCode)()
    // Counted and written in one step, so a burst of requests can't pass the limits together.
    const { data: took, error } = await db.rpc('take_phone_web_code', {
      p_phone: phone,
      p_intent: args.intent,
      p_challenge_hash: challengeHash(challenge),
      p_code_hash: codeHash(code, challenge, phone, key),
      p_consent_version: signup ? SMS_CONSENT_VERSION : null,
      p_ip_hash: ipHash,
    })
    if (error) throw new Error(`no code taken: ${error.message}`)
    if (took === 'day_full') console.error('[phone-web-code] ALERT the day’s sign-in codes are used up')
    if (took !== 'first' && took !== 'ok') return { ok: false, reason: 'limited' }
    if (signup) {
      // The number's first code of the day asks what kind of number it is.
      if (took === 'first') {
        if (!(await spendTextSignup(db, null, 'check', NUMBER_CHECK_USD))) return { ok: false, reason: 'full' }
        if (await (deps.cannotText ?? cannotGetTexts)(phone)) return { ok: false, reason: 'cannot_text' }
      }
      if (!(await spendTextSignup(db, null, 'text', SEGMENT_USD))) return { ok: false, reason: 'full' }
    }
    const sent = await (deps.send ?? sendSms)(phone, verificationText(code))
    if (!sent.ok) return { ok: false, reason: sent.reason === 'unsubscribed' ? 'stopped' : sent.reason === 'refused' ? 'cannot_text' : 'failed' }
    await recordOutbound(db, { phone, kind: 'verification', sid: sent.sid })
    return { ok: true, challenge }
  } catch (err) {
    console.error('[phone-web-code] no code:', err instanceof Error ? err.message : err)
    return { ok: false, reason: 'failed' }
  }
}

const homeOpen = async (db: SupabaseClient) => {
  const { data, error } = await db.from('text_signup_limits').select('home_open').maybeSingle<{ home_open: boolean }>()
  return !error && data?.home_open === true
}

/** They told this number to stop. A link that is there says so itself; without one, their texts do. */
const hasStopped = async (db: SupabaseClient, phone: string, linked: LinkedPhone | null) => linked?.optedOut === true || (!linked && (await unlinkedNumberOptedOut(db, phone)))

async function rowOf(db: SupabaseClient, challenge: unknown): Promise<Row | null> {
  if (typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(challenge)) return null
  const { data, error } = await db.from('phone_web_code').select(COLUMNS).eq('challenge_hash', challengeHash(challenge)).maybeSingle<Row>()
  if (error) throw new Error(`phone_web_code read failed: ${error.message}`)
  return data && !data.consumed_at ? data : null
}

/** The row whose code was typed right, while it may still be acted on. */
async function provedRow(db: SupabaseClient, challenge: unknown, now: number): Promise<Row | null> {
  const row = await rowOf(db, challenge)
  return row?.verified_at && Date.parse(row.verified_at) > now - PROVED_MS ? row : null
}

/** Take the row for the one thing it is used for. False: another tap did. */
async function takeRow(db: SupabaseClient, row: Row, now: number): Promise<boolean> {
  const { data, error } = await db.from('phone_web_code').update({ consumed_at: new Date(now).toISOString() }).eq('id', row.id).is('consumed_at', null).select('id')
  if (error) throw new Error(`phone_web_code update failed: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

/** Check a typed code. Never throws. */
export async function checkWebCode(db: SupabaseClient, args: { challenge: unknown; code: unknown; origin: string }, deps: WebCodeDeps = {}): Promise<CheckWebCode> {
  const now = (deps.now ?? Date.now)()
  const key = codeKey()
  if (!key) return { next: 'failed' }
  try {
    const row = await rowOf(db, args.challenge)
    if (!row || Date.parse(row.expires_at) <= now) return { next: 'expired' }
    if (!row.verified_at) {
      if (row.attempts >= PHONE_CODE_MAX_ATTEMPTS) return { next: 'tries' }
      const code = typeof args.code === 'string' ? args.code.replace(/\D/g, '') : ''
      if (code.length !== 6) return { next: 'wrong', left: PHONE_CODE_MAX_ATTEMPTS - row.attempts }
      const left = PHONE_CODE_MAX_ATTEMPTS - row.attempts - 1
      const counted = await db.from('phone_web_code').update({ attempts: row.attempts + 1 }).eq('id', row.id).eq('attempts', row.attempts).is('verified_at', null).select('id')
      if (counted.error) throw new Error(counted.error.message)
      // Two guesses at once: only the one that was counted is looked at.
      if (!counted.data?.length || !hashesMatch(codeHash(code, args.challenge as string, row.phone_e164, key), row.code_hash)) return left > 0 ? { next: 'wrong', left } : { next: 'tries' }
      const { error } = await db.from('phone_web_code').update({ verified_at: new Date(now).toISOString() }).eq('id', row.id)
      if (error) throw new Error(error.message)
    }
    const linked = await findLinkedPhone(db, row.phone_e164)
    if (row.intent === 'signup') return linked ? { next: 'known' } : await makeNew(db, row, args.origin, now, deps)
    return linked ? await openTheirs(db, row, linked.userId, now, deps) : { next: 'none' }
  } catch (err) {
    console.error('[phone-web-code] not checked:', err instanceof Error ? err.message : err)
    return { next: 'failed' }
  }
}

/** "Yes, sign me in". Never throws. */
export async function signInKnown(db: SupabaseClient, args: { challenge: unknown }, deps: WebCodeDeps = {}): Promise<Proved> {
  const now = (deps.now ?? Date.now)()
  try {
    const row = await provedRow(db, args.challenge, now)
    const linked = row && (await findLinkedPhone(db, row.phone_e164))
    return row && linked ? await openTheirs(db, row, linked.userId, now, deps) : { next: 'failed' }
  } catch (err) {
    console.error('[phone-web-code] not signed in:', err instanceof Error ? err.message : err)
    return { next: 'failed' }
  }
}

/** "No, I just got this number": a new account, only from a sign-up that agreed to the texts. Never throws. */
export async function startOver(db: SupabaseClient, args: { challenge: unknown; origin: string }, deps: WebCodeDeps = {}): Promise<Proved> {
  const now = (deps.now ?? Date.now)()
  try {
    const row = await provedRow(db, args.challenge, now)
    return row?.intent === 'signup' ? await makeNew(db, row, args.origin, now, deps) : { next: 'failed' }
  } catch (err) {
    console.error('[phone-web-code] not started over:', err instanceof Error ? err.message : err)
    return { next: 'failed' }
  }
}

/** The second check's link, to the account's own email. Never throws. */
export async function emailKnown(db: SupabaseClient, args: { challenge: unknown; origin: string; next?: string }, deps: WebCodeDeps = {}): Promise<boolean> {
  try {
    const row = await provedRow(db, args.challenge, (deps.now ?? Date.now)())
    const linked = row && (await findLinkedPhone(db, row.phone_e164))
    return linked ? await (deps.link ?? sendSignInLink)(db, { userId: linked.userId, next: args.next ?? '/account', origin: args.origin }) : false
  } catch (err) {
    console.error('[phone-web-code] link not sent:', err instanceof Error ? err.message : err)
    return false
  }
}

async function openTheirs(db: SupabaseClient, row: Row, userId: string, now: number, deps: WebCodeDeps): Promise<Proved> {
  const address = await (deps.address ?? signInAddress)(db, userId)
  if (address) return { next: 'second', google: address.google }
  if (!deps.session || !(await takeRow(db, row, now))) return { next: 'failed' }
  return (await deps.session(userId)) ? { next: 'in', made: false } : { next: 'failed' }
}

async function makeNew(db: SupabaseClient, row: Row, origin: string, now: number, deps: WebCodeDeps): Promise<Proved> {
  // They may have said stop since the code was sent.
  if (await hasStopped(db, row.phone_e164, await findLinkedPhone(db, row.phone_e164))) return { next: 'stopped' }
  if (!row.consent_version || !(await takeRow(db, row, now))) return { next: 'failed' }
  const old = oldHolder(db)
  const made = await (deps.make ?? makeTextAccount)(
    db,
    { phone: row.phone_e164, source: 'home', consentVersion: row.consent_version, ownerName: null, businessName: null, said: null, nowMs: now },
    { create: old.create },
  )
  if (!made.ok) {
    await old.putBack()
    // Theirs to try again with the same code.
    await db.from('phone_web_code').update({ consumed_at: null }).eq('id', row.id)
    return { next: made.reason === 'full' || made.reason === 'recent' ? made.reason : 'failed' }
  }
  await (deps.welcome ?? welcomeTextAccount)(db, made.account, { origin })
  // The account is theirs either way: without a session they sign in with the number.
  return (await deps.session?.(made.account.userId)) ? { next: 'in', made: true } : { next: 'failed' }
}

/**
 * createPhoneAccount for a number another account still holds: the code has
 * just shown who has the phone now, so the old link goes first (nothing of that
 * account is opened or shown). When the new account isn't made, whatever the
 * step that failed, `putBack` gives the old one its number and its connections
 * back (createPhoneAccount switches a phone-only account's off).
 */
export function oldHolder(db: SupabaseClient, make: typeof createPhoneAccount = createPhoneAccount) {
  let held: Array<Record<string, unknown> & { user_id: string; phone_e164: string }> = []
  let connections: string[] = []
  const create: typeof createPhoneAccount = async (client, args) => {
    const { data: links, error: readError } = await db.from('user_phone').select('user_id').eq('phone_e164', args.phone)
    if (readError) return { ok: false, error: `old link not read: ${readError.message}` }
    const users = ((links ?? []) as Array<{ user_id: string }>).map((l) => l.user_id)
    if (users.length) {
      const { data: on, error: onError } = await db.from('connected_account').select('id').in('user_id', users).eq('is_enabled', true)
      if (onError) return { ok: false, error: `old connections not read: ${onError.message}` }
      connections = ((on ?? []) as Array<{ id: string }>).map((c) => c.id)
    }
    const { data, error } = await db.from('user_phone').delete().eq('phone_e164', args.phone).select('*')
    if (error) return { ok: false, error: `old link not removed: ${error.message}` }
    held = (data ?? []) as typeof held
    return make(client, args)
  }
  const putBack = async () => {
    if (!held.length) return
    try {
      const { error } = await db.from('user_phone').insert(held)
      if (error) throw new Error(error.message)
      for (const link of held) {
        const { data } = await db.auth.admin.getUserById(link.user_id)
        // The number it signed up with, when that was taken off its sign-in too.
        if (data.user && !data.user.email && !data.user.phone) await db.auth.admin.updateUserById(link.user_id, { phone: link.phone_e164, phone_confirm: true })
      }
      if (connections.length) await db.from('connected_account').update({ is_enabled: true }).in('id', connections)
    } catch (err) {
      console.error('[phone-web-code] ALERT the old account not put back whole:', err instanceof Error ? err.message : err)
    }
  }
  return { create, putBack }
}

/** For a page: signs the browser in to a phone-only account. */
export const phoneSessionIn = (service: SupabaseClient, browser: Pick<SupabaseClient, 'auth'>) => (userId: string) => startPhoneSession(service, browser, userId)
