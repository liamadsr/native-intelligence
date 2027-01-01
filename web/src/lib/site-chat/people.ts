/**
 * The business's side of a website chat: what Team chat lists and shows, and
 * what a person does there. Only someone on the chat's list, or an owner or
 * admin of the workspace, and only this workspace's conversations. The first
 * to answer has it. Server only.
 */
import { requestBooking } from '@/lib/customers/booking'
import { findOpenSlots, slotLabel } from '@/lib/customers/slots'
import { addDays, localDate, zonedTime } from '@/lib/availability/zone'
import { leadOfContact } from '@/lib/leads/store'
import { MANAGES_SITE, roleOf } from '@/lib/website/start'
import { isPaused } from './visitor'
import { answerThread } from './answer'
import { cleanWords } from './guard'
import { chatAnswered } from './leads'
import { mailVisitor } from './mail'
import { castOf, peopleNames } from './names'
import { keepPhoto, ownPhoto, photoUrls } from './photos'
import { addMessage, block, claimThread, deleteThreads, getThread, listThreads, messagesOf, siteOf, threadsOfContact, updateThread, type Db } from './store'
import { siteChatOn } from './switch'
import { settleNotices } from './tell'
import { isHere, LIMITS, visitorLabel, type Extra, type Need, type Photo, type SiteChat, type Thread, type ThreadState } from './types'

export type Who = { userId: string; workspaceId: string }

export interface ChatRow {
  id: string
  label: string
  name: string | null
  state: ThreadState
  line: string
  /** Who answers: the agent's name, or a person's. */
  by: string | null
  mine: boolean
  needSince: string | null
  at: string
  here: boolean
}
export interface ChatList {
  /** The workspace may have a website chat at all (./switch.ts). */
  on: boolean
  /** It has been set up; `live`: it is on the website. */
  set: boolean
  live: boolean
  canSetUp: boolean
  agent: string
  paused: boolean
  waiting: ChatRow[]
  answering: ChatRow[]
  finished: ChatRow[]
  finishedThisWeek: number
}
export interface ChatMessage {
  id: number
  author: 'visitor' | 'agent' | 'person' | 'note'
  name: string
  mine: boolean
  text: string
  photos: Array<{ url: string; width: number; height: number }>
  extra: Extra
  via: 'chat' | 'email'
  failed: boolean
  at: string
}
export interface ChatView extends ChatRow {
  email: string | null
  phone: string | null
  page: { title: string | null; url: string | null }
  returning: boolean
  /** On the Leads page; null: no name yet. */
  contactId: string | null
  lead: 'new' | 'known' | null
  need: Need | null
  /** A time they asked for that is free, for "Book it". */
  free: { start: string; label: string } | null
  leftAt: string | null
  typing: boolean
  agentWriting: boolean
  agent: string
  /** Nobody can write to them in the chat any more, and how they can still be answered. */
  reply: 'chat' | 'email' | 'call' | 'nowhere'
  messages: ChatMessage[]
  people: Array<{ id: string; name: string }>
  /** Who is looking. */
  me: string
}

export type Refusal = { ok: false; status: number; words: string; code?: string }
const no = (status: number, words: string, code?: string): Refusal => ({ ok: false, status, words, ...(code ? { code } : {}) })
const GONE = no(404, 'That chat isn’t here any more.')

/** The chat and whether this person may read it. Null: they may not. */
export async function siteFor(db: Db, who: Who): Promise<{ site: SiteChat | null; manages: boolean } | null> {
  const [site, role] = await Promise.all([siteOf(db, who.workspaceId), roleOf(db, who)])
  if (!role) return null
  const manages = MANAGES_SITE.has(role)
  if (site && !manages && !site.tell.includes(who.userId)) return null
  return { site, manages }
}

const rowOf = (t: Thread, who: Who, agent: string, names: ReadonlyMap<string, string>, now: number): ChatRow => ({
  id: t.id,
  label: visitorLabel(t),
  name: t.name,
  state: t.state,
  line: (t.state === 'finished' ? t.summary ?? t.lastText : t.lastText) ?? 'Opened the chat',
  by: t.state === 'person' ? (names.get(t.personId ?? '') ?? 'Someone') : t.state === 'agent' ? agent : null,
  mine: t.state === 'person' && t.personId === who.userId,
  needSince: t.needSince,
  at: t.lastAt,
  here: isHere(t, now),
})

