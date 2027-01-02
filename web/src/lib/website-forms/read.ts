/**
 * A stored entry becomes a lead: the questions are matched on the form's first
 * entry and kept, the person goes through the one front door, and the form
 * says "Working". Safe to repeat: an entry has one reader at a time, and the
 * lead keeps the entry's id, so the same one never makes two.
 *
 * A test makes no lead and never counts. It is a test only when it says so by
 * who sent it: someone on the team (their own email, or their full name), an
 * address kept for examples, or the name "test". Never by when it came: that
 * could be a customer.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { chatgptPlanFor } from '@/lib/chatgpt/plan-route'
import { draftingBlocked } from '@/lib/email/arrival-drafts'
import { leadsAway } from '@/lib/leads/away'
import { nameVisits } from '@/lib/site-visits/link'
import { leadsArrived, takeArrival } from '@/lib/leads/door'
import { readLeadSettings } from '@/lib/leads/store'
import { listMemberEmails } from '@/lib/workspace-member-emails'
import { readAgentPausedState } from '@/lib/work/agent-paused'
import { matchQuestions } from './match'
import { askedFor, guessQuestions, readPerson, type Person } from './questions'
import { claimEntry, getForm, settleEntry, tookEntry, TRY_FOR_MS, unreadEntries, updateForm, type FormEntry } from './store'
import type { Answer, QuestionMap, WebsiteForm } from './types'

export interface ReadDeps {
  match?: (form: WebsiteForm, answers: Answer[]) => Promise<QuestionMap>
  team?: (workspaceId: string) => Promise<Array<{ email: string; name?: string | null }>>
  take?: typeof takeArrival
  arrived?: typeof leadsArrived
  settings?: typeof readLeadSettings
}

/** Addresses nobody can have (RFC 2606): what a form tool's own test uses. */
const EXAMPLE = /@(?:[\w-]+\.)*(?:example\.(?:com|net|org)|[\w-]+\.(?:test|example|invalid))$/i
const words = (v: string) => v.normalize('NFKC').toLowerCase().replace(/\s+/g, ' ').trim()

export function isTest(p: Pick<Person, 'name' | 'email'>, team: ReadonlyArray<{ email: string; name?: string | null }>): boolean {
  if (p.email && (EXAMPLE.test(p.email) || team.some((m) => m.email.toLowerCase() === p.email))) return true
  if (!p.name) return false
  const name = words(p.name)
  // A first name alone is anybody's.
  return name === 'test' || name === 'test test' || (name.includes(' ') && team.some((m) => m.name && words(m.name) === name))
}

async function askModel(db: SupabaseClient, form: WebsiteForm, answers: Answer[]): Promise<QuestionMap> {
  if ((await readAgentPausedState(db, form.workspaceId)) !== 'active') return guessQuestions(answers)
  if (await draftingBlocked(db, form.createdBy, form.workspaceId, { isDormant: leadsAway })) return guessQuestions(answers)
  const chatgptPlan = await chatgptPlanFor(form.createdBy, { attempts: 2, failClosed: true })
  return matchQuestions(db, { userId: form.createdBy, workspaceId: form.workspaceId, chatgptPlan, answers })
}

/** Whose lead it is: whoever connected the form, or the business's owner once they have left. */
async function leadOwner(db: SupabaseClient, form: WebsiteForm): Promise<string> {
  const { data, error } = await db.from('member').select('id').eq('workspace_id', form.workspaceId).eq('user_id', form.createdBy).limit(1)
  if (error) throw new Error(`member read failed: ${error.message}`)
  if (((data ?? []) as unknown[]).length) return form.createdBy
  const { data: owners, error: failed } = await db.from('member').select('user_id').eq('workspace_id', form.workspaceId).eq('role', 'owner').order('created_at').limit(1)
  if (failed) throw new Error(`member read failed: ${failed.message}`)
  return ((owners ?? []) as Array<{ user_id: string }>)[0]?.user_id ?? form.createdBy
}

/** Reads one entry. False when it isn't there to read, or has a reader. */
export async function readFormEntry(db: SupabaseClient, entryId: string, deps: ReadDeps = {}): Promise<boolean> {
  const entry = await claimEntry(db, entryId)
  if (!entry) return false
  try {
    await read(db, entry, deps)
    return true
  } catch (err) {
    console.error(`[website-forms] entry=${entry.id} was not read:`, err instanceof Error ? err.message : err)
    // Kept either way: tried again by the cron for days, and after that the page counts it as one that made no lead.
    await settleEntry(db, entry.id, { state: Date.now() - Date.parse(entry.receivedAt) > TRY_FOR_MS ? 'failed' : 'new' }).catch(() => undefined)
    return false
  }
}

async function read(db: SupabaseClient, entry: FormEntry, deps: ReadDeps): Promise<void> {
  const found = await getForm(db, entry.workspaceId, entry.formId)
  if (!found) {
    await settleEntry(db, entry.id, { state: 'off' })
    return
  }
  const form = { ...found, createdBy: await leadOwner(db, found) }
  let questions = form.questions
  if (!questions) {
    questions = await (deps.match ?? ((f, a) => askModel(db, f, a)))(form, entry.answers).catch((err) => {
      console.warn('[website-forms] matched by shape:', err instanceof Error ? err.message : err)
      return guessQuestions(entry.answers)
    })
    await updateForm(db, form.workspaceId, form.id, { questions })
  }
  const person = readPerson(entry.answers, questions)
  const team = await (deps.team ?? (async (id) => (await listMemberEmails(id)).map((m) => ({ email: m.email, name: m.displayName }))))(form.workspaceId)
  const test = isTest(person, team)
  const done = async (state: 'read' | 'nobody' | 'off', contactId: string | null = null) => {
    if (await settleEntry(db, entry.id, { state, test, contact_id: contactId })) await tookEntry(db, form.id, entry.receivedAt, test)
  }
  if (test) return done('read')
  if (!person.email && !person.phone) return done('nobody')
  if (!(await (deps.settings ?? readLeadSettings)(db, form.workspaceId)).form) return done('off')
  const taken = await (deps.take ?? takeArrival)(db, {
    workspaceId: form.workspaceId,
    userId: form.createdBy,
    source: 'form',
    at: entry.receivedAt,
    person: { name: person.name, email: person.email, phone: person.phone },
    request: askedFor(person),
    messageId: `website-form:${entry.id}`,
    reach: { subject: 'Your message to us' },
  })
  await done('read', taken?.lead.contact_id ?? null)
  if (taken) await nameVisits(db, form.workspaceId)
  // Taken is taken: a notice that can't be queued is the nudge cron's to give.
  if (taken && taken.outcome !== 'seen') await (deps.arrived ?? leadsArrived)([taken.lead.id]).catch((err) => console.error('[website-forms] a notice was not queued:', err instanceof Error ? err.message : err))
}

/** Entries whose reader never came. */
export async function readLeftovers(db: SupabaseClient, now = Date.now(), deps: ReadDeps = {}): Promise<number> {
  let read = 0
  for (const id of await unreadEntries(db, new Date(now - 2 * 60_000).toISOString())) if (await readFormEntry(db, id, deps)) read++
  return read
}
