/**
 * Telling the business that somebody on its website waits for a person:
 *
 *   • at once: a notice in the app (the desktop shows its own) and a push to
 *     the phone, for everyone on the chat's list. Outside their hours only
 *     the notice, so nobody's phone buzzes at night;
 *   • after three minutes: one reminder, and the visitor hears the answer
 *     will come by email;
 *   • two minutes later: one email to the owner. Then nothing more.
 *
 * The first to answer has it: everyone else's notices are read for them.
 * Logs ids and counts only. Server only; service role.
 */
import { appUrl } from '@/lib/app-url'
import { sendEmail } from '@/lib/email'
import { emailHtml, emailText, type OwnerEmail } from '@/lib/email/owner-email'
import { inngest } from '@/lib/inngest/client'
import { siteChatPush } from '@/lib/push/compose'
import { livePushDeps, pushToPerson } from '@/lib/push/send'
import { isOpen } from './hours'
import { castOf } from './names'
import { addMessage, getThread, siteById, updateThread, withOwnerHere, type Db } from './store'
import { firstName, LIMITS, type SiteChat, type Thread } from './types'
import { stillWaitingWords } from './words'

export const WAITING_EVENT = 'site-chat/waiting'
export const groupKeyOf = (threadId: string): string => `site_chat:${threadId}`
export const chatUrl = (threadId: string): string => `${appUrl()}/account?page=team-chat&website_chat=${threadId}`

export interface TellDeps {
  push?: (userId: string, n: ReturnType<typeof siteChatPush>) => Promise<unknown>
  send?: typeof sendEmail
  queue?: (data: { threadId: string; workspaceId: string; since: string }) => Promise<unknown>
  emailOf?: (userId: string) => Promise<string | null>
  cast?: typeof castOf
  now?: () => number
}
const pushLive = (db: Db) => (userId: string, n: ReturnType<typeof siteChatPush>) => pushToPerson(livePushDeps(db), { userId, notifications: [n] })

async function members(db: Db, site: SiteChat): Promise<Array<{ id: string; userId: string }>> {
  const who = site.tell.length ? site.tell : [site.createdBy]
  const { data, error } = await db.from('member').select('id, user_id').eq('workspace_id', site.workspaceId).in('user_id', who)
  if (error) throw new Error(`member read failed: ${error.message}`)
  return ((data ?? []) as Array<{ id: string; user_id: string }>).map((m) => ({ id: m.id, userId: m.user_id }))
}

async function notice(db: Db, site: SiteChat, t: Thread, kind: 'site_chat_waiting' | 'site_chat_reminder', only: string | null, deps: TellDeps): Promise<void> {
  const people = (await members(db, site)).filter((m) => !only || m.userId === only)
  if (!people.length) return
  const who = t.name ?? 'Somebody'
  const words = t.need?.question ?? t.lastText ?? 'They wrote on your website'
  const title = kind === 'site_chat_reminder' ? `${t.name ? firstName(t.name) : 'Somebody'} is still waiting` : only ? `${who} wrote again on your website` : `${who} is waiting on your website`
  const { error } = await db.from('notification').insert(
    people.map((m) => ({
      workspace_id: site.workspaceId,
      recipient_id: m.id,
      type: kind,
      title,
      body: words,
      target_type: 'site_chat_thread',
      target_id: t.id,
      group_key: groupKeyOf(t.id),
      metadata: { thread_id: t.id, visitor: t.name },
    })),
  )
  if (error) throw new Error(`notification insert failed: ${error.message}`)
  if (!isOpen(site.hours, site.timeZone, (deps.now ?? Date.now)())) return
  const push = siteChatPush({ workspaceId: site.workspaceId, threadId: t.id, title: `${t.name ?? 'Visitor'}, on your website`, text: words, options: t.need?.options.map((o) => o.label) ?? [] })
  await Promise.all(people.map((m) => (deps.push ?? pushLive(db))(m.userId, push).catch(() => null)))
}

/** At once. Never throws: the visitor's message is kept whatever happens here. */
export async function tellWaiting(db: Db, site: SiteChat, t: Thread, deps: TellDeps = {}): Promise<void> {
  try {
    await notice(db, site, t, 'site_chat_waiting', null, deps)
  } catch (err) {
    console.error(`[site-chat] thread=${t.id} nobody was told:`, err instanceof Error ? err.message : err)
  }
  // The five-minute pass does the same when this can't be queued.
  const queue = deps.queue ?? ((data) => inngest.send({ id: `site-chat-waiting:${t.id}:${data.since}`, name: WAITING_EVENT, data }))
  if (t.needSince) await queue({ threadId: t.id, workspaceId: t.workspaceId, since: t.needSince }).catch(() => console.error(`[site-chat] thread=${t.id} its reminder was not queued`))
}

