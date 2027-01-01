/**
 * Signing up by text (roadmap track A1; the master design file, page "Launch
 * video: by text"): a number nobody linked texts the Native Intelligence
 * number, and after inbound.ts has run STOP / START / HELP, the opt-out, the
 * rate limit and the guest checks, the text comes here. In this order:
 *
 *   1. only a US/Canada number can sign up (a +1 long code under 10DLC, and
 *      the allow-list against SMS pumping); anything else gets silence;
 *   2. the first text gets a question back: their name, and the business's;
 *   3. the answer is read for the name ({@link businessNameIn}: plain rules,
 *      no model, since nobody has an account yet) and gets a link. A text
 *      that holds no name is asked once more;
 *   4. the link's page (src/app/start/[token]) has the button that makes the
 *      account ({@link finishSignup}). The link was texted to the number, so
 *      only who holds it can tap: someone faking a number never sees it.
 *      Looking uses nothing up, so a message app's preview can't.
 *
 * What they text in the two minutes after their answer is kept with it ("I've
 * got two shops"), without another link; later than that they get a new link
 * for the same business, and the old one stops.
 *
 * Caps: SIGNUP_TEXTS_PER_WINDOW in SIGNUP_WINDOW_MS and SIGNUP_TEXTS_PER_DAY a
 * day for one number; across all numbers SIGNUP_TEXTS_PER_HOUR an hour (their
 * own cap, so sign-ups never starve HELP and START), the day's accounts and
 * money (text_signup_limits, migration 764; claimed at the tap), and only while the global
 * auto-reply cap holds. Past any of them: silence.
 *
 * Never says whether a number has an account: a number reaches this only when
 * no verified NI-line user_phone row has it (a business line, migration 464,
 * is another account's on a business's own number), every such number is
 * treated the same, and a number an older account once held is freed for the
 * new one only after the tap proved who holds it (./signup-account.ts).
 *
 * One row per pending sign-up (phone_signup_code, migrations 457 and 764):
 * only the link token's hash is stored. Pure over {@link SignupDeps} and
 * {@link FinishSignupDeps}.
 */
import { createHash, randomBytes } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { isNanpNumber } from '@/lib/twilio/phone'
import { SMS_TEXT_SIGNUP_CONSENT_VERSION, SIGNUP_QUESTION_AGAIN_TEXT, SIGNUP_QUESTION_TEXT, signupLinkText } from './consent'
import { countOutboundKindsSince, unlinkedNumberOptedOut } from './store'
import { nameAndBusinessIn } from './setup/read'
import { makeTextAccount, welcomeTextAccount } from './setup/account'
import { SEGMENT_USD, segmentsOf, spendTextSignup } from './setup/store'

/** How long the question waits for its answer, and how long a link works. */
export const SIGNUP_TTL_MS = 24 * 60 * 60_000
/** After an answer, more of their words are added to it for this long. */
export const SIGNUP_MORE_WORDS_MS = 2 * 60_000
/** Sign-up texts one number may be sent: 3 in 10 minutes, 5 a day. */
export const SIGNUP_TEXTS_PER_WINDOW = 3
export const SIGNUP_WINDOW_MS = 10 * 60_000
export const SIGNUP_TEXTS_PER_DAY = 5
/** Sign-up texts sent to anyone in an hour (against SMS pumping and mass sign-ups): two each, so 60 people. */
export const SIGNUP_TEXTS_PER_HOUR = 120
/** The longest business name kept, and the most of their own words. */
export const BUSINESS_NAME_MAX = 60
export const SIGNUP_SAID_MAX = 600

const DAY_MS = 24 * 60 * 60_000
const HOUR_MS = 60 * 60_000

export type SignupOutcome = 'signup_asked' | 'signup_link_sent' | 'signup_noted' | 'signup_limited' | 'signup_unsupported'

export interface SignupResult {
  outcome: SignupOutcome
  reply: string | null
}

/** A number's pending sign-up: asked (no name yet), or holding a link. */
export interface PendingSignup {
  id: string
  ownerName: string | null
  businessName: string | null
  said: string | null
  createdAt: string
  expiresAt: string
}

