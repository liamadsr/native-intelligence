/**
 * Which questions customers ask that the website doesn't answer (the site
 * audit's questions check, for the workspace's own website only).
 *
 *   where from   customers' texts and website chats, what they wrote on a
 *                form or a quote, calls that became a lead, and the searches
 *                that showed the site (Search Console). All of it is already
 *                here or free; nothing paid is looked up.
 *   find         one call on the utility agent groups them into at most 12
 *                questions anyone could have. It answers with message numbers,
 *                so how many PEOPLE asked is counted here, and who they are is
 *                never kept or shown.
 *   answered     a second call says which page states the answer and quotes
 *                it. The quote has to be on that page, word for word; without
 *                one, or when unsure, the question is left out: a question is
 *                shown as open only when no page answers it.
 *   notes        for an open question, the business's own facts and documents
 *                are searched and checked the same way. Offered, never used
 *                unasked.
 *
 * Nobody's words become an answer. An answer is the owner's, typed or chosen.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { z } from 'zod'
import { textOfParts } from '@/lib/chat/home-turn-server'
import { getBusinessProfile, upsertBusinessProfile } from '@/lib/customers/store'
import { searchUploadText } from '@/lib/drive/file-search'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { MANAGES_SITE, roleOf } from '@/lib/website/start'
import { logRunUsage } from '@/lib/writing/review'
import { getSearchConsolePerformance } from '../google/search-console'
import { isGood, pagesOf, type AuditPage } from './findings'
import { pageName, pathOf } from './page-name'
import { questionKey, questionsOf, saveQuestions, updateQuestion, type QuestionRecord, type QuestionWrite } from './store'

type Who = { workspaceId: string; userId: string }

export interface Asked {
  text: string
  source: 'messages' | 'calls' | 'search'
  /** Who asked, only to count people: never stored. */
  person: string
  at: string | null
}

export interface QuestionsDeps {
  run?: typeof runUtilityTask
  search?: (svc: SupabaseClient, who: Who) => Promise<Asked[]>
}

const DAYS = 180
const MESSAGES_MAX = 150
const PAGES_MAX = 30
const QUESTION = /\?|^(?:\s*(?:hi|hello|hey)[,!. ]+)?\s*(?:who|what|when|where|why|how|which|do|does|did|can|could|is|are|will|would|should|have|has)\b/im
const SEARCHED = /^(?:who|what|when|where|why|how|which|do|does|can|is|are|will|should)\s+\S+\s+\S+/i

const FindSchema = z.object({ questions: z.array(z.object({ question: z.string(), from: z.array(z.number().int()) })) })
const AnsweredSchema = z.object({
  questions: z.array(z.object({ number: z.number().int(), answered: z.enum(['yes', 'no', 'unsure']), page: z.number().int().nullable(), quote: z.string().nullable() })),
})

async function call<T>(svc: SupabaseClient, who: Who, task: 'find' | 'answered', message: string, schema: z.ZodType<T>, deps: QuestionsDeps): Promise<T> {
  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'seo_questions',
      supabase: svc,
      workspaceId: who.workspaceId,
      userId: who.userId,
      outputSchema: schema,
      params: { task },
      message: wrapUntrusted(message)!,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(who.userId, 'seo_questions', report, result, started, { workspace_id: who.workspaceId })
  }
  return schema.parse((result as unknown as { object: unknown }).object)
}

// ── Where they come from ─────────────────────────────────────────────────────

type Loose = Record<string, unknown>