/** The person who has it isn't looking, and the visitor wrote again. */
export async function tellHolder(db: Db, site: SiteChat, t: Thread, deps: TellDeps = {}): Promise<void> {
  if (!t.personId) return
  // They have it on their screen now (people.ts chatView).
  if (t.personSeenAt && (deps.now ?? Date.now)() - Date.parse(t.personSeenAt) < 6_000) return
  try {
    const { data } = await db.from('notification').select('id').eq('group_key', groupKeyOf(t.id)).eq('is_read', false).limit(1)
    if (((data ?? []) as unknown[]).length) return
    await notice(db, site, t, 'site_chat_waiting', t.personId, deps)
  } catch (err) {
    console.error(`[site-chat] thread=${t.id} its person was not told:`, err instanceof Error ? err.message : err)
  }
}

/** Somebody answers it, or it is over: nobody is asked any more. */
export async function settleNotices(db: Db, t: Pick<Thread, 'id' | 'workspaceId'>, userId?: string): Promise<void> {
  let q = db.from('notification').update({ is_read: true, read_at: new Date().toISOString() }).eq('workspace_id', t.workspaceId).eq('group_key', groupKeyOf(t.id)).eq('is_read', false)
  if (userId) {
    const { data } = await db.from('member').select('id').eq('workspace_id', t.workspaceId).eq('user_id', userId).maybeSingle()
    if (!data) return
    q = q.eq('recipient_id', (data as { id: string }).id)
  }
  const { error } = await q
  if (error) console.error(`[site-chat] thread=${t.id} its notices were not read:`, error.message)
}

const stillTheSame = (t: Thread | null, since: string): t is Thread => !!t && t.state === 'waiting' && !t.trial && !!t.needSince && Date.parse(t.needSince) === Date.parse(since)

/** Three minutes on: one reminder, and the visitor needn't wait here. Claimed first, so it is said once. */
export async function remind(db: Db, ref: { threadId: string; workspaceId: string; since: string }, deps: TellDeps = {}): Promise<boolean> {
  const t = await getThread(db, ref.workspaceId, ref.threadId)
  if (!stillTheSame(t, ref.since) || t.remindedAt) return false
  const site = await siteById(db, t.siteId)
  // Nobody is there: the reminder waits until they open.
  if (!site || !isOpen(site.hours, site.timeZone, (deps.now ?? Date.now)())) return false
  if (!(await updateThread(db, t, { reminded_at: new Date((deps.now ?? Date.now)()).toISOString() }, { state: 'waiting', reminded_at: null }))) return false
  await notice(db, site, t, 'site_chat_reminder', null, deps).catch((err) => console.error(`[site-chat] thread=${t.id} no reminder:`, err instanceof Error ? err.message : err))
  const cast = await (deps.cast ?? castOf)(db, site)
  const unknown = !t.email && !t.phone
  if (site.answers !== 'people') await addMessage(db, t, { author: 'agent', body: stillWaitingWords(t, cast.owner), extra: unknown ? { form: 'contact' } : {}, clientId: `still:${ref.since}` })
  return true
}

export function ownerMail(t: Thread, agent: string): OwnerEmail {
  const who = t.name ?? 'Somebody'
  const first = t.name ? firstName(t.name) : 'them'
  return {
    subject: `${who} asked something on your website`,
    title: `${who} is waiting for an answer`,
    paragraphs: [
      [t.need?.question, t.need?.note].filter(Boolean).join('. ') || (t.lastText ?? 'They wrote on your website.'),
      t.email ? `${agent} told ${first} you’ll write by email.` : t.phone ? `${agent} told ${first} you’ll call.` : 'They haven’t left an email or phone number, so answer while they’re still there.',
    ],
    button: { label: `Answer ${t.name ? first : 'them'}`, url: chatUrl(t.id) },
    also: { label: 'Open the chat', url: chatUrl(t.id) },
    foot: ['You get one email for each chat that waits.'],
    footLink: { label: 'Change what you’re emailed about', url: `${appUrl()}/account?page=website&tab=chat` },
  }
}

/** Two more minutes: one email to whoever the chat belongs to. */
export async function emailOwner(db: Db, ref: { threadId: string; workspaceId: string; since: string }, deps: TellDeps = {}): Promise<boolean> {
  const t = await getThread(db, ref.workspaceId, ref.threadId)
  if (!stillTheSame(t, ref.since) || t.emailedAt || !t.remindedAt) return false
  const found = await siteById(db, t.siteId)
  if (!found) return false
  const site = await withOwnerHere(db, found)
  if (!(await updateThread(db, t, { emailed_at: new Date((deps.now ?? Date.now)()).toISOString() }, { state: 'waiting', emailed_at: null }))) return false
  const to = await (deps.emailOf ?? (async (id) => (await db.auth.admin.getUserById(id)).data.user?.email ?? null))(site.createdBy)
  if (!to) return false
  const m = ownerMail(t, (await (deps.cast ?? castOf)(db, site)).agent)
  const sent = await (deps.send ?? sendEmail)({ to, subject: m.subject, html: emailHtml(m), text: emailText(m) }, { idempotencyKey: `site-chat:${t.id}:${ref.since}` })
  // Not sent: the next pass tries again.
  if (sent.error) await updateThread(db, t, { emailed_at: null })
  return !sent.error
}
/** What is due on a conversation that waits, whoever asks. */
export const dueIn = { remind: LIMITS.remindMs, email: LIMITS.remindMs + LIMITS.emailMs }
