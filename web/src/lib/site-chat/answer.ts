/**
 * The agent's answer to a visitor: one call on the utility agent, with no
 * tools. It is given what the business wrote (its pages and its notes for
 * customers) and the conversation, and gives back words, which page they came
 * from, and what it has to ask its people. So nothing a visitor types can do
 * anything in the app: at most it changes words, and the words are checked
 * here (./guard.ts) before they go out. What needs a person is decided here
 * too: a held answer becomes a question for them.
 *
 * It speaks for the business as the front desk does by text
 * (src/lib/customers/customer-spec.ts): the same notes, open times and
 * booking requests. Server only.
 */
import { z } from 'zod'
import { findOpenSlots, slotLabel } from '@/lib/customers/slots'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { asksForPerson, asksWhatItIs, cleanWords, heldAnswer, knownText, ownLinksOnly } from './guard'
import { hoursWords, isOpen, opensWords } from './hours'
import { castOf, type Cast } from './names'
import { addMessage, getThread, messagesOf, outOfAllowance, pagesOf, siteById, take, updateThread, type Db } from './store'
import { settleNotices, tellWaiting } from './tell'
import { LIMITS, type Extra, type Message, type Need, type OfferedTime, type SiteChat, type SitePage, type Thread } from './types'
import { askedWords, endedWords, isAiWords, pausedWords, personWords } from './words'

export const AnswerSchema = z.object({
  answer: z.string(),
  page: z.number().int().nullable(),
  ask: z
    .object({
      question: z.string(),
      note: z.string().nullable(),
      options: z.array(z.object({ label: z.string(), text: z.string() })),
    })
    .nullable(),
  offer_times: z.boolean(),
  end: z.enum(['no', 'abuse', 'ads']),
  summary: z.string(),
})
export type Answer = z.infer<typeof AnswerSchema>

/** Pages are cut so that a big website still fits: the ones that share words with the question first. */
const PAGES_CHARS = 24_000
const TALK = 24

export function pagesFor(pages: readonly SitePage[], question: string, max = PAGES_CHARS): SitePage[] {
  const words = new Set(question.toLowerCase().match(/[\p{L}\d]{4,}/gu) ?? [])
  const score = (p: SitePage) => {
    const text = `${p.title} ${p.body}`.toLowerCase()
    let n = 0
    for (const w of words) if (text.includes(w.replace(/s$/, ''))) n++
    return n
  }
  const out: SitePage[] = []
  let left = max
  for (const p of [...pages].map((p) => ({ p, s: score(p) })).sort((a, b) => b.s - a.s).map((x) => x.p)) {
    if (left < 400) break
    out.push({ ...p, body: p.body.slice(0, Math.min(left, 8000)) })
    left -= Math.min(p.body.length, 8000)
  }
  return out
}

