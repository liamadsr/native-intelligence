/**
 * The last way to connect a form: the emails it already sends. The owner
 * picks one, and the ones like it (the same sender, the same subject line)
 * are read as the form's entries from then on. It can miss one, and the page
 * says so: spam doesn't count, and neither does a new subject line. Server only.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readEmailThread, type EmailMessageForAI } from '@/lib/email/email-read-service'
import { mailboxAddresses } from '@/lib/email/reply-policy'
import { fetchThreadHeaders, HEADERS_MAX_ROWS, HEADER_ROW_COLUMNS, type HeaderRow } from '@/lib/email/thread-headers'
import { labelledValues, siteMailKind } from '@/lib/leads/site-mail'
import { guessQuestions, readPerson, type Person } from './questions'
import { readFormEntry, type ReadDeps } from './read'
import { addForm, storeEntry } from './store'
import type { Answer, FormMailView, WebsiteForm } from './types'

const DAY = 86_400_000
const LABELS: ReadonlyArray<[key: string, q: string]> = [['name', 'Name'], ['first', 'First name'], ['last', 'Last name'], ['email', 'Email'], ['phone', 'Phone'], ['when', 'Date'], ['service', 'Service'], ['message', 'Message']]

/** A form's email as its questions and answers. Pure. */
export function mailAnswers(body: string): Answer[] {
  const values = labelledValues(body.slice(0, 8_000))
  return LABELS.flatMap(([key, q]) => (values[key]?.trim() ? [{ q, a: values[key].trim().slice(0, 4_000) }] : []))
}

