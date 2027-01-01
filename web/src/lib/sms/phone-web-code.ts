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
import { PHONE_CODE_MAX_ATTEMPTS, PHONE_CODE_TTL_MS, codeKey, generatePhoneCode, hashPhoneCode, hashesMatch } from './phone-verification'
import { makeTextAccount, welcomeTextAccount } from './setup/account'
import { NUMBER_CHECK_USD, SEGMENT_USD, spendTextSignup } from './setup/store'
import { createPhoneAccount } from './signup-account'
import { placesLeft } from './signup'
import { findLinkedPhone, recordOutbound, unlinkedNumberOptedOut } from './store'

const MINUTE = 60_000
const DAY_MS = 24 * 60 * MINUTE
/** Codes to one number, and from one address, whoever asks. */
export const CODES_PER_PHONE_WINDOW = 3
export const CODES_PER_PHONE_DAY = 10
export const CODES_PER_IP_HOUR = 10
export const CODES_PER_IP_DAY = 30
/** Sign-in codes a day across all numbers: a ceiling on what texts a stranger can make us send. */
export const SIGN_IN_CODES_PER_DAY = 500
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
  | { next: 'full' | 'recent' | 'failed' }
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

async function countCodes(db: SupabaseClient, match: Partial<Record<'phone_e164' | 'ip_hash' | 'intent', string>>, sinceMs: number): Promise<number> {
  let query = db.from('phone_web_code').select('id', { count: 'exact', head: true })
  for (const [column, value] of Object.entries(match)) query = query.eq(column, value)
  const { count, error } = await query.gte('created_at', new Date(sinceMs).toISOString())
  if (error) throw new Error(`phone_web_code count failed: ${error.message}`)
  return count ?? 0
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
    const [window, day, ipHour, ipDay, all] = await Promise.all([
      countCodes(db, { phone_e164: phone }, now - PHONE_CODE_TTL_MS),
      countCodes(db, { phone_e164: phone }, now - DAY_MS),
      ipHash ? countCodes(db, { ip_hash: ipHash }, now - 60 * MINUTE) : 0,
      ipHash ? countCodes(db, { ip_hash: ipHash }, now - DAY_MS) : 0,
      signup ? 0 : countCodes(db, { intent: 'signin' }, now - DAY_MS),
    ])
    if (window >= CODES_PER_PHONE_WINDOW || day >= CODES_PER_PHONE_DAY || ipHour >= CODES_PER_IP_HOUR || ipDay >= CODES_PER_IP_DAY || all >= SIGN_IN_CODES_PER_DAY) {
      if (all >= SIGN_IN_CODES_PER_DAY) console.error('[phone-web-code] ALERT the day’s sign-in codes are used up')
      return { ok: false, reason: 'limited' }
    }
    const linked = await findLinkedPhone(db, phone)
    if (linked?.optedOut || (!linked && (await unlinkedNumberOptedOut(db, phone)))) return { ok: false, reason: 'stopped' }
    if (signup) {
      const { data: limits } = await db.from('text_signup_limits').select('home_open').maybeSingle<{ home_open: boolean }>()
      if (limits?.home_open !== true) return { ok: false, reason: 'off' }
      if (!linked && !(await placesLeft(db, now))) return { ok: false, reason: 'full' }
      // The first code of the day asks what kind of number it is.
      if (day === 0) {
        if (!(await spendTextSignup(db, null, 'check', NUMBER_CHECK_USD))) return { ok: false, reason: 'full' }
        if (await (deps.cannotText ?? cannotGetTexts)(phone)) return { ok: false, reason: 'cannot_text' }
      }
      if (!(await spendTextSignup(db, null, 'text', SEGMENT_USD))) return { ok: false, reason: 'full' }
    }

    const challenge = randomBytes(24).toString('base64url')
    const code = (deps.code ?? generatePhoneCode)()
    const { error } = await db.from('phone_web_code').insert({
      phone_e164: phone,
      intent: args.intent,
      challenge_hash: challengeHash(challenge),
      code_hash: codeHash(code, challenge, phone, key),
      consent_version: signup ? SMS_CONSENT_VERSION : null,
      ip_hash: ipHash,
      expires_at: new Date(now + PHONE_CODE_TTL_MS).toISOString(),
    })
    if (error) throw new Error(`phone_web_code insert failed: ${error.message}`)
    const sent = await (deps.send ?? sendSms)(phone, verificationText(code))
    if (!sent.ok) return { ok: false, reason: sent.reason === 'unsubscribed' ? 'stopped' : sent.reason === 'refused' ? 'cannot_text' : 'failed' }
    await recordOutbound(db, { phone, kind: 'verification', sid: sent.sid })
    return { ok: true, challenge }
  } catch (err) {
    console.error('[phone-web-code] no code:', err instanceof Error ? err.message : err)
    return { ok: false, reason: 'failed' }
  }
}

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
  if (!row.consent_version || !(await takeRow(db, row, now))) return { next: 'failed' }
  const made = await (deps.make ?? makeTextAccount)(
    db,
    { phone: row.phone_e164, source: 'home', consentVersion: row.consent_version, ownerName: null, businessName: null, said: null, nowMs: now },
    { create: createOverOld },
  )
  if (!made.ok) {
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
 * account is opened or shown), and comes back if the new account isn't made.
 */
export const createOverOld: typeof createPhoneAccount = async (db, args) => {
  const { data: held, error } = await db.from('user_phone').delete().eq('phone_e164', args.phone).select('*')
  if (error) return { ok: false, error: `old link not removed: ${error.message}` }
  const created = await createPhoneAccount(db, args)
  if (!created.ok && held?.length) {
    const { error: backError } = await db.from('user_phone').insert(held)
    if (backError) console.error('[phone-web-code] ALERT old link not put back:', backError.message)
  }
  return created
}

/** For a page: signs the browser in to a phone-only account. */
export const phoneSessionIn = (service: SupabaseClient, browser: Pick<SupabaseClient, 'auth'>) => (userId: string) => startPhoneSession(service, browser, userId)