export interface SignupDeps {
  /** The NANP-only, globally capped reply (inbound.ts autoReply): the text to send, or null for silence. */
  autoReply(kind: 'signup_code', text: string): Promise<string | null>
  /** Sign-up texts sent to `phone` since `sinceMs`. */
  countTextsSince(phone: string, sinceMs: number): Promise<number>
  /** Sign-up texts sent to anyone since `sinceMs`. */
  countAllTextsSince(sinceMs: number): Promise<number>
  /** Whether the day still has a place for a new account. */
  placesLeft(): Promise<boolean>
  /** Reserve what the reply costs from the day's money, before it is sent. */
  reserve(text: string): Promise<boolean>
  pending(phone: string): Promise<PendingSignup | null>
  /** Store the number's pending sign-up in place of the one just read (`replaces`). False when a parallel text got there first. */
  store(row: { phone: string; tokenHash: string; ownerName: string | null; businessName: string | null; said: string | null; expiresAt: string; replaces: string | null }, nowMs: number): Promise<boolean>
  /** Add their words to a pending sign-up. */
  addWords(id: string, said: string): Promise<void>
  token?: () => string
  /** The app's origin, for the link. */
  origin: string
  now: number
}

// ── The name in their answer ────────────────────────────────────────────────

/** Words that end in a full stop inside a name. */
const ABBREVIATION = /\b(?:st|mr|mrs|ms|dr|jr|sr|bros|co|inc|no|ltd|mt|ft|ave)\.$/i
/** What people say before the name. A greeting goes only with a mark after it or one of these phrases, so "Sure Shot Plumbing" stays whole. */
const LEAD_IN =
  /^(?:(?:hi|hey|hello|yes|sure|ok|okay|so|thanks|thank you)(?:[,.!-]+\s*|\s+(?=(?:it|we|i|my|our|the|this|called|name)\b)|$))*(?:(?:it is|it['’]?s|we are|we['’]?re|i am|i['’]?m|this is)\s+(?:called\s+|named\s+)?|(?:my|our|the)\s+(?:business|company|shop|store|name)(?:['’]?s name)?\s+is\s+(?:called\s+)?|(?:it|we)\s+go(?:es)?\s+by\s+|called\s+|name\s*:\s*)?/i
/** A sentence about something, not a name. */
const NOT_A_NAME = /^(?:i|i['’]?ve|i['’]?d|i['’]?m|we|we['’]?ve|you|can|could|do|does|what|who|how|why|when|where|is|are|please|test|testing|stop|help|start|info|just|not sure|idk|none|nothing|looking|not)\b/i

/** The marks that end a sentence, kept on "Inc." and the like. */
const END_MARKS = /(?<!\b(?:inc|co|bros|ltd|jr|sr))[.,!;:\s]+$/i

/** Whole texts that name nothing, asked once or twice (a code from the old sign-up included). */
const NEVER_A_NAME = /^(?:(?:hi|hey|hello)(?: there)?|good (?:morning|afternoon|evening|day)|yes|yeah|yep|ok|okay|sure|thanks|thank you|\d{3}[ -]?\d{3})$/i
/** Someone who doesn't want this: they get no answer. */
const REFUSAL = /^(?:no|nope|nah|no,? thanks?(?: you)?|no,? thank you|not interested|(?:sorry,? )?wrong (?:number|person)|unsubscribe(?: me)?|remove me|leave me alone|go away)[.!\s]*$/i
/** A later text that says the name was wrong ("no, it's called Oak & Sons"). */
const CORRECTION = /^(?:(?:no|sorry|actually|wait|oops)[,.!\s]+)*(?:(?:it['’]?s|it is|we['’]?re|we are)\s+(?:actually|called|named)\s+(?:called\s+)?|(?:my|our|the|its)?\s*(?:business |company |shop |store )?name is\s+(?:actually\s+)?)(.+)$/i

/** Their text as sentences, a full stop inside a name kept. Pure. */
function sentences(text: string): string[] {
  const out: string[] = []
  for (const row of text.split(/\n+/)) {
    let current = ''
    for (const piece of row.split(/(?<=[.!?])\s+/)) {
      current = current ? `${current} ${piece}` : piece
      if (ABBREVIATION.test(current)) continue
      out.push(current)
      current = ''
    }
    if (current) out.push(current)
  }
  return out
}

/**
 * The business's name in a text ("Fernhill Flowers. I've got two shops." →
 * "Fernhill Flowers"), or null. `asked`: they were already asked twice, so
 * words that look like a sentence are taken too ("Just Right Cleaning"). Pure.
 */
