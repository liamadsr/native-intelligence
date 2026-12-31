/**
 * The two lines the agent says about a press, one when it starts and one when
 * it ends. Written by the app from the rows, never by a model: they cost
 * nothing and can't say something that isn't so.
 *
 * They go to the chat the search was asked for in, or to the person's own main
 * conversation when it was started from the page. Each has a fixed message id,
 * so writing one twice leaves one. A line that can't be written is logged: the
 * search is what matters.
 *
 * WHAT MAY GO OUT. A business's name, its reason and a person's title come from
 * websites. They are cut to one short sentence and lose links, addresses and
 * phone numbers first (scrub, the look-ahead's), and markup characters, so a
 * page can't put a link or a second message in the agent's mouth.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { planRefused } from './plan-refused'
import { persistEveMessage } from '@/lib/chat/eve-message-writer'
import { resolveHomeConversation } from '@/lib/onboarding/home-conversation-pointer'
import { scrub } from '@/lib/look-ahead/message'
import { smallNumber } from './press-view'
import type { ProspectingPressRow } from './types'
import { capital, countOf, nounOf, peopleOf, resetDay, type Noun } from './words'

export const PRESS_LINE_KIND = 'prospecting_press'

/** Words off a website, safe to say. Pure. */
export function plainWords(text: string | null | undefined, max: number): string {
  const clean = scrub((text ?? '').replace(/[[\]<>*_`#|]/g, ' ')).replace(/\s+/g, ' ').trim()
  return clean.length > max ? `${clean.slice(0, max - 1).replace(/\s+\S*$/, '')}…` : clean
}

/** The first sentence of a reason, or '' when it is too long to say. Pure. */
function firstSentence(text: string | null | undefined): string {
  const clean = plainWords(text, 400)
  const end = clean.search(/[.!?](?:\s|$)/)
  const sentence = (end >= 0 ? clean.slice(0, end) : clean).trim()
  return sentence.length >= 12 && sentence.length <= 180 ? `${sentence}.` : ''
}

export interface PressLineFacts {
  noun: Noun
  place: string | null
  /** The best business, with why, and someone to contact there. */
  best?: { name: string; why: string | null; person?: { name: string; title: string | null } | null } | null
  /** How many businesses have someone to contact. */
  withPeople: number
  companies: number
}

export function pressStartText(noun: Noun): string {
  return `I’m on it. ${capital(noun.many)} go on the list as I find them, and I’ll tell you when it’s done.`
}

/** The closing line. Pure. */
export function pressEndText(press: Pick<ProspectingPressRow, 'status' | 'summary' | 'error'>, f: PressLineFacts, resetsAt?: string): string {
  const { noun } = f
  const found = press.summary.found || f.companies
  const people = press.summary.people ?? 0
  const kept = f.companies > 0 ? ` The ${countOf(f.companies, noun)} I found ${f.companies === 1 ? 'is' : 'are'} on the list.` : ''
  switch (press.status) {
    case 'done': {
      const at = f.withPeople > 0 ? ` at the best ${smallNumber(f.withPeople)}` : ''
      const head = people > 0 ? `Your ${noun.one} list is ready: ${countOf(found, noun)}, and ${peopleOf(people)} to contact${at}.` : `Your ${noun.one} list is ready: ${countOf(found, noun)}. I found nobody to contact there yet.`
      if (!f.best) return head
      const why = firstSentence(f.best.why)
      const person = f.best.person?.title ? ` ${plainWords(f.best.person.name, 60)} is ${plainWords(f.best.person.title, 80)} there.` : ''
      return `${head} I’d start with ${plainWords(f.best.name, 80)}.${why ? ` ${why}` : ''}${person}`
    }
    case 'nothing':
      return `No ${noun.one}${f.place ? ` in ${f.place}` : ''} fits all of that. Try one of the wider searches on the list.`
    case 'nothing_new':
      return `Nothing new this time: your list already has every ${noun.one} I can find for it.`
    case 'stopped':
      return `I stopped.${kept}`
    case 'limit':
      return `I stopped at $2, the most one search can spend.${kept}`
    case 'month_limit':
      return `This month’s money for searches ran out${resetsAt ? `, and it starts again on ${resetDay(resetsAt)}` : ''}.${kept}`
    case 'no_credits':
      return `The search ${kept ? 'stopped' : 'didn’t start'}: Exa, the service that does the searching, is out of credits.${kept}`
    case 'not_set_up':
      return `The search ${kept ? 'stopped' : 'didn’t start'}: client search isn’t set up on this server yet.${kept}`
    default:
      if (planRefused(press.error)) return `The search ${kept ? 'stopped' : 'didn’t start'}: your plan has no AI left for it.${kept}`
      return `The search broke off halfway.${kept || ' Nothing was found yet.'} You can pick it up from the list.`
  }
}

/** The words a press's search uses: its own text, else its list's description. */
async function wordsOf(service: SupabaseClient, press: ProspectingPressRow): Promise<string> {
  if (press.request?.text) return press.request.text
  if (!press.list_id) return ''
  const { data } = await service.from('prospect_list').select('icp').eq('workspace_id', press.workspace_id).eq('id', press.list_id).maybeSingle()
  const target = ((data as { icp?: { target?: { description?: unknown } } } | null)?.icp?.target ?? {}) as { description?: unknown }
  return typeof target.description === 'string' ? target.description : ''
}

interface EntryLite {
  id: string
  kind: string
  parent_entry_id: string | null
  candidate: { name?: string | null; title?: string | null } | null
  fit_score: number | null
  fit_rationale: string | null
  identity_state: string
}

async function factsOf(service: SupabaseClient, press: ProspectingPressRow, noun: Noun): Promise<PressLineFacts> {
  const facts: PressLineFacts = { noun, place: press.request?.place ?? null, best: null, withPeople: 0, companies: 0 }
  if (!press.list_id) return facts
  const { data, error } = await service
    .from('prospect_list_entry')
    .select('id, kind, parent_entry_id, candidate, fit_score, fit_rationale, identity_state')
    .eq('workspace_id', press.workspace_id)
    .eq('list_id', press.list_id)
    .neq('stage', 'dismissed')
    .order('fit_score', { ascending: false, nullsFirst: false })
    .limit(500)
  if (error) throw new Error(error.message)
  const rows = (data ?? []) as unknown as EntryLite[]
  const companies = rows.filter((r) => r.kind === 'company')
  const people = rows.filter((r) => r.kind === 'person')
  facts.companies = companies.length
  facts.withPeople = new Set(people.map((p) => p.parent_entry_id).filter(Boolean)).size
  const top = companies.find((c) => c.fit_score !== null && c.candidate?.name && people.some((p) => p.parent_entry_id === c.id)) ?? companies.find((c) => c.fit_score !== null && c.candidate?.name)
  if (top) {
    // Only someone placed there by the business's own site is named.
    const person = people.find((p) => p.parent_entry_id === top.id && p.identity_state !== 'needs_review' && p.candidate?.name && p.candidate?.title)
    facts.best = {
      name: top.candidate!.name!,
      why: top.fit_rationale,
      person: person ? { name: person.candidate!.name!, title: person.candidate!.title! } : null,
    }
  }
  return facts
}

/** Say a press's start or end in the person's chat. Never throws. */
export async function writePressLine(service: SupabaseClient, press: ProspectingPressRow, args: { when: 'start' | 'end'; resetsAt?: string }): Promise<void> {
  try {
    if (!press.started_by) return
    const noun = nounOf(await wordsOf(service, press))
    const text = args.when === 'start' ? pressStartText(noun) : pressEndText(press, await factsOf(service, press, noun), args.resetsAt)
    const conversationId =
      press.conversation_id ?? (await resolveHomeConversation(service, { userId: press.started_by, workspaceId: press.workspace_id }))?.conversationId ?? null
    if (!conversationId) return
    const wrote = await persistEveMessage(service, {
      conversationId,
      userId: press.started_by,
      workspaceId: press.workspace_id,
      role: 'assistant',
      messageId: `prospecting:${press.id}:${args.when}`,
      parts: [{ type: 'text', text }],
      metadata: { kind: PRESS_LINE_KIND, prospecting_press: { id: press.id, list_id: press.list_id, when: args.when, status: press.status } },
    })
    if (!wrote.written && wrote.reason) console.warn(`[prospecting] chat line skipped (${wrote.reason}) for press ${press.id}`)
  } catch (err) {
    console.error('[prospecting] chat line failed:', err instanceof Error ? err.message : String(err))
  }
}