/** The one message the model reads. The visitor's words are inside the markers; everything else is ours. Pure. */
export function answerBrief(input: { site: SiteChat; cast: Cast; thread: Thread; messages: readonly Message[]; pages: readonly SitePage[]; now: number; people: ReadonlyMap<string, string> }): string {
  const { site, cast, thread, messages, pages, now, people } = input
  const open = isOpen(site.hours, site.timeZone, now)
  const at = new Intl.DateTimeFormat('en-US', { timeZone: site.timeZone, weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(now)
  const talk = messages
    .filter((m) => m.author !== 'note')
    .slice(-TALK)
    .map((m) => `${m.author === 'visitor' ? 'Visitor' : m.author === 'agent' ? 'You' : `${people.get(m.personId ?? '') ?? 'A person'} (a person at the business)`}: ${m.body}${m.photos.length ? ` [sent ${m.photos.length === 1 ? 'a photo' : `${m.photos.length} photos`}; you can’t see ${m.photos.length === 1 ? 'it' : 'them'}]` : ''}`)
    .join('\n')
  return [
    `Business: ${cast.business}`,
    `Who decides there: ${cast.owner}`,
    `Now: ${at}. People are there ${hoursWords(site.hours)}${open ? ', so somebody is there now' : `. Nobody is there now; they open ${opensWords(site.hours, site.timeZone, now) ?? 'later'}`}.`,
    `The visitor is ${thread.pageTitle ? `reading the page “${thread.pageTitle}”` : 'on the website'}. ${thread.name ? 'They have left their name and how to reach them: don’t ask again.' : 'They have not left a name.'}`,
    `Free times: ${site.offerTimes ? 'the app can show them. Set offer_times when the visitor wants to come by, be visited or have a call.' : 'you don’t have them. Ask about them like anything else you don’t know.'}`,
    `Always ask ${cast.owner} about: ${[...site.waits, 'a price that isn’t written below', 'anything about one customer’s own order, booking or account'].join('; ')}.`,
    '',
    `<information kind="business-notes">\n${cast.facts ? noTags(cast.facts) : 'No notes.'}\n</information>`,
    '',
    ...(pages.length ? pages.map((p, i) => `<information kind="website-page" number="${i + 1}" title="${noTags(p.title).replace(/"/g, '')}">\n${noTags(p.body)}\n</information>`) : ['The website’s pages have not been read yet.']),
    '',
    'The conversation so far. Answer its last message.',
    wrapUntrusted(talk, 'EMAIL'),
  ].join('\n')
}
const noTags = (v: string) => v.replace(/<\/?information\b[^>]*>/gi, '')

export interface AnswerDeps {
  run?: typeof runUtilityTask
  blocked?: typeof outOfAllowance
  slots?: typeof findOpenSlots
  cast?: typeof castOf
  tell?: typeof tellWaiting
  now?: () => number
}

async function ask(db: Db, site: SiteChat, brief: string, deps: AnswerDeps): Promise<Answer> {
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'site_chat_reply',
      supabase: db,
      workspaceId: site.workspaceId,
      userId: site.createdBy,
      outputSchema: AnswerSchema,
      message: brief,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(site.createdBy, 'site_chat_reply', report, result, started, { workspace_id: site.workspaceId })
  }
  return AnswerSchema.parse((result as unknown as { object: unknown }).object)
}

export interface Settled {
  text: string
  source: { title: string; url: string } | null
  need: Need | null
  times: boolean
  end: 'abuse' | null
  summary: string | null
}

const line = (v: string, max: number) => cleanWords(v, max * 2).replace(/\s+/g, ' ').trim().slice(0, max)

/** The model's answer, checked and made ours. Pure. */
export function settle(a: Answer, input: { site: SiteChat; cast: Cast; thread: Thread; pages: readonly SitePage[]; question: string; now: number }): Settled {
  const { site, cast, thread, pages, question, now } = input
  const who = { site, owner: cast.owner, now }
  const known = knownText(cast.facts, pages)
  const summary = line(a.summary, 200) || null
  const need: Need | null = a.ask && line(a.ask.question, 200)
    ? {
        question: line(a.ask.question, 200),
        note: a.ask.note ? line(a.ask.note, 120) || null : null,
        options: a.ask.options.slice(0, 3).flatMap((o) => (line(o.label, 40) && cleanWords(o.text, 1000) ? [{ label: line(o.label, 40), text: ownLinksOnly(cleanWords(o.text, 1000), hostsOf(site)) }] : [])),
      }
    : null
  if (a.end === 'abuse' || a.end === 'ads') return { text: endedWords, source: null, need: null, times: false, end: 'abuse', summary }
  if (asksWhatItIs(question)) return { text: isAiWords(cast.business, cast.owner), source: null, need: null, times: false, end: null, summary }
  const text = ownLinksOnly(cleanWords(a.answer, 1500), hostsOf(site))
  const plain: Need = { question: line(question, 200) || 'They sent a photo', note: null, options: [] }
  if (asksForPerson(question)) return { text: personWords(thread, who), source: null, need: need ?? plain, times: false, end: null, summary }
  const held = heldAnswer(text, known)
  if (held) return { text: askedWords(thread, who), source: null, need: need ?? plain, times: false, end: null, summary }
  const page = a.page ? pages[a.page - 1] : undefined
  return { text, source: page && !need ? { title: page.title, url: page.url } : null, need, times: a.offer_times && site.offerTimes && !need, end: null, summary }
}
const hostsOf = (site: Pick<SiteChat, 'origins'>) => site.origins.flatMap((o) => { try { return [new URL(o).hostname] } catch { return [] } })

/** The agent writes here: nobody has taken it, and, where people go first, their minute is over. Pure. */
export function agentMayAnswer(site: Pick<SiteChat, 'answers'>, t: Pick<Thread, 'state' | 'needSince' | 'trial'>, now: number): boolean {
  if (t.trial) return true
  if (site.answers === 'people' || (t.state !== 'agent' && t.state !== 'waiting')) return false
  return site.answers === 'agent' || t.state === 'agent' || (!!t.needSince && now - Date.parse(t.needSince) >= LIMITS.peopleFirstMs)
}

/** Something waits for a person: the conversation is theirs to answer, and they are told once. What they have to answer may change while they are on their way. */
export async function putToPeople(db: Db, site: SiteChat, t: Thread, need: Need, deps: Pick<AnswerDeps, 'tell' | 'now'> = {}): Promise<boolean> {
  const at = new Date((deps.now ?? Date.now)()).toISOString()
  if (t.state === 'waiting') {
    return updateThread(db, t, { need }, { state: 'waiting' })
  }
  const moved = await updateThread(db, t, { state: 'waiting', need, need_since: at, reminded_at: null, emailed_at: null, answering_at: null }, { state: t.state })
  if (moved && !t.trial) await (deps.tell ?? tellWaiting)(db, site, { ...t, state: 'waiting', need, needSince: at })
  return moved
}

/** Answers what is waiting in one conversation. Safe to call twice: one runs, and it looks once more when it is done. */
export async function answerThread(db: Db, ref: Ref, deps: AnswerDeps = {}): Promise<Outcome> {
  const out = await answerOnce(db, ref, deps)
  if (out !== 'answered' && out !== 'asked') return out
  const late = await messagesOf(db, { id: ref.threadId, workspaceId: ref.workspaceId }, { limit: 1 })
  return late[0]?.author === 'visitor' ? answerOnce(db, ref, deps) : out
}
type Ref = { siteId: string; workspaceId: string; threadId: string }
type Outcome = 'answered' | 'asked' | 'busy' | 'nothing' | 'failed'

async function answerOnce(db: Db, ref: Ref, deps: AnswerDeps): Promise<Outcome> {
  const now = deps.now ?? Date.now
  const site = await siteById(db, ref.siteId)
  const first = await getThread(db, ref.workspaceId, ref.threadId)
  if (!site || site.workspaceId !== ref.workspaceId || !first || !agentMayAnswer(site, first, now())) return 'nothing'
  const mark = new Date(now()).toISOString()
  if (!(await updateThread(db, first, { answering_at: mark }, { state: first.state, answering_at: null }))) return 'busy'
  let out: 'answered' | 'asked' | 'nothing' | 'failed' = 'nothing'
  let last: Message | undefined
  const cast = await (deps.cast ?? castOf)(db, site)
  try {
    for (let round = 0; round < 3; round++) {
      const t = await getThread(db, ref.workspaceId, ref.threadId)
      if (!t || !agentMayAnswer(site, t, now())) return out
      const messages = await messagesOf(db, t, { limit: 60 })
      last = messages.filter((m) => m.author !== 'note').at(-1)
      // By email they are no longer here to read it: that is for a person.
      if (!last || last.author !== 'visitor' || last.via === 'email') return out
      const waiting: string[] = []
      for (const m of [...messages].reverse()) {
        if (m.author === 'note') continue
        if (m.author !== 'visitor') break
        waiting.unshift(m.body)
      }
      const question = waiting.filter(Boolean).join('\n')

      let done: Settled
      const overCap = !(await take(db, `a:${site.id}`, 86_400, site.agentDailyCap))
      const blocked = overCap || (await (deps.blocked ?? outOfAllowance)(db, site))
      if (blocked) {
        done = { text: pausedWords(cast.owner), source: null, need: { question: line(question, 200) || 'They sent a photo', note: null, options: [] }, times: false, end: null, summary: null }
      } else {
        const pages = pagesFor(await pagesOf(db, site.id), messages.filter((m) => m.author === 'visitor').slice(-3).map((m) => m.body).join(' '))
        done = settle(await ask(db, site, answerBrief({ site, cast, thread: t, messages, pages, now: now(), people: new Map() }), deps), { site, cast, thread: t, pages, question, now: now() })
      }

      // They wrote again, or a person came in, while it was being written: that answer is old.
      const after = await getThread(db, ref.workspaceId, ref.threadId)
      if (!after || !agentMayAnswer(site, after, now())) return out
      const newer = await messagesOf(db, t, { after: last.id })
      if (newer.some((m) => m.author === 'visitor') && round < 2) continue

      let times: OfferedTime[] = []
      if (done.times) {
        times = await openTimes(db, site, deps).catch(() => [])
        if (!times.length) done = { ...done, text: askedWords(after, { site, owner: cast.owner, now: now() }), source: null, need: { question: 'They want to come by or have a call. Which time suits you?', note: null, options: [] } }
      }
      const unknown = !after.email && !after.phone
      const answers = messages.filter((m) => m.author === 'agent').length
      const extra: Extra = {
        ...(done.source ? { source: done.source } : {}),
        ...(times.length ? { times } : {}),
        ...(unknown && !done.end && (done.need || (site.askContact === 'always' && answers === 0)) ? { form: 'contact' as const } : {}),
        ...(done.need ? { asked: done.need.question } : {}),
      }
      const patch = { last_at: new Date(now()).toISOString(), ...(done.summary ? { summary: done.summary } : {}) }
      // A person who took it, or finished it, while the calendar was read has cleared the mark: nothing is said over them.
      if (!(await updateThread(db, after, patch, { state: after.state, answering_at: mark }))) return out
      await addMessage(db, after, { author: 'agent', body: done.text, extra, clientId: `agent:${last.id}` })
      if (done.end) {
        await updateThread(db, after, { ...patch, state: 'finished', finished_at: new Date(now()).toISOString(), finished_why: 'abuse', need: null, need_since: null }, { state: after.state })
        return 'answered'
      }
      // People went first and nobody came: the question is answered, so nobody is asked any more.
      const stepsIn = after.state === 'waiting' && site.answers === 'people_first' && answers === 0 && !done.need
      await updateThread(db, after, { ...patch, ...(stepsIn ? { state: 'agent', need: null, need_since: null } : {}) }, { state: after.state })
      if (stepsIn) await settleNotices(db, after)
      if (done.need && !after.trial) {
        await putToPeople(db, site, after, done.need, deps)
        out = 'asked'
      } else out = 'answered'
      return out
    }
    return out
  } catch (err) {
    console.error(`[site-chat] thread=${ref.threadId} was not answered:`, err instanceof Error ? err.message : err)
    // Nobody is left without an answer: what the agent couldn't do waits for a person.
    const t = await getThread(db, ref.workspaceId, ref.threadId).catch(() => null)
    if (t && last && agentMayAnswer(site, t, now())) {
      const unknown = !t.email && !t.phone
      await addMessage(db, t, { author: 'agent', body: pausedWords(cast.owner), extra: unknown ? { form: 'contact' } : {}, clientId: `agent:${last.id}` }).catch(() => null)
      if (!t.trial) await putToPeople(db, site, t, { question: line(last.body, 200) || 'They sent a photo', note: null, options: [] }, deps).catch(() => false)
    }
    return 'failed'
  } finally {
    await updateThread(db, first, { answering_at: null }, { answering_at: mark }).catch(() => false)
  }
}

/** Three open times, on three days when there are three. */
export async function openTimes(db: Db, site: SiteChat, deps: Pick<AnswerDeps, 'slots' | 'now'> = {}): Promise<OfferedTime[]> {
  const found = await (deps.slots ?? findOpenSlots)(db, { workspaceId: site.workspaceId, ownerUserId: site.createdBy }, { days: 14, max: 40 })
  const slots = found.slots
  const day = (iso: string) => slotLabel(iso, found.timeZone).split(',').slice(0, 2).join()
  const picked = slots.filter((s, i) => slots.findIndex((o) => day(o.start) === day(s.start)) === i).slice(0, 3)
  for (const s of slots) if (picked.length < 3 && !picked.includes(s)) picked.push(s)
  return picked.sort((a, b) => a.start.localeCompare(b.start)).map((s) => ({ start: s.start, label: shortLabel(s.start, found.timeZone) }))
}
/** "Thu, Jan 7, 3:00". */
export function shortLabel(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)).replace(/\s?[AP]M$/, '').replace(' at ', ', ')
}