/** What customers wrote that reads like a question, newest first. A source that can't be read is left out. */
export async function askedByCustomers(svc: SupabaseClient, workspaceId: string, now = Date.now()): Promise<Asked[]> {
  const since = new Date(now - DAYS * 86_400_000).toISOString()
  const rows = async (q: PromiseLike<{ data: unknown; error: { message: string } | null }>): Promise<Loose[]> => {
    const { data, error } = await q
    if (error) console.warn('[seo-questions] a source was skipped:', error.message)
    return error ? [] : ((data ?? []) as Loose[])
  }
  const texts = async (): Promise<Asked[]> => {
    const guests = await rows(svc.from('agent_guest').select('id').eq('workspace_id', workspaceId).eq('preset', 'customer').neq('state', 'removed').order('updated_at', { ascending: false }).limit(200))
    if (!guests.length) return []
    const talks = await rows(svc.from('chat_conversations').select('id, agent_guest_id').in('agent_guest_id', guests.map((g) => String(g.id))).limit(400))
    const guestOf = new Map(talks.map((t) => [String(t.id), String(t.agent_guest_id)]))
    if (!guestOf.size) return []
    const messages = await rows(svc.from('chat_messages').select('conversation_id, ui_message, created_at').in('conversation_id', [...guestOf.keys()]).eq('role', 'user').gte('created_at', since).order('created_at', { ascending: false }).limit(600))
    return messages.map((m) => ({ text: textOfParts((m.ui_message as { parts?: unknown } | null)?.parts), source: 'messages' as const, person: `guest:${guestOf.get(String(m.conversation_id))}`, at: String(m.created_at) }))
  }
  const quotes = async (): Promise<Asked[]> =>
    (await rows(svc.from('customer_quote').select('id, contact_id, notes, created_at').eq('workspace_id', workspaceId).neq('source', 'owner').not('notes', 'is', null).gte('created_at', since).order('created_at', { ascending: false }).limit(200))).map((q) => ({
      text: String(q.notes),
      source: 'messages' as const,
      person: `contact:${q.contact_id ?? q.id}`,
      at: String(q.created_at),
    }))
  const forms = async (): Promise<Asked[]> =>
    (await rows(svc.from('website_form_entry').select('id, contact_id, answers, received_at').eq('workspace_id', workspaceId).eq('test', false).in('state', ['read', 'nobody', 'off']).gte('received_at', since).order('received_at', { ascending: false }).limit(200))).flatMap((e) =>
      (Array.isArray(e.answers) ? (e.answers as Array<{ a?: unknown }>) : []).flatMap((x) => (typeof x?.a === 'string' ? [{ text: x.a, source: 'messages' as const, person: `contact:${e.contact_id ?? e.id}`, at: String(e.received_at) }] : [])),
    )
  const calls = async (): Promise<Asked[]> =>
    (await rows(svc.from('lead').select('contact_id, request, opened_at').eq('workspace_id', workspaceId).eq('source', 'phone').not('request', 'is', null).gte('opened_at', since).order('opened_at', { ascending: false }).limit(200))).map((l) => ({
      text: String(l.request),
      source: 'calls' as const,
      person: `contact:${l.contact_id}`,
      at: String(l.opened_at),
    }))
  const all = (await Promise.all([texts(), quotes(), forms(), calls()])).flat()
  return all.filter((a) => a.text.length > 8 && QUESTION.test(a.text)).sort((a, b) => (b.at ?? '').localeCompare(a.at ?? ''))
}

/** Searches that showed the site and read as questions. None when Search Console isn't connected. */
export async function askedInSearch(svc: SupabaseClient, who: Who): Promise<Asked[]> {
  try {
    const got = await getSearchConsolePerformance(svc, who, { dimensions: ['query'], rowLimit: 500 } as Parameters<typeof getSearchConsolePerformance>[2])
    return got.rows.flatMap((r) => {
      const text = (r as { keys?: string[] }).keys?.[0]
      return text && SEARCHED.test(text) ? [{ text, source: 'search' as const, person: `search:${text}`, at: null }] : []
    }).slice(0, 40)
  } catch {
    return []
  }
}

// ── The check ────────────────────────────────────────────────────────────────

const flat = (s: string) => s.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/[\u201c\u201d]/g, '"').replace(/\s+/g, ' ').trim()

/** Whether the quote is in the text, as written. Pure. */
export function quoted(quote: string | null, text: string | null): boolean {
  const q = flat(quote ?? '')
  return q.length >= 8 && !!text && flat(text).includes(q)
}

/** Anything that could say who asked. */
const PRIVATE = /@|\d{5,}|\d{3}[-. ]\d{4}/

interface Source {
  title: string
  text: string
}

async function answeredBy(svc: SupabaseClient, who: Who, questions: readonly string[], sources: readonly Source[], deps: QuestionsDeps): Promise<Array<{ answered: 'yes' | 'no' | 'unsure'; at: number | null; quote: string | null }>> {
  const out = questions.map(() => ({ answered: 'unsure' as 'yes' | 'no' | 'unsure', at: null as number | null, quote: null as string | null }))
  if (!questions.length || !sources.length) return out
  const message = ['The questions:', ...questions.map((q, i) => `${i + 1}. ${q}`), '', 'The pages:', ...sources.flatMap((s, i) => [`Page ${i + 1}: ${s.title}`, s.text, ''])].join('\n')
  const got = await call(svc, who, 'answered', message, AnsweredSchema, deps)
  for (const a of got.questions) {
    const row = out[a.number - 1]
    if (!row) continue
    const at = a.page !== null && sources[a.page - 1] ? a.page - 1 : null
    // "Yes" without its words on the page is not a yes, and not a no either.
    if (a.answered === 'yes') {
      if (at !== null && quoted(a.quote, sources[at].text)) Object.assign(row, { answered: 'yes', at, quote: a.quote!.trim() })
    } else Object.assign(row, { answered: a.answered, at })
  }
  return out
}

