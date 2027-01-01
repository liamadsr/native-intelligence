/**
 * The scripted setup's row (text_signup, migration 764), its money, and the one
 * way a setup text is sent. Service client only.
 *
 * Every step change names the steps it may come from, so two texts at once, or
 * a job that runs twice, move it once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { appendHomeMessage } from '@/lib/chat/home-message-writer'
import { SMS_CHANNEL } from '@/lib/chat/channel-turn'
import { sendSms } from '@/lib/twilio/client'
import { linkedPhoneForUser, recordOutbound } from '../store'
import type { MailProvider } from './words'

export type SetupStep = 'hello' | 'connect' | 'looking' | 'reply' | 'working' | 'today' | 'customers' | 'ended'

/** The thread found and the reply shown. Cleared when setup ends. */
export interface SetupFind {
  /** The mailbox they said they use, before one is connected. */
  mail?: MailProvider
  accountId?: string
  provider?: MailProvider
  threadId?: string
  /** The message the reply answers: a newer one means the conversation moved on. */
  messageId?: string
  /** From that message's own headers, never from a model. */
  to?: string
  subject?: string
  who?: string | null
  reply?: string
  rewords?: number
  /** This very reply went out to them in a text: only then can a yes send it. */
  shown?: boolean
  /** The answer being worked on (its text's id): a job for any other one does nothing. */
  turn?: string
  /** The sent mail's own id, kept before it is sent, so its fate can be asked. */
  ref?: string
}

export interface TextSignup {
  id: string
  phone: string
  source: 'home' | 'text'
  userId: string
  workspaceId: string
  step: SetupStep
  stepAt: string
  ownerName: string | null
  askedAgain: boolean
  remindedAt: string | null
  find: SetupFind
}

interface Row {
  id: string
  phone_e164: string
  source: 'home' | 'text'
  user_id: string | null
  workspace_id: string | null
  step: SetupStep
  step_at: string
  owner_name: string | null
  asked_again: boolean
  reminded_at: string | null
  find: SetupFind | null
}
const COLUMNS = 'id, phone_e164, source, user_id, workspace_id, step, step_at, owner_name, asked_again, reminded_at, find'

/** The person's sign-up by text, or null. Throws on a failed read. */
export async function textSignupOf(db: SupabaseClient, userId: string): Promise<TextSignup | null> {
  const { data, error } = await db.from('text_signup').select(COLUMNS).eq('user_id', userId).maybeSingle<Row>()
  if (error) throw new Error(`text_signup read failed: ${error.message}`)
  if (!data?.user_id || !data.workspace_id) return null
  return {
    id: data.id,
    phone: data.phone_e164,
    source: data.source,
    userId: data.user_id,
    workspaceId: data.workspace_id,
    step: data.step,
    stepAt: data.step_at,
    ownerName: data.owner_name,
    askedAgain: data.asked_again,
    remindedAt: data.reminded_at,
    find: data.find ?? {},
  }
}