export async function chatList(db: Db, who: Who, opts: { q?: string; now?: number; on?: boolean; finished?: number } = {}): Promise<ChatList> {
  const now = opts.now ?? Date.now()
  const empty: ChatList = { on: false, set: false, live: false, canSetUp: false, agent: 'Your agent', paused: false, waiting: [], answering: [], finished: [], finishedThisWeek: 0 }
  if (!(opts.on ?? siteChatOn(who.workspaceId))) return empty
  const may = await siteFor(db, who)
  if (!may) return empty
  const { site, manages } = may
  if (!site) return { ...empty, on: true, canSetUp: manages }
  const week = new Date(now - 7 * 86_400_000).toISOString()
  const [cast, open, done, names] = await Promise.all([castOf(db, site), listThreads(db, who.workspaceId, { finished: false, limit: 200 }), listThreads(db, who.workspaceId, { finished: true, limit: 200 }), peopleNames(db, who.workspaceId)])
  const q = opts.q?.trim().toLowerCase()
  // A photo picked and never sent leaves a chat with nothing in it.
  const hit = (t: Thread) => !!t.lastText && (!q || [t.name, t.email, t.phone, t.pageTitle, t.summary, t.lastText].some((v) => v?.toLowerCase().includes(q)))
  const row = (t: Thread) => rowOf(t, who, cast.agent, names, now)
  return {
    on: true,
    set: true,
    live: site.state === 'on',
    canSetUp: manages,
    agent: cast.agent,
    paused: await isPaused(db, site).catch(() => false),
    waiting: open.filter((t) => t.state === 'waiting' && hit(t)).sort((a, b) => (a.needSince ?? '').localeCompare(b.needSince ?? '')).map(row),
    answering: open.filter((t) => t.state !== 'waiting' && hit(t)).map(row),
    finished: done.filter(hit).slice(0, opts.finished ?? 50).map(row),
    finishedThisWeek: done.filter((t) => t.lastAt >= week).length,
  }
}

const replyBy = (t: Thread, now: number): ChatView['reply'] => (isHere(t, now) ? 'chat' : t.email ? 'email' : t.phone ? 'call' : 'nowhere')

export async function chatView(db: Db, who: Who, id: string, opts: { now?: number } = {}): Promise<{ ok: true; chat: ChatView } | Refusal> {
  const now = opts.now ?? Date.now()
  const may = await siteFor(db, who)
  const t = may?.site ? await getThread(db, who.workspaceId, id) : null
  if (!may?.site || !t || t.trial) return GONE
  const { site } = may
  const [cast, names, messages, lead] = await Promise.all([castOf(db, site), peopleNames(db, who.workspaceId), messagesOf(db, t, { limit: 300 }), t.contactId ? leadOfContact(db, t.contactId) : null])
  const urls = await photoUrls(db, messages.flatMap((m) => m.photos.map((p) => p.path)))
  if (t.state === 'person' && t.personId === who.userId) {
    await settleNotices(db, t, who.userId)
    if (!t.personSeenAt || now - Date.parse(t.personSeenAt) > 4_000) await updateThread(db, t, { person_seen_at: new Date(now).toISOString() })
  }
  const wrote = messages.filter((m) => m.author === 'visitor').at(-1)
  return {
    ok: true,
    chat: {
      ...rowOf(t, who, cast.agent, names, now),
      email: t.email,
      phone: t.phone,
      page: { title: t.pageTitle, url: t.pageUrl },
      returning: t.returning,
      contactId: t.contactId,
      lead: lead ? (Date.parse(lead.opened_at) >= Date.parse(t.createdAt) - 60_000 ? 'new' : 'known') : null,
      need: t.need,
      free: t.state === 'person' && t.personId === who.userId && !t.bookingId && wrote ? await freeTimeIn(db, site, wrote, now) : null,
      leftAt: isHere(t, now) ? null : (t.visitorLeftAt ?? t.visitorSeenAt),
      typing: !!t.visitorTypingAt && now - Date.parse(t.visitorTypingAt) < 6_000,
      agentWriting: !!t.answeringAt && now - Date.parse(t.answeringAt) < 60_000,
      agent: cast.agent,
      reply: replyBy(t, now),
      messages: messages.map((m) => ({
        id: m.id,
        author: m.author,
        name: m.author === 'visitor' ? visitorLabel({ name: t.name, pageTitle: null }) : m.author === 'agent' ? cast.agent : (names.get(m.personId ?? '') ?? 'Someone'),
        mine: m.personId === who.userId,
        text: m.body,
        photos: m.photos.flatMap((p) => (urls.get(p.path) ? [{ url: urls.get(p.path)!, width: p.width, height: p.height }] : [])),
        extra: m.extra,
        via: m.via,
        failed: m.failed,
        at: m.at,
      })),
      people: [...names].filter(([id2]) => id2 !== who.userId && (site.tell.includes(id2) || id2 === site.createdBy)).map(([id2, name]) => ({ id: id2, name })),
      me: names.get(who.userId) ?? 'You',
    },
  }
}

