/**
 * The slow parts of the scripted setup, run by src/lib/inngest/text-setup-functions.ts:
 * the first look, sending the reply they said yes to, leaving it as a draft,
 * rewording it, and the one reminder. Each does nothing unless the row is on
 * the step it is for, so a job that runs twice does its work once.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { findSentMessageByRfcId, makeRfcMessageId, sendEmail } from '@/lib/crm/email-client'
import { createEmailDraft } from '@/lib/integrations/email'
import { NOT_SENT as REFUSED_BY_MAIL } from '@/lib/leads/send'
import { mintConnectLink } from '@/lib/links/oauth-link'
import { readEmailThread } from '@/lib/email/email-read-service'
import { plainTextToHtml } from '@/lib/email/plain-text-to-html'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'
import { firstLook, rewordReply } from './first-look'
import { firstName } from './read'
import { claimReminder, markShown, moveSetup, plainLetters, sendSetupText, textSignupOf, type SetupFind, type TextSignup } from './store'
import * as words from './words'

export interface SetupJobDeps {
  look?: typeof firstLook
  reword?: typeof rewordReply
  text?: typeof sendSetupText
  send?: typeof sendEmail
  findSent?: typeof findSentMessageByRfcId
  readThread?: typeof readEmailThread
  draft?: typeof createEmailDraft
  mint?: typeof mintConnectLink
  free?: (userId: string) => Promise<boolean>
}

const tell = (deps: SetupJobDeps) => deps.text ?? sendSetupText

async function mailAccount(db: SupabaseClient, userId: string): Promise<{ id: string; email: string | null } | null> {
  const { data, error } = await db
    .from('connected_account')
    .select('id, account_email')
    .eq('user_id', userId)
    .eq('capability', 'email')
    .eq('is_enabled', true)
    .order('created_at', { ascending: false })
    .limit(1)
  if (error) throw new Error(`connected_account read failed: ${error.message}`)
  const row = (data as Array<{ id: string; account_email: string | null }> | null)?.[0]
  return row ? { id: row.id, email: row.account_email } : null
}

export async function runLook(db: SupabaseClient, userId: string, deps: SetupJobDeps = {}): Promise<string> {
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'looking') return 'not_looking'
  const account = await mailAccount(db, userId)
  const look = account ? await (deps.look ?? firstLook)(db, signup, account.id) : ({ kind: 'unreadable' } as const)
  if (look.kind === 'found') {
    if (!(await moveSetup(db, signup.id, ['looking'], 'reply', { find: look.find }))) return 'moved'
    const text = words.findText(look.words, look.find.reply!, look.find.to!)
    if (await tell(deps)(db, signup, text, `find-${signup.id}`)) await markShown(db, userId, plainLetters(text))
    return 'found'
  }
  if (!(await moveSetup(db, signup.id, ['looking'], 'today'))) return 'moved'
  await tell(deps)(db, signup, look.kind === 'nothing' ? words.NOTHING_WAITING_TEXT : words.CANT_READ_TEXT, `find-${signup.id}`)
  return look.kind
}

/** The reply is settled: on to their customers, with what became of it. */
async function settle(db: SupabaseClient, signup: TextSignup, said: string, deps: SetupJobDeps): Promise<void> {
  if (await moveSetup(db, signup.id, ['working'], 'customers', {}, signup.find.turn)) await tell(deps)(db, signup, `${said}\n\n${words.ASK_CUSTOMERS}`, `settled-${signup.id}`)
}

/** Back on show, to answer again. */
async function showAgain(db: SupabaseClient, signup: TextSignup, find: SetupFind, said: string, key: string, deps: SetupJobDeps): Promise<void> {
  // A new wording counts as shown once its text went out; an old one stays shown.
  const shown = find.shown && find.reply === signup.find.reply
  if (!(await moveSetup(db, signup.id, ['working'], 'reply', { find: { ...find, turn: undefined, shown } }, signup.find.turn))) return
  if (await tell(deps)(db, signup, said, key)) await markShown(db, signup.userId, plainLetters(said))
}