const pageSources = (pages: readonly AuditPage[]): Source[] => pages.map((p) => ({ title: `${pageName(p)} (${pathOf(p.url)})`, text: (p.body ?? '').slice(0, 3_000) }))

export async function checkQuestions(svc: SupabaseClient, who: Who, audit: { id: string; host: string }, deps: QuestionsDeps = {}): Promise<{ open: number; answered: number }> {
  const pages = (await pagesOf(svc, who.workspaceId, audit.id, true)).filter((p) => isGood(p) && p.indexable && p.body).slice(0, PAGES_MAX)
  const asked = [...(await askedByCustomers(svc, who.workspaceId)).slice(0, MESSAGES_MAX), ...(await (deps.search ?? askedInSearch)(svc, who))]
  const before = await questionsOf(svc, who.workspaceId, audit.host)
  const listed = before.filter((q) => q.state !== 'skipped')
  const found: Array<Omit<QuestionWrite, 'state' | 'pageUrl' | 'pageTitle' | 'pageQuote' | 'note'>> = []
  if (asked.length) {
    const message = asked.map((a, i) => `${i + 1}. ${a.source === 'search' ? 'searched' : 'wrote'}: ${a.text.replace(/\s+/g, ' ').slice(0, 300)}`).join('\n') + (listed.length ? `\n\nAlready on the list:\n${listed.map((q) => `- ${q.question}`).join('\n')}` : '')
    const got = await call(svc, who, 'find', message, FindSchema, deps)
    for (const q of got.questions.slice(0, 12)) {
      const question = q.question.replace(/\s+/g, ' ').trim()
      const from = [...new Set(q.from)].flatMap((n) => (asked[n - 1] ? [asked[n - 1]] : []))
      if (!question || question.length > 120 || PRIVATE.test(question) || !from.length) continue
      const people = from.filter((f) => f.source !== 'search')
      const at = people.flatMap((p) => (p.at ? [p.at] : [])).sort()
      // Where most people asked it; a search only when nobody here did.
      const source = !people.length ? 'search' : people.filter((p) => p.source === 'calls').length * 2 > people.length ? 'calls' : 'messages'
      found.push({ question, source, asked: people.length ? new Set(people.map((p) => p.person)).size : 0, firstAt: at[0] ?? null, lastAt: at.at(-1) ?? null })
    }
  }
  // Every question on the list is looked at again on the pages as they are now, whoever asked it.
  const keys = new Set(found.map((f) => questionKey(f.question)))
  for (const q of listed) {
    if (!keys.has(q.key)) found.push({ question: q.question, source: q.source, asked: q.asked, firstAt: q.firstAt, lastAt: q.lastAt })
  }
  if (!found.length || !pages.length) return { open: 0, answered: 0 }
  const verdicts = await answeredBy(svc, who, found.map((f) => f.question), pageSources(pages), deps)
  const rows: QuestionWrite[] = found.flatMap((f, i) => {
    const v = verdicts[i]
    if (v.answered === 'unsure') return []
    const page = v.at === null ? null : pages[v.at]
    return [{ ...f, state: v.answered === 'yes' ? ('answered' as const) : ('open' as const), pageUrl: page?.url ?? null, pageTitle: page ? pageName(page) : null, pageQuote: v.quote, note: null }]
  })
  const open = rows.filter((r) => r.state === 'open')
  const notes = await notesFor(svc, who, open.map((r) => r.question), deps).catch(() => open.map(() => null))
  open.forEach((r, i) => {
    r.note = notes[i]
  })
  await saveQuestions(svc, { workspaceId: who.workspaceId, host: audit.host, auditId: audit.id }, rows)
  return { open: open.length, answered: rows.length - open.length }
}

const STOP = new Set(['what', 'when', 'where', 'which', 'your', 'you', 'the', 'does', 'have', 'with', 'from', 'there', 'about', 'much', 'many', 'will', 'would', 'could', 'should', 'this', 'that', 'them', 'they', 'for', 'and', 'are', 'can', 'how', 'get'])