/** The subject with what changes from one to the next taken out: "New message from *". Pure. */
export function subjectShape(subject: string, person: Pick<Person, 'name' | 'email' | 'phone'> | null): string {
  let s = subject.replace(/\s+/g, ' ').trim()
  for (const v of [person?.name, person?.email]) if (v && v.length > 2) s = s.split(new RegExp(v.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i')).join('*')
  return s.replace(/\d[\d\s().:/-]*/g, '#').trim().toLowerCase().slice(0, 200)
}
/** Whether a mail is one of this form's. Pure. */
export function isFormMail(form: Pick<WebsiteForm, 'mailFrom' | 'mailSubject'>, from: string, subject: string): boolean {
  if (!form.mailFrom || form.mailSubject === null || from.toLowerCase() !== form.mailFrom) return false
  const parts = form.mailSubject.split('*').map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
  return new RegExp(`^${parts.join('.*')}$`, 'i').test(subjectShape(subject, null))
}

type IndexRow = HeaderRow & { from_email: string | null; last_message_at: string | null }
export interface MailDeps extends ReadDeps {
  headers?: typeof fetchThreadHeaders
  readThread?: typeof readEmailThread
}

/** Emails in the person's own mailbox that look like a form's, newest first. */
export async function formMails(db: SupabaseClient, who: { userId: string; workspaceId: string }, deps: MailDeps = {}): Promise<FormMailView[]> {
  const { data, error } = await db
    .from('email_thread_index')
    .select(`${HEADER_ROW_COLUMNS}, from_email, last_message_at`)
    .eq('user_id', who.userId)
    .eq('workspace_id', who.workspaceId)
    .eq('folder', 'inbox')
    .gte('last_message_at', new Date(Date.now() - 90 * DAY).toISOString())
    .order('last_message_at', { ascending: false })
    .limit(HEADERS_MAX_ROWS * 4)
  if (error) throw new Error(`email_thread_index read failed: ${error.message}`)
  const rows = (data ?? []) as unknown as IndexRow[]
  const out: FormMailView[] = []
  for (let i = 0; i < rows.length && out.length < 6; i += HEADERS_MAX_ROWS) {
    const page = rows.slice(i, i + HEADERS_MAX_ROWS)
    const headers = await (deps.headers ?? fetchThreadHeaders)(db, { ...who, rows: page })
    for (const row of page) {
      const h = headers[row.id]
      if (!h?.subject || !row.last_message_at || out.length >= 6) continue
      if (siteMailKind(h.subject) !== 'form' && mailAnswers(h.snippet ?? '').length < 2) continue
      out.push({ id: row.id, subject: h.subject.slice(0, 160), line: (h.snippet ?? '').replace(/\s+/g, ' ').slice(0, 140), at: row.last_message_at })
    }
  }
  return out
}

async function messageOf(db: SupabaseClient, who: { userId: string; workspaceId: string }, rowId: string, deps: MailDeps): Promise<{ message: EmailMessageForAI; from: string } | null> {
  const { data, error } = await db.from('email_thread_index').select('provider_thread_id, account_id, provider').eq('id', rowId).eq('user_id', who.userId).eq('workspace_id', who.workspaceId).maybeSingle()
  if (error) throw new Error(`email_thread_index read failed: ${error.message}`)
  const row = data as { provider_thread_id: string; account_id: string | null; provider: 'google' | 'microsoft' } | null
  const thread = row && (await (deps.readThread ?? readEmailThread)(who.userId, row.provider_thread_id, who.workspaceId, { accountId: row.account_id, provider: row.provider }))
  const message = thread?.messages.filter((m) => !m.isDraft).at(-1)
  const from = message ? mailboxAddresses(message.from)[0] : null
  return message && from ? { message, from } : null
}

/** What the agent reads in one of them, before it is picked. */
export async function readFormMail(db: SupabaseClient, who: { userId: string; workspaceId: string }, rowId: string, deps: MailDeps = {}): Promise<{ from: string; subject: string; person: Person } | null> {
  const got = await messageOf(db, who, rowId, deps)
  if (!got) return null
  const answers = mailAnswers(got.message.bodyText)
  const person = readPerson(answers, guessQuestions(answers))
  return person.email || person.phone ? { from: got.from, subject: got.message.subject, person } : null
}

/** "Use this email": the form is the emails like it, from now on. Null when nobody could be answered from it. */
export async function pickFormMail(db: SupabaseClient, who: { userId: string; workspaceId: string }, rowId: string, name: string, deps: MailDeps = {}): Promise<WebsiteForm | null> {
  const read = await readFormMail(db, who, rowId, deps)
  if (!read) return null
  return (await addForm(db, { workspaceId: who.workspaceId, createdBy: who.userId, name, maker: 'email', mailFrom: read.from.toLowerCase(), mailSubject: subjectShape(read.subject, read.person) })).form
}

/** The workspace's forms that are read from this person's mail. A stopped one is here too: its emails make no leads. */
export async function mailForms(db: SupabaseClient, who: { userId: string; workspaceId: string }): Promise<Array<Pick<WebsiteForm, 'id' | 'workspaceId' | 'mailFrom' | 'mailSubject' | 'state'>>> {
  const { data, error } = await db.from('website_form').select('id, mail_from, mail_subject, state').eq('workspace_id', who.workspaceId).eq('created_by', who.userId).eq('maker', 'email').in('state', ['waiting', 'working', 'stopped']).limit(20)
  // Its table isn't there yet (763 not applied): mail is read as before.
  if (error) {
    console.warn('[website-forms] mail forms not read:', error.message)
    return []
  }
  return ((data ?? []) as Array<{ id: string; mail_from: string | null; mail_subject: string | null; state: WebsiteForm['state'] }>).map((r) => ({ id: r.id, state: r.state, workspaceId: who.workspaceId, mailFrom: r.mail_from, mailSubject: r.mail_subject }))
}

/** One of the form's emails arrived: stored as its entry, then read as any other. False when it holds no answers. */
export async function takeFormMail(db: SupabaseClient, form: Pick<WebsiteForm, 'id' | 'workspaceId'>, message: Pick<EmailMessageForAI, 'messageId' | 'bodyText'>, at: string, deps: MailDeps = {}): Promise<boolean> {
  const answers = mailAnswers(message.bodyText ?? '')
  if (!answers.length) return false
  const key = `mail:${createHash('sha256').update(message.messageId ?? `${at}|${message.bodyText}`).digest('hex')}`
  const id = await storeEntry(db, form, key, null, answers, at)
  if (id) await readFormEntry(db, id, deps)
  return true
}