// ── "Is Thursday around 3 ok?" ───────────────────────────────────────────────

const DAYS = ['sunday', 'monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday']
/** The day and hour somebody asks for, as an instant in the business's zone; null when they name neither clearly. Pure. */
export function timeAsked(text: string, timeZone: string, now: number): number | null {
  const v = text.toLowerCase()
  const day = /\b(today|tomorrow|(?:sun|mon|tues|wednes|thurs|fri|satur)day)\b/.exec(v)?.[1]
  const at = /\b(?:at|around|about|by|for)\s+(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)?(?![\d%$:])(?!\s*(?!(?:ok|okay|if|on|or|and|o['’]?clock|works?|would|is|please|pls|this|next|today|tomorrow|for|then|good|fine|possible)\b)[a-z])|\b(\d{1,2})(?::([0-5]\d))?\s*(am|pm|a\.m\.|p\.m\.)(?![a-z])/.exec(v)
  if (!day || !at) return null
  let h = Number(at[1] ?? at[4])
  const min = at[2] ?? at[5] ?? '00'
  const half = (at[3] ?? at[6])?.[0]
  if (h < 1 || h > 23) return null
  // "Around 3" at a business is the afternoon.
  if (half === 'p' ? h < 12 : !half && h < 8) h += 12
  if (half === 'a' && h === 12) h = 0
  const today = localDate(now, timeZone)
  const weekday = new Date(Date.UTC(today.y, today.m - 1, today.d)).getUTCDay()
  const ahead = day === 'today' ? 0 : day === 'tomorrow' ? 1 : (DAYS.indexOf(day) - weekday + 7) % 7 || 7
  const instant = zonedTime(addDays(today, ahead), `${String(h).padStart(2, '0')}:${min}`, timeZone)
  return instant > now ? instant : null
}
/** An open chat is read every second or two; the calendar behind it once a minute for each message. */
const freeKept = new Map<number, { until: number; free: Promise<ChatView['free']> }>()
function freeTimeIn(db: Db, site: SiteChat, wrote: { id: number; body: string }, now: number): Promise<ChatView['free']> {
  const at = timeAsked(wrote.body, site.timeZone, now)
  if (!at) return Promise.resolve(null)
  const kept = freeKept.get(wrote.id)
  if (kept && kept.until > now) return kept.free
  for (const [id, k] of freeKept) if (k.until <= now) freeKept.delete(id)
  const free = lookForFree(db, site, at).catch(() => null)
  freeKept.set(wrote.id, { until: now + 60_000, free })
  return free
}
async function lookForFree(db: Db, site: SiteChat, at: number): Promise<ChatView['free']> {
  const d = localDate(at, site.timeZone)
  const found = await findOpenSlots(db, { workspaceId: site.workspaceId, ownerUserId: site.createdBy }, { fromDate: `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`, days: 1 })
  const slot = found.slots.find((s) => Date.parse(s.start) === at)
  return slot ? { start: slot.start, label: new Intl.DateTimeFormat('en-US', { timeZone: found.timeZone, weekday: 'long', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(at) } : null
}

// ── What a person does ───────────────────────────────────────────────────────

export type ChatAction =
  | { do: 'take' }
  | { do: 'send'; text: string; photos?: Photo[]; clientId: string; /** They saw it leaves by email. */ by: 'chat' | 'email'; /** They know somebody else has it. */ join?: boolean }
  | { do: 'typing' }
  | { do: 'hand_back' }
  | { do: 'finish' }
  | { do: 'give'; to: string }
  | { do: 'not_customer' }
  | { do: 'block' }
  | { do: 'delete' }
  | { do: 'book'; start: string }

export interface ActDeps {
  mail?: typeof mailVisitor
  answer?: typeof answerThread
  later?: (work: () => Promise<unknown>) => void
  book?: typeof requestBooking
  now?: () => number
}
export type ActResult = { ok: true; words?: string } | Refusal

async function takeIt(db: Db, t: Thread, userId: string): Promise<{ holder: string; joined: boolean }> {
  const had = t.state === 'person' && t.personId === userId
  const holder = (await claimThread(db, t, userId)) ?? userId
  const joined = !had && holder === userId
  if (joined) {
    await addMessage(db, t, { author: 'note', personId: userId, body: '', extra: { note: 'joined' } })
    await settleNotices(db, t)
  }
  return { holder, joined }
}

export async function chatAct(db: Db, who: Who, id: string, action: ChatAction, deps: ActDeps = {}): Promise<ActResult> {
  const now = (deps.now ?? Date.now)()
  const may = await siteFor(db, who)
  const t = may?.site ? await getThread(db, who.workspaceId, id) : null
  if (!may?.site || !t || t.trial) return GONE
  const { site } = may
  const at = new Date(now).toISOString()
  const taken = async (holder: string) => {
    const name = (await peopleNames(db, who.workspaceId, [holder])).get(holder) ?? 'Someone'
    return no(409, `${name} is answering ${t.name ?? 'them'}.`, 'TAKEN')
  }
  switch (action.do) {
    case 'take': {
      const { holder } = await takeIt(db, t, who.userId)
      return holder === who.userId ? { ok: true } : taken(holder)
    }
    case 'send': {
      const text = cleanWords(action.text, 4000)
      // Only what this chat's own upload kept; an email carries words alone.
      const photos = action.by === 'chat' ? (action.photos ?? []).slice(0, LIMITS.photos).filter((p) => ownPhoto(t, p.path)) : []
      if (!text && !photos.length) return no(400, 'Write a message first.')
      if (!/^[A-Za-z0-9_-]{8,60}$/.test(action.clientId)) return no(400, 'That message can’t be sent.')
      const way = replyBy(t, now)
      // They left while it was being written, or came back: whoever writes chooses again.
      if (way !== action.by) return no(409, way === 'email' ? `${t.name ?? 'They'} left, so this goes by email now.` : way === 'chat' ? `${t.name ?? 'They'} is back on your website, so this goes in the chat.` : way === 'call' ? `${t.name ?? 'They'} left a number and no email. Call them instead.` : 'They left without an email or phone number, so there’s nowhere to send this.', 'WAY')
      const { holder } = await takeIt(db, t, who.userId)
      if (holder !== who.userId && !action.join) return taken(holder)
      if (action.by === 'email') {
        // Kept first: the same press twice is one email.
        const kept = await addMessage(db, t, { author: 'person', personId: who.userId, body: text, via: 'email', clientId: action.clientId })
        if (!kept) return { ok: true }
        const sent = await (deps.mail ?? mailVisitor)(db, t, who.userId, text)
        if (!sent.ok) {
          await db.from('site_chat_message').update({ failed: true }).eq('workspace_id', who.workspaceId).eq('id', kept.id)
          return no(502, sent.why === 'no_mailbox' ? 'Connect your email first, so this can go from your own address.' : sent.why === 'unclear' ? 'We couldn’t tell if that went out. Look in your sent mail before you send it again.' : 'That didn’t send. Your words are still here.', sent.why === 'no_mailbox' ? 'NO_MAILBOX' : 'NOT_SENT')
        }
      } else await addMessage(db, t, { author: 'person', personId: who.userId, body: text, photos, clientId: action.clientId })
      await updateThread(db, t, { need: null, need_since: null, last_at: at, person_typing_at: null, finished_at: null, finished_why: null })
      await settleNotices(db, t)
      await chatAnswered(db, t, at)
      return { ok: true }
    }
    case 'typing':
      if (t.state === 'person' && t.personId === who.userId) await updateThread(db, t, { person_typing_at: at })
      return { ok: true }
    case 'hand_back': {
      if (t.state !== 'person') return { ok: true }
      if (site.answers === 'people') return no(409, 'Only people answer on your website. Change that in the chat’s setup.')
      if ((await messagesOf(db, t, { limit: 20 })).filter((m) => m.author === 'visitor').at(-1)?.via === 'email') return no(409, 'They write by email now, so only a person can answer.')
      await updateThread(db, t, { state: 'agent', person_id: null, person_since: null, person_typing_at: null, need: null, need_since: null }, { state: 'person' })
      await addMessage(db, t, { author: 'note', personId: who.userId, body: '', extra: { note: 'handed_back' } })
      const run = () => (deps.answer ?? answerThread)(db, { siteId: site.id, workspaceId: site.workspaceId, threadId: t.id })
      if (deps.later) deps.later(run)
      else await run()
      return { ok: true }
    }
    case 'finish':
    case 'not_customer':
      await updateThread(db, t, { state: 'finished', finished_at: at, finished_why: action.do === 'finish' ? 'person' : 'not_customer', need: null, need_since: null, answering_at: null, person_typing_at: null })
      await settleNotices(db, t)
      return { ok: true }
    case 'give': {
      if (!site.tell.includes(action.to) && action.to !== site.createdBy) return no(400, 'They aren’t on the list of people who answer.')
      const names = await peopleNames(db, who.workspaceId, [action.to])
      if (!names.has(action.to)) return no(400, 'They aren’t in this workspace.')
      await updateThread(db, t, { state: 'person', person_id: action.to, person_since: at, need: t.need, answering_at: null, finished_at: null, finished_why: null })
      await addMessage(db, t, { author: 'note', personId: action.to, body: '', extra: { note: 'joined' } })
      await settleNotices(db, t)
      const { tellHolder } = await import('./tell')
      await tellHolder(db, site, { ...t, personId: action.to })
      return { ok: true, words: `${names.get(action.to)} has this chat now.` }
    }
    case 'block':
      await block(db, t, who.userId, new Date(now + LIMITS.blockDays * 86_400_000).toISOString())
      await updateThread(db, t, { state: 'finished', finished_at: at, finished_why: 'blocked', need: null, need_since: null, answering_at: null })
      await settleNotices(db, t)
      return { ok: true }
    case 'delete':
      await settleNotices(db, t)
      await deleteThreads(db, [t])
      return { ok: true }
    case 'book': {
      if (!t.name) return no(409, 'Ask for their name first.')
      const made = await (deps.book ?? requestBooking)(db, {
        business: { workspaceId: site.workspaceId, ownerUserId: site.createdBy },
        source: 'web',
        input: { start: action.start, name: t.name, phone: t.phone, note: [t.email, t.summary].filter(Boolean).join('. ') || null },
      })
      if (!made.ok) return no(409, made.code === 'SLOT_TAKEN' ? 'That time isn’t free any more.' : made.code === 'CALENDAR_UNAVAILABLE' ? 'Connect a Google or Outlook calendar first.' : 'That time couldn’t be booked just now.')
      await updateThread(db, t, { booking_id: made.booking.id })
      if (who.userId !== site.createdBy) return { ok: true, words: `Asked. It’s booked when ${(await castOf(db, site)).owner} says yes.` }
      // The owner's own press is their yes.
      const { answerApproval } = await import('./approve')
      const yes = await answerApproval(db, who, made.approvalId)
      return yes ? { ok: true, words: `Booked for ${slotLabel(made.booking.startsAt, site.timeZone)}.` } : { ok: true, words: 'Asked. Say yes to the booking in Incoming.' }
    }
  }
}

/** A photo for the next message. */
export async function chatPhoto(db: Db, who: Who, id: string, bytes: Buffer): Promise<{ ok: true; photo: Photo } | Refusal> {
  const may = await siteFor(db, who)
  const t = may?.site ? await getThread(db, who.workspaceId, id) : null
  if (!t || t.trial) return GONE
  const kept = await keepPhoto(db, t, bytes)
  return kept.ok ? kept : no(kept.why === 'size' ? 413 : 415, kept.why === 'size' ? 'That photo is over 10 MB. Try a smaller one.' : 'That file isn’t a photo we can open. Try a JPEG or PNG.')
}

// ── A contact's chats ────────────────────────────────────────────────────────

/** Every chat of one contact, as a file they can be given. */
export async function contactChats(db: Db, who: Who, contactId: string): Promise<{ ok: true; count: number; latest: string | null; text: string } | Refusal> {
  const may = await siteFor(db, who)
  if (!may?.site) return GONE
  const [threads, cast, names] = await Promise.all([threadsOfContact(db, who.workspaceId, contactId), castOf(db, may.site), peopleNames(db, who.workspaceId)])
  const parts: string[] = []
  for (const t of threads) {
    const lines = (await messagesOf(db, t, { limit: 1000 })).filter((m) => m.author !== 'note').map((m) => `${m.at}  ${m.author === 'visitor' ? (t.name ?? 'Visitor') : m.author === 'agent' ? `${cast.agent} (AI assistant)` : (names.get(m.personId ?? '') ?? 'Someone')}: ${m.body}${m.photos.length ? ` [${m.photos.length} ${m.photos.length === 1 ? 'photo' : 'photos'}]` : ''}`)
    parts.push([`Website chat, started ${t.createdAt}`, [t.name, t.email, t.phone].filter(Boolean).join(', '), ...lines].filter(Boolean).join('\n'))
  }
  return { ok: true, count: threads.length, latest: threads[0]?.id ?? null, text: parts.join('\n\n') }
}
export async function deleteContactChats(db: Db, who: Who, contactId: string): Promise<{ ok: true; count: number } | Refusal> {
  const may = await siteFor(db, who)
  if (!may?.site) return GONE
  const threads = await threadsOfContact(db, who.workspaceId, contactId)
  await deleteThreads(db, threads)
  return { ok: true, count: threads.length }
}