/** Move to `to` from one of `from`. False: it wasn't there any more, and nothing changed. Throws on a failed write. */
export async function moveSetup(
  db: SupabaseClient,
  id: string,
  from: readonly SetupStep[],
  to: SetupStep,
  patch: { ownerName?: string | null; askedAgain?: boolean; find?: SetupFind | null } = {},
  /** Only while the row is on this answer. */
  turn?: string,
): Promise<boolean> {
  let query = db
    .from('text_signup')
    .update({
      step: to,
      step_at: new Date().toISOString(),
      ...(patch.ownerName !== undefined ? { owner_name: patch.ownerName } : {}),
      ...(patch.askedAgain !== undefined ? { asked_again: patch.askedAgain } : {}),
      ...(to === 'ended' ? { find: null } : patch.find !== undefined ? { find: patch.find } : {}),
    })
    .eq('id', id)
    .in('step', [...from])
  if (turn !== undefined) query = query.eq('find->>turn', turn)
  const { data, error } = await query.select('id')
  if (error) throw new Error(`text_signup update failed: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

/** Note that the reply on show has reached them, when `text` held it. Throws on a failed write. */
export async function markShown(db: SupabaseClient, userId: string, text: string): Promise<void> {
  const now = await textSignupOf(db, userId)
  if (now?.step !== 'reply' || !now.find.reply || now.find.shown || !text.includes(plainLetters(now.find.reply))) return
  await moveSetup(db, now.id, ['reply'], 'reply', { find: { ...now.find, shown: true } })
}

/** Take the one reminder, once. */
export async function claimReminder(db: SupabaseClient, id: string): Promise<boolean> {
  const { data, error } = await db.from('text_signup').update({ reminded_at: new Date().toISOString() }).eq('id', id).eq('step', 'connect').is('reminded_at', null).select('id')
  if (error) throw new Error(`text_signup update failed: ${error.message}`)
  return Array.isArray(data) && data.length > 0
}

// ── Money ───────────────────────────────────────────────────────────────────

/** What one text segment costs us, carrier fees included, and a number check. */
export const SEGMENT_USD = 0.013
export const NUMBER_CHECK_USD = 0.008

/** How many segments a text goes out as: 153 characters each in plain letters, 67 when one character needs more. Pure. */
export function segmentsOf(text: string): number {
  const plain = /^[\n\r -~£¥§¿¡ÄÅÆÇÉÑÖØÜßàäåæèéìñòöøùü€]*$/.test(text)
  const [one, many] = plain ? [160, 153] : [70, 67]
  return text.length <= one ? 1 : Math.ceil(text.length / many)
}

/** Plain letters for the marks that would double a text's price. Pure. */
export function plainLetters(text: string): string {
  return text.replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/[\u2013\u2014]/g, '-').replace(/\u2026/g, '...').replace(/[\u00a0\u202f\u2009]/g, ' ')
}

/** Reserve money before it is spent. False (also when it can't be read): don't spend it. */
export async function spendTextSignup(db: SupabaseClient, userId: string | null, kind: 'ai' | 'text' | 'check', usd: number): Promise<boolean> {
  const { data, error } = await db.rpc('spend_text_signup', { p_user: userId, p_kind: kind, p_usd: usd })
  if (error) console.error('[text-setup] ALERT spend not reserved:', error.message)
  return !error && data === true
}

// ── Sending ─────────────────────────────────────────────────────────────────

/** Put a setup text in their home thread, so the web shows the same conversation. Never throws. */
export async function keepInThread(db: SupabaseClient, signup: Pick<TextSignup, 'userId' | 'workspaceId'>, text: string, key: string): Promise<void> {
  await appendHomeMessage(db, {
    userId: signup.userId,
    workspaceId: signup.workspaceId,
    parts: [{ type: 'text', text }],
    messageId: `text-setup-${key}`,
    metadata: { kind: 'text_setup', channel: SMS_CHANNEL },
  })
}

export interface SendSetupDeps {
  send?: typeof sendSms
}

/**
 * Text them from a job. Only to their verified number, never after a STOP, and
 * only while the money holds. `key` is the text's own, so the thread has it once.
 */
export async function sendSetupText(db: SupabaseClient, signup: Pick<TextSignup, 'userId' | 'workspaceId'>, text: string, key: string, deps: SendSetupDeps = {}): Promise<boolean> {
  const body = plainLetters(text)
  const phone = await linkedPhoneForUser(db, signup.userId)
  if (!phone || phone.optedOut || phone.line !== 'dial8') return false
  if (!(await spendTextSignup(db, signup.userId, 'text', segmentsOf(body) * SEGMENT_USD))) return false
  await keepInThread(db, signup, body, key)
  const sent = await (deps.send ?? sendSms)(phone.phone, body)
  if (!sent.ok) {
    console.warn('[text-setup] text not sent:', sent.reason, sent.code ?? '')
    return false
  }
  await recordOutbound(db, { phone: phone.phone, kind: 'setup', sid: sent.sid, userId: signup.userId })
  return true
}