/** Send the reply on show. Only ever after their SEND (conversation.ts moved the step). */
export async function runSend(db: SupabaseClient, userId: string, turn: string, deps: SetupJobDeps = {}): Promise<string> {
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'working' || signup.find.turn !== turn) return 'not_working'
  const { find } = signup
  if (!find.reply || !find.threadId || !find.to || !find.accountId) {
    await settle(db, signup, words.NOT_SENT, deps)
    return 'nothing_to_send'
  }
  const wentOut = (ref: string) => (deps.findSent ?? findSentMessageByRfcId)(userId, find.accountId!, ref).then(Boolean, () => false)
  // A try before this one got as far as sending, and nobody saw how it ended: ask the mailbox, never send again.
  if (find.ref) {
    const sent = await wentOut(find.ref)
    await settle(db, signup, sent ? words.sentText(find.who ?? null) : words.SEND_UNKNOWN_TEXT, deps)
    return sent ? 'sent' : 'unknown'
  }

  let latest
  try {
    const thread = await (deps.readThread ?? readEmailThread)(userId, find.threadId, signup.workspaceId, { accountId: find.accountId, provider: find.provider ?? null })
    if (!thread) throw new Error('thread not read')
    latest = thread.messages.filter((m) => !m.isDraft).at(-1)
  } catch (err) {
    console.warn('[text-setup] not sent, thread not read:', err instanceof Error ? err.message : err)
    await showAgain(db, signup, find, words.SEND_FAILED_TEXT, `unsent-${signup.id}-${Date.now()}`, deps)
    return 'failed'
  }
  if (latest?.messageId !== find.messageId) {
    await settle(db, signup, words.THREAD_MOVED_TEXT, deps)
    return 'thread_moved'
  }

  const account = await mailAccount(db, userId)
  const ref = makeRfcMessageId(account?.id === find.accountId ? account.email : null)
  if (!(await moveSetup(db, signup.id, ['working'], 'working', { find: { ...find, ref } }, turn))) return 'moved'
  const subject = find.subject ?? ''
  try {
    await (deps.send ?? sendEmail)(userId, signup.workspaceId, {
      thread_id: find.threadId,
      ...(find.messageId ? { in_reply_to_message_id: find.messageId } : {}),
      to: [find.to],
      subject: /^re:/i.test(subject) ? subject : `Re: ${subject}`,
      body_text: find.reply,
      body_html: plainTextToHtml(find.reply),
      rfc_message_id: ref,
      account_id: find.accountId,
    })
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    console.error('[text-setup] reply not sent:', why)
    if (REFUSED_BY_MAIL.test(why)) {
      await showAgain(db, signup, find, words.SEND_FAILED_TEXT, `unsent-${signup.id}-${ref}`, deps)
      return 'failed'
    }
    if (!(await wentOut(ref))) {
      await settle(db, signup, words.SEND_UNKNOWN_TEXT, deps)
      return 'unknown'
    }
  }
  await settle(db, signup, words.sentText(find.who ?? null), deps)
  return 'sent'
}

/** They said no: the reply goes to their own Drafts, and nowhere else. */
export async function runLeave(db: SupabaseClient, userId: string, turn: string, deps: SetupJobDeps = {}): Promise<string> {
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'working' || signup.find.turn !== turn) return 'not_working'
  const { find } = signup
  let drafted = false
  try {
    const account = await mailAccount(db, userId)
    if (find.reply && find.to && find.threadId && account?.email) {
      await (deps.draft ?? createEmailDraft)(userId, { to: [find.to], subject: `Re: ${find.subject ?? ''}`.replace(/^Re: re:/i, 'Re:'), body: find.reply, thread_id: find.threadId, in_reply_to: find.messageId }, signup.workspaceId, account.email)
      drafted = true
    }
  } catch (err) {
    console.warn('[text-setup] draft not kept:', err instanceof Error ? err.message : err)
  }
  await settle(db, signup, drafted ? words.NOT_SENT_DRAFTED : words.NOT_SENT, deps)
  return drafted ? 'drafted' : 'left'
}

export async function runReword(db: SupabaseClient, userId: string, turn: string, change: string, deps: SetupJobDeps = {}): Promise<string> {
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'working' || signup.find.turn !== turn) return 'not_working'
  const reply = await (deps.reword ?? rewordReply)(db, signup, change)
  const rewords = (signup.find.rewords ?? 0) + 1
  await showAgain(db, signup, { ...signup.find, rewords, ...(reply ? { reply } : {}) }, reply ? words.rewordedText(reply, signup.find.to ?? '') : words.cantRewordText(signup.find.reply ?? '', signup.find.to ?? ''), `reword-${signup.id}-${rewords}`, deps)
  return reply ? 'reworded' : 'kept'
}

/** The next day, once, when their mail still isn't connected. */
export async function runReminder(db: SupabaseClient, userId: string, origin: string, deps: SetupJobDeps = {}): Promise<string> {
  const signup = await textSignupOf(db, userId)
  if (signup?.step !== 'connect' || signup.remindedAt || !(await (deps.free ?? onFreeAccount)(userId))) return 'not_needed'
  if (!(await claimReminder(db, signup.id))) return 'not_needed'
  const provider = signup.find.mail ?? 'google'
  const link = await (deps.mint ?? mintConnectLink)(db, { userId, workspaceId: signup.workspaceId, provider, origin })
  if (!link.ok) return 'no_link'
  return (await tell(deps)(db, signup, words.reminderText(firstName(signup.ownerName), DEFAULT_ASSISTANT_NAME, provider, link.url), `remind-${signup.id}`)) ? 'reminded' : 'not_sent'
}