export function businessNameIn(text: string, asked = false): string | null {
  for (const sentence of sentences(text)) {
    const said = sentence.replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim()
    if (!said || said.endsWith('?')) continue
    const name = said
      .replace(LEAD_IN, '')
      .replace(END_MARKS, '')
      .replace(/^["'“‘]+|["'”’]+$/g, '')
      .replace(END_MARKS, '')
      .trim()
    if (!/[\p{L}\p{N}]/u.test(name) || NEVER_A_NAME.test(name) || REFUSAL.test(name) || name.length > BUSINESS_NAME_MAX || name.split(' ').length > 8 || (!asked && NOT_A_NAME.test(name))) continue
    return name
  }
  return null
}

const words = (text: string) => text.replace(/\s+/g, ' ').trim().slice(0, SIGNUP_SAID_MAX)

// ── The link ────────────────────────────────────────────────────────────────

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{32}$/
// 32 characters: the edge's log rule blanks runs that long (deploy/edge/Caddyfile).
const newToken = () => randomBytes(24).toString('base64url')

/** The stored form of a link's token (192 random bits, so a plain hash). */
export function signupTokenHash(token: string): string {
  return createHash('sha256').update(`text-signup:${token}`).digest('hex')
}

/** Handle a text from a number nobody linked, on the Native Intelligence line. Throws only on a failed store call. */
export async function handleSignupText(input: { phone: string; text: string }, deps: SignupDeps, again = false): Promise<SignupResult> {
  const { phone } = input
  const { now } = deps
  if (!isNanpNumber(phone)) return { outcome: 'signup_unsupported', reply: null }

  const found = await deps.pending(phone)
  const pending = found && Date.parse(found.expiresAt) > now ? found : null
  const said = words(input.text)
  // More of the same answer, sent as a second text: kept, with no second link.
  const corrected = pending?.businessName ? businessNameIn(CORRECTION.exec(said)?.[1] ?? '', true) : null
  if (pending?.businessName && !corrected && now - Date.parse(pending.createdAt) < SIGNUP_MORE_WORDS_MS) {
    if (said) await deps.addWords(pending.id, words([pending.said, said].filter(Boolean).join(' ')))
    return { outcome: 'signup_noted', reply: null }
  }

  if (pending && REFUSAL.test(said)) return { outcome: 'signup_noted', reply: null }

  const [recent, today] = await Promise.all([deps.countTextsSince(phone, now - SIGNUP_WINDOW_MS), deps.countTextsSince(phone, now - DAY_MS)])
  if (recent >= SIGNUP_TEXTS_PER_WINDOW || today >= SIGNUP_TEXTS_PER_DAY) return { outcome: 'signup_limited', reply: null }
  const [hour, places] = await Promise.all([deps.countAllTextsSince(now - HOUR_MS), deps.placesLeft()])
  if (hour >= SIGNUP_TEXTS_PER_HOUR || !places) {
    console.warn('[sms-signup] ALERT sign-up cap reached: nothing sent')
    return { outcome: 'signup_limited', reply: null }
  }

  // Both in one answer ("Alex, Fernhill Flowers"); one name alone is the business's, which the page needs.
  const both = pending && !pending.businessName ? nameAndBusinessIn(input.text) : null
  const owner = pending?.ownerName ?? (both?.business ? both.name : null)
  const named = both?.name && both.business && both.business.length <= BUSINESS_NAME_MAX ? both.business : null
  const name = pending ? (corrected ?? pending.businessName ?? named ?? businessNameIn(input.text, pending.said !== null)) : null
  const token = (deps.token ?? newToken)()
  const text = name ? signupLinkText(`${deps.origin.replace(/\/$/, '')}/start/${token}`) : pending ? SIGNUP_QUESTION_AGAIN_TEXT : SIGNUP_QUESTION_TEXT
  if (!(await deps.reserve(text))) return { outcome: 'signup_limited', reply: null }
  const reply = await deps.autoReply('signup_code', text)
  if (!reply) return { outcome: 'signup_limited', reply: null }
  const kept = !pending ? null : words([pending.said, said].filter(Boolean).join(' ')) || null
  // The question's row holds a token nobody was sent. Two texts at once: the first one's link stands, and this one is read again after it.
  if (!(await deps.store({ phone, tokenHash: signupTokenHash(token), ownerName: owner, businessName: name, said: kept, expiresAt: new Date(now + SIGNUP_TTL_MS).toISOString(), replaces: found?.id ?? null }, now))) {
    if (!again) return handleSignupText(input, deps, true)
    return { outcome: 'signup_limited', reply: null }
  }
  return { outcome: name ? 'signup_link_sent' : 'signup_asked', reply }
}

/** The real store behind {@link handleSignupText}, on the service client. */
export function supabaseSignupDeps(supabase: SupabaseClient, args: { autoReply: SignupDeps['autoReply']; origin: string; now: number }): SignupDeps {
  return {
    autoReply: args.autoReply,
    origin: args.origin,
    now: args.now,
    countTextsSince: async (phone, sinceMs) => {
      const { count, error } = await supabase
        .from('phone_signup_code')
        .select('id', { count: 'exact', head: true })
        .eq('phone_e164', phone)
        .gte('created_at', new Date(sinceMs).toISOString())
      if (error) throw new Error(`phone_signup_code count failed: ${error.message}`)
      return count ?? 0
    },
    countAllTextsSince: (sinceMs) => countOutboundKindsSince(supabase, ['signup_code'], sinceMs),
    placesLeft: () => placesLeft(supabase, args.now),
    reserve: (text) => spendTextSignup(supabase, null, 'text', segmentsOf(text) * SEGMENT_USD),
    pending: async (phone) => {
      const { data, error } = await supabase
        .from('phone_signup_code')
        .select('id, owner_name, business_name, said, created_at, expires_at')
        .eq('phone_e164', phone)
        .is('consumed_at', null)
        .order('created_at', { ascending: false })
        .limit(1)
        .maybeSingle<{ id: string; owner_name: string | null; business_name: string | null; said: string | null; created_at: string; expires_at: string }>()
      if (error) throw new Error(`phone_signup_code read failed: ${error.message}`)
      return data ? { id: data.id, ownerName: data.owner_name, businessName: data.business_name, said: data.said, createdAt: data.created_at, expiresAt: data.expires_at } : null
    },
    store: async (row, nowMs) => {
      // Only the newest works. Only the row that was read is void, never one a parallel text stored since.
      if (row.replaces) {
        const { data, error: voidError } = await supabase.from('phone_signup_code').update({ consumed_at: new Date(nowMs).toISOString() }).eq('id', row.replaces).is('consumed_at', null).select('id')
        if (voidError) throw new Error(`phone_signup_code void failed: ${voidError.message}`)
        if (!data?.length) return false
      }
      const { error } = await supabase
        .from('phone_signup_code')
        .insert({ phone_e164: row.phone, code_hash: row.tokenHash, owner_name: row.ownerName, business_name: row.businessName, said: row.said, expires_at: row.expiresAt })
      // One pending per number (457's partial unique index): a parallel text stored one first.
      if (error?.code === '23505') return false
      if (error) throw new Error(`phone_signup_code insert failed: ${error.message}`)
      return true
    },
    addWords: async (id, said) => {
      const { error } = await supabase.from('phone_signup_code').update({ said }).eq('id', id).is('consumed_at', null)
      if (error) throw new Error(`phone_signup_code update failed: ${error.message}`)
    },
  }
}

/**
 * Whether today (UTC, as the database counts) still has a place and money for
 * one more account. Only a look: claim_text_signup decides. Throws on a failed read.
 */
export async function placesLeft(supabase: SupabaseClient, nowMs: number): Promise<boolean> {
  const [limits, day] = await Promise.all([
    supabase.from('text_signup_limits').select('accounts_per_day, day_cap_usd').maybeSingle<{ accounts_per_day: number; day_cap_usd: number | string }>(),
    supabase.from('text_signup_day').select('accounts, spent_usd').eq('day', new Date(nowMs).toISOString().slice(0, 10)).maybeSingle<{ accounts: number; spent_usd: number | string }>(),
  ])
  if (limits.error || day.error) throw new Error(`text_signup limits read failed: ${(limits.error ?? day.error)!.message}`)
  return !!limits.data && (day.data?.accounts ?? 0) < limits.data.accounts_per_day && Number(day.data?.spent_usd ?? 0) < Number(limits.data.day_cap_usd)
}

// ── The page and its button ─────────────────────────────────────────────────

/** What a link's page shows. */
export type SignupLinkView = { state: 'ready' | 'working' | 'done'; businessName: string } | { state: 'gone' }

/** A tap still being worked on; past this it is taken as failed. */
const WORKING_MS = 2 * 60_000

interface LinkRow {
  id: string
  phone_e164: string
  owner_name: string | null
  business_name: string | null
  said: string | null
  expires_at: string
  consumed_at: string | null
  claimed_at: string | null
  signed_up_at: string | null
}

const LINK_COLUMNS = 'id, phone_e164, owner_name, business_name, said, expires_at, consumed_at, claimed_at, signed_up_at'

/** What the page shows, using nothing up. Throws on a failed read. */
export async function viewSignupLink(supabase: SupabaseClient, token: string, nowMs: number = Date.now()): Promise<SignupLinkView> {
  if (!TOKEN_SHAPE.test(token)) return { state: 'gone' }
  const { data, error } = await supabase.from('phone_signup_code').select(LINK_COLUMNS).eq('code_hash', signupTokenHash(token)).maybeSingle<LinkRow>()
  if (error) throw new Error(`phone_signup_code read failed: ${error.message}`)
  if (!data?.business_name || Date.parse(data.expires_at) <= nowMs) return { state: 'gone' }
  if (data.signed_up_at) return { state: 'done', businessName: data.business_name }
  if (data.claimed_at && nowMs - Date.parse(data.claimed_at) < WORKING_MS) return { state: 'working', businessName: data.business_name }
  return data.consumed_at ? { state: 'gone' } : { state: 'ready', businessName: data.business_name }
}

export type FinishSignupResult = 'signed_up' | 'not_usable' | 'failed'

/** Seams for the tests. */
export interface FinishSignupDeps {
  now?: () => number
  makeAccount?: typeof makeTextAccount
  welcome?: typeof welcomeTextAccount
}

/**
 * The tap: uses the link once and makes the account. Not usable when it is
 * used, replaced or expired, or when the number since got an account or said
 * STOP (then making one would take it from that account, or text someone who
 * asked us not to). A failure gives the link back. Never throws.
 */
export async function finishSignup(supabase: SupabaseClient, token: string, args: { origin: string }, deps: FinishSignupDeps = {}): Promise<FinishSignupResult> {
  if (!TOKEN_SHAPE.test(token)) return 'not_usable'
  const nowMs = (deps.now ?? Date.now)()
  const at = new Date(nowMs).toISOString()
  let id: string | null = null
  try {
    const { data, error } = await supabase
      .from('phone_signup_code')
      .update({ consumed_at: at, claimed_at: at })
      .eq('code_hash', signupTokenHash(token))
      .is('consumed_at', null)
      .gt('expires_at', at)
      .select(LINK_COLUMNS)
    if (error) throw new Error(`phone_signup_code claim failed: ${error.message}`)
    const row = (data as LinkRow[] | null)?.[0]
    if (!row?.business_name) return 'not_usable'
    id = row.id

    const { data: holder, error: holderError } = await supabase
      .from('user_phone')
      .select('id')
      .eq('phone_e164', row.phone_e164)
      .eq('line', 'dial8')
      .not('verified_at', 'is', null)
      .limit(1)
    if (holderError) throw new Error(`user_phone read failed: ${holderError.message}`)
    if (holder?.length || (await unlinkedNumberOptedOut(supabase, row.phone_e164))) {
      await supabase.from('phone_signup_code').update({ claimed_at: null, said: null }).eq('id', id)
      return 'not_usable'
    }

    const created = await (deps.makeAccount ?? makeTextAccount)(supabase, {
      phone: row.phone_e164,
      source: 'text',
      consentVersion: SMS_TEXT_SIGNUP_CONSENT_VERSION,
      ownerName: row.owner_name,
      businessName: row.business_name,
      said: row.said,
      nowMs,
    })
    if (!created.ok) throw new Error(`no account: ${created.reason}`)
    // The account is made: nothing after this gives the link back.
    const madeId = id
    id = null
    // Their words now live with the account.
    const { error: doneError } = await supabase.from('phone_signup_code').update({ signed_up_at: at, said: null }).eq('id', madeId)
    if (doneError) console.warn('[sms-signup] sign-up not marked done:', doneError.message)
    await (deps.welcome ?? welcomeTextAccount)(supabase, created.account, { origin: args.origin })
    console.info(`[sms-signup] signed up user=${created.account.userId}`)
    return 'signed_up'
  } catch (err) {
    console.error('[sms-signup] ALERT account not created:', err instanceof Error ? err.message : err)
    // The link works again, unless a newer one took its place (457's unique index refuses it then).
    if (id) await supabase.from('phone_signup_code').update({ consumed_at: null, claimed_at: null }).eq('id', id).then(() => {}, () => {})
    return 'failed'
  }
}
