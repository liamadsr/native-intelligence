/**
 * The chat by email: an answer to somebody who has left goes from the
 * person's own mailbox, and what they write back lands in the same chat.
 * Only on a person's press, or the owner's yes to a booking. Server only.
 */
import { makeRfcMessageId, sendEmail } from '@/lib/crm/email-client'
import { readEmailThread } from '@/lib/email/email-read-service'
import { plainTextToHtml } from '@/lib/email/plain-text-to-html'
import { cleanWords, cut, withoutCards } from './guard'
import { chatToLeads } from './leads'
import { peopleNames } from './names'
import { addMessage, messagesOf, siteById, updateThread, type Db } from './store'
import { tellHolder, tellWaiting } from './tell'
import { firstName, LIMITS, type Message, type Thread } from './types'

/** Failures that say the mail did not go out (src/lib/leads/send.ts has the same list). */
const NOT_SENT = /^(No email integration connected|Connected email account unavailable|Outlook (createReply|reply patch|draft create|attachment) error|(Gmail|Outlook|Outlook reply) send error: 4\d\d)/

export interface MailDeps {
  send?: typeof sendEmail
  read?: typeof readEmailThread
}

/** What the customer reads. Pure. */
export function visitorMail(input: { name: string | null; text: string; person: string; business: string; asked: string | null }): string {
  return [
    `Hi${input.name ? ` ${firstName(input.name)}` : ''},`,
    input.text.trim(),
    `${firstName(input.person)}, ${input.business}`,
    input.asked ? `You asked on our website: “${input.asked}” Answer this email and it reaches ${firstName(input.person)}.` : `Answer this email and it reaches ${firstName(input.person)}.`,
  ].join('\n\n')
}

export async function mailVisitor(db: Db, t: Thread, userId: string, text: string, opts: { subject?: string } = {}, deps: MailDeps = {}): Promise<{ ok: true } | { ok: false; why: 'no_address' | 'no_mailbox' | 'refused' | 'unclear' }> {
  if (!t.email) return { ok: false, why: 'no_address' }
  const site = await siteById(db, t.siteId)
  const names = await peopleNames(db, t.workspaceId, [userId])
  const business = site?.look.name || 'us'
  const asked = (await messagesOf(db, t, { limit: 60 })).filter((m) => m.author === 'visitor' && m.body && m.body !== `${t.name}, ${t.email}`).at(-1)?.body ?? null
  const body = visitorMail({ name: t.name, text, person: names.get(userId) ?? business, business, asked: asked ? asked.replace(/\s+/g, ' ').slice(0, 300) : null })
  try {
    const sent = await (deps.send ?? sendEmail)(userId, t.workspaceId, {
      to: [t.email],
      subject: opts.subject ? `${opts.subject}, ${business}` : `Your question to ${business}`,
      body_text: body,
      body_html: plainTextToHtml(body),
      rfc_message_id: makeRfcMessageId(null),
      ...(t.mailThreadId && t.mailUserId === userId ? { thread_id: t.mailThreadId } : {}),
    })
    if (sent.thread_id) await updateThread(db, t, { mail_user_id: userId, mail_thread_id: sent.thread_id })
    return { ok: true }
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err)
    console.error(`[site-chat] thread=${t.id} email not sent:`, why)
    return { ok: false, why: /^(No email integration|Connected email account)/.test(why) ? 'no_mailbox' : NOT_SENT.test(why) ? 'refused' : 'unclear' }
  }
}

/** Their own words, without the mail quoted under them. Pure. */
export function ownWords(body: string): string {
  const lines = body.replace(/\r\n?/g, '\n').split('\n')
  const at = lines.findIndex((l, i) => /^\s*>/.test(l) || /^\s*(?:On\b.{6,200}\bwrote:|-{2,}\s*Original Message|From:\s.+@)/i.test(l) || /^\s*_{10,}/.test(l) || (/^\s*On\b.{6,200}$/.test(l) && /\bwrote:\s*$/.test(lines[i + 1] ?? '')))
  return lines.slice(0, at < 0 ? undefined : at).join('\n').trim()
}
const addressOf = (from: string) => (/<([^>]+)>/.exec(from)?.[1] ?? from).trim().toLowerCase()

/**
 * New mail on a conversation the chat went on by email: it is added to the
 * chat, once, and its person is told. Only from the visitor's own address.
 */
export async function takeChatMail(db: Db, args: { userId: string; workspaceId: string; provider: 'google' | 'microsoft'; accountId: string | null; threadIds: readonly string[] }, deps: MailDeps = {}): Promise<number> {
  if (!args.threadIds.length) return 0
  const { data, error } = await db.from('site_chat_thread').select('id').eq('workspace_id', args.workspaceId).eq('mail_user_id', args.userId).in('mail_thread_id', [...args.threadIds])
  if (error) throw new Error(`site_chat_thread read failed: ${error.message}`)
  const { getThread } = await import('./store')
  let taken = 0
  for (const { id } of (data ?? []) as Array<{ id: string }>) {
    const t = await getThread(db, args.workspaceId, id)
    const site = t && (await siteById(db, t.siteId))
    if (!t?.mailThreadId || !t.email || !site) continue
    const mail = await (deps.read ?? readEmailThread)(args.userId, t.mailThreadId, args.workspaceId, { accountId: args.accountId, provider: args.provider })
    let last: Message | null = null
    for (const m of mail?.messages ?? []) {
      if (m.isDraft || !m.messageId || addressOf(m.from) !== t.email) continue
      const words = withoutCards(cleanWords(ownWords(m.bodyText), LIMITS.chars)).text
      if (!words) continue
      const kept = await addMessage(db, t, { author: 'visitor', body: words, via: 'email', clientId: `mail:${m.messageId}`.slice(0, 200) })
      if (kept) last = kept
    }
    if (!last) continue
    taken++
    const at = new Date().toISOString()
    const need = { question: cut(last.body.replace(/\s+/g, ' '), 200), note: null, options: [] }
    const waits = t.state !== 'person'
    await updateThread(db, t, { last_at: at, last_text: cut(last.body, 200), ...(waits ? { state: 'waiting', person_id: null, person_since: null, need, need_since: at, reminded_at: at, emailed_at: at, finished_at: null, finished_why: null } : {}) })
    const now = { ...t, ...(waits ? { state: 'waiting' as const, need, needSince: null, personId: null } : {}), lastText: last.body }
    await chatToLeads(db, site, now, String(last.id), at)
    if (waits) await tellWaiting(db, site, now)
    else await tellHolder(db, site, now)
  }
  return taken
}