/** Words of the business's own that answer a question: what it told the agent, and the documents the person who ran the check may read. */
async function notesFor(svc: SupabaseClient, who: Who, questions: readonly string[], deps: QuestionsDeps): Promise<Array<QuestionRecord['note']>> {
  if (!questions.length) return []
  const sources: Array<Source & { where: string; for?: string }> = []
  const facts = (await getBusinessProfile(svc, who.workspaceId).catch(() => null))?.customerFacts
  if (facts) sources.push({ title: 'What you told me about your business', text: facts.slice(0, 6_000), where: 'your business facts' })
  const seen = new Set<string>()
  for (const q of questions) {
    const word = (q.toLowerCase().match(/\p{L}{4,}/gu) ?? []).filter((w) => !STOP.has(w)).sort((a, b) => b.length - a.length)[0]
    if (!word) continue
    for (const hit of (await searchUploadText(svc, who, word, 2)).hits) {
      const id = `${hit.attachmentId}:${hit.snippet}`
      if (seen.has(id) || !hit.snippet) continue
      seen.add(id)
      sources.push({ title: hit.fileName, text: hit.snippet, where: 'Drive', for: who.userId })
    }
  }
  const verdicts = await answeredBy(svc, who, questions, sources.slice(0, 20), deps)
  return verdicts.map((v) => {
    if (v.answered !== 'yes' || v.at === null || !v.quote) return null
    const from = sources[v.at]
    return { quote: v.quote.slice(0, 600), title: from.title, where: from.where, ...(from.for ? { for: from.for } : {}) }
  })
}

// ── The owner's part ─────────────────────────────────────────────────────────

/** The note offered for a question, for this person: one from somebody else's documents is not theirs to see. Pure. */
export function noteFor(q: Pick<QuestionRecord, 'note'>, userId: string): { quote: string; title: string; where: string } | null {
  if (!q.note || (q.note.where === 'Drive' ? q.note.for !== userId : !!q.note.for && q.note.for !== userId)) return null
  return { quote: q.note.quote, title: q.note.title, where: q.note.where }
}

export type AnswerInput = { action: 'answer'; id: string; answer: string } | { action: 'use_note'; id: string } | { action: 'skip' | 'unskip'; id: string } | { action: 'add'; question: string }

/**
 * Save the owner's answer, as typed, and keep it as a fact about the business.
 * Those facts are what customers are told, so answering is for the people who
 * run the workspace, and the business profile stays its owner's to change
 * (api/account/business says the same).
 */
export async function answerQuestion(svc: SupabaseClient, who: Who, host: string, input: AnswerInput): Promise<{ ok: true; saved?: boolean } | { ok: false; error: string; code?: 'NOT_ALLOWED' }> {
  const role = input.action === 'answer' || input.action === 'use_note' ? ((await roleOf(svc, who)) ?? '') : null
  if (role !== null && !MANAGES_SITE.has(role)) return { ok: false, code: 'NOT_ALLOWED', error: 'Only an owner or admin of the workspace can answer for the business.' }
  const all = await questionsOf(svc, who.workspaceId, host)
  if (input.action === 'add') {
    const question = input.question.replace(/\s+/g, ' ').trim()
    if (question.length < 5 || question.length > 200) return { ok: false, error: 'Write the question in a few words.' }
    await saveQuestions(svc, { workspaceId: who.workspaceId, host, auditId: null }, [{ question, source: 'owner', asked: 0, firstAt: null, lastAt: null, state: 'open', pageUrl: null, pageTitle: null, pageQuote: null, note: null }])
    return { ok: true }
  }
  const q = all.find((x) => x.id === input.id)
  if (!q) return { ok: false, error: 'That question isn’t here any more.' }
  if (input.action === 'skip' || input.action === 'unskip') {
    await updateQuestion(svc, who.workspaceId, q.id, { state: input.action === 'skip' ? 'skipped' : 'open' })
    return { ok: true }
  }
  const fromNote = input.action !== 'answer'
  const answer = (input.action === 'answer' ? input.answer : (noteFor(q, who.userId)?.quote ?? '')).replace(/\s+/g, ' ').trim()
  if (!answer) return { ok: false, error: 'Type your answer first.' }
  if (answer.length > 1_200) return { ok: false, error: 'That’s too long for the page. Keep it to a few sentences.' }
  await updateQuestion(svc, who.workspaceId, q.id, { answer, answer_from: fromNote ? 'note' : 'owner', answered_by: who.userId, answered_at: new Date().toISOString() })
  return { ok: true, saved: role === 'owner' && (await keepAsFact(svc, who, q.question, answer, q.answer)) }
}

/** The answer among the facts the business's agent answers customers from. False when there is no business profile, or no room. */
async function keepAsFact(svc: SupabaseClient, who: Who, question: string, answer: string, was: string | null): Promise<boolean> {
  try {
    const profile = await getBusinessProfile(svc, who.workspaceId)
    if (!profile) return false
    const line = (a: string) => `${question} ${a}`
    const facts = profile.customerFacts ?? ''
    const next = was && facts.includes(line(was)) ? facts.replace(line(was), () => line(answer)) : facts.includes(line(answer)) ? facts : `${facts}${facts ? '\n' : ''}${line(answer)}`
    if (next === facts) return true
    if (next.length > 8_000) return false
    return (await upsertBusinessProfile(svc, { workspaceId: who.workspaceId, ownerUserId: profile.ownerUserId }, { customerFacts: next })).ok
  } catch {
    return false
  }
}
