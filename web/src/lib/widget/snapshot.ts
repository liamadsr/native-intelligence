/**
 * What the iPhone widget shows, in one read (GET /api/widget): what needs the
 * person, what is next on their calendar, and their to-dos.
 *
 * The count is the app's own (ios/App/Shell/NeedsYou.swift, refresh): the
 * agent's cards, its jobs that wait for an answer or a look, and the email
 * drafts waiting with no card about them. The to-dos are its "mine"
 * (ios/App/Areas/Todo/MyTodos.swift). Change either side and the two numbers
 * part, so change both. What the app knows only on the phone can't be here:
 * an email written after a yes and not sent yet, and a draft on its way out.
 *
 * It runs on the service client: every query names the key's person (their
 * user id, or their member row in this workspace) and the workspace. Reads
 * only what the widget shows: no email text, no address. A source that fails
 * throws, so the count is never falsely low; only the calendar may be missing
 * (`events` null: ./events.ts).
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { CLOSED_STATE_CATEGORIES } from '@/lib/actions/open-work'
import { listPendingCards } from '@/lib/attention/pending-cards'
import { EMAIL_DRAFTS_MAX, listEmailDrafts } from '@/lib/email/draft-list'
import { listOpenWorkInWorkspaces } from '@/lib/work/queries'
import { WORK_NEEDS_YOU_STATUSES } from '@/lib/work/types'
import { readWidgetEvents, type WidgetEvent } from './events'
import type { WidgetCaller } from './key'
import { widgetText } from './text'

export const WIDGET_NEEDS = 20
export const WIDGET_TODOS = 10

export interface WidgetNeed {
  id: string
  source: 'card' | 'work' | 'draft'
  kind: string
  title: string
  /** The agent's browser needs the person to sign in somewhere. */
  signs_in: boolean
  /** An email is written and waits to be sent. */
  has_draft: boolean
}

export interface WidgetTodo {
  id: string
  title: string
  due_at: string | null
}

export interface WidgetSnapshot {
  workspace_id: string
  agent_name: string | null
  read_at: string
  count: number
  needs: WidgetNeed[]
  events: WidgetEvent[] | null
  todos: WidgetTodo[]
  todo_count: number
}

export interface NeedCard {
  id: string
  workspace_id: string
  kind: string
  title?: string | null
  payload?: unknown
  created_at: string
}
export interface NeedJob {
  id: string
  workspace_id: string
  status: string
  title?: string | null
  source?: unknown
  created_at: string
  last_beat_at?: string | null
}
export interface NeedDraft {
  id: string
  status: string | null
  to_emails: string[] | null
  provider_draft_id: string | null
  provider_thread_id: string | null
  is_reply: boolean | null
  created_at: string
  email_thread?: { provider_thread_id: string | null } | null
}

const DRAFT_COLUMNS = 'id, status, to_emails, provider_draft_id, provider_thread_id, is_reply, created_at, email_thread:email_thread_id(provider_thread_id)'
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : {}
}
const words = (value: unknown): string | null => (typeof value === 'string' && value ? value : null)

/** "Answer Nora Whitfield", or without a name "Answer an email": an address never leaves. Pure. */
export function draftTitle(draft: Pick<NeedDraft, 'to_emails' | 'is_reply' | 'provider_thread_id' | 'email_thread'>): string {
  const first = draft.to_emails?.[0] ?? ''
  const open = first.lastIndexOf('<')
  const name = open > 0 ? first.slice(0, open).replace(/^[\s"]+|[\s"]+$/g, '') : ''
  const answers = draft.is_reply ?? !!(draft.provider_thread_id || draft.email_thread?.provider_thread_id)
  const who = widgetText(name.includes('@') ? '' : name)
  return who ? `${answers ? 'Answer' : 'Write to'} ${who}` : answers ? 'Answer an email' : 'Write an email'
}

/** Everything that needs the person, newest first, each once. Pure. */
export function needsOf(workspaceId: string, cards: readonly NeedCard[], jobs: readonly NeedJob[], drafts: readonly NeedDraft[]): WidgetNeed[] {
  const found: Array<WidgetNeed & { at: number }> = []
  const at = (value: string | null | undefined) => {
    const ms = Date.parse(value ?? '')
    return Number.isFinite(ms) ? ms : 0
  }
  const carded = new Set<string>()
  for (const card of cards) {
    if (card.workspace_id !== workspaceId) continue
    const payload = record(card.payload)
    const draft = words(payload.draftId)
    if (draft) carded.add(draft)
    found.push({
      id: card.id,
      source: 'card',
      kind: card.kind,
      title: widgetText(card.title) ?? widgetText(payload.displayText) ?? 'Something to look at',
      signs_in: words(record(payload.browserSignIn).site) !== null,
      has_draft: draft !== null,
      at: at(card.created_at),
    })
  }
  for (const job of jobs) {
    if (job.workspace_id !== workspaceId || !(WORK_NEEDS_YOU_STATUSES as readonly string[]).includes(job.status)) continue
    found.push({ id: job.id, source: 'work', kind: job.status, title: widgetText(job.title) ?? 'A job', signs_in: false, has_draft: false, at: at(job.last_beat_at ?? job.created_at) })
  }
  for (const draft of drafts) {
    if (draft.status !== 'pending_review' && draft.status !== 'edited') continue
    // A draft with a card is that card.
    if (carded.has(draft.id) || (draft.provider_draft_id && carded.has(draft.provider_draft_id))) continue
    found.push({ id: `draft:${draft.id}`, source: 'draft', kind: 'draft_email', title: draftTitle(draft), signs_in: false, has_draft: true, at: at(draft.created_at) })
  }
  const seen = new Set<string>()
  return found
    .filter((need) => !seen.has(need.id) && !!seen.add(need.id))
    .sort((a, b) => b.at - a.at)
    .map(({ id, source, kind, title, signs_in, has_draft }) => ({ id, source, kind, title, signs_in, has_draft }))
}

/** The to-dos an agent is on now: they stand under the agent, not on the person's list. Pure. */
export function takenTodos(workspaceId: string, jobs: readonly NeedJob[]): string[] {
  const ids = jobs
    .filter((job) => job.workspace_id === workspaceId && ['queued', 'running', 'waiting_on_child'].includes(job.status))
    .map((job) => record(job.source).action_id)
    .filter((id): id is string => typeof id === 'string' && UUID.test(id))
  return [...new Set(ids.map((id) => id.toLowerCase()))]
}

async function readTodos(svc: SupabaseClient, caller: WidgetCaller, taken: readonly string[], nowIso: string): Promise<{ todos: WidgetTodo[]; count: number }> {
  let query = svc
    .from('actions')
    .select('id, title, due_at, workflow_state:workflow_state!status_id!inner(category)', { count: 'exact' })
    .eq('workspace_id', caller.workspaceId)
    // Given to them, or made by them and given to nobody.
    .or(`assignee_id.eq.${caller.memberId},and(assignee_id.is.null,user_id.eq.${caller.userId})`)
    .neq('confirmation', 'suggested')
    .not('is_dismissed', 'is', true)
    .or(`snoozed_until.is.null,snoozed_until.lt.${nowIso}`)
    .not('workflow_state.category', 'in', `(${CLOSED_STATE_CATEGORIES.join(',')})`)
  if (taken.length > 0) query = query.not('id', 'in', `(${taken.join(',')})`)
  const { data, count, error } = await query
    .order('due_at', { ascending: true, nullsFirst: false })
    .order('created_at', { ascending: false })
    .limit(WIDGET_TODOS)
  if (error) throw new Error(`to-dos not read: ${error.message}`)
  const rows = (data ?? []) as unknown as Array<{ id: string; title: string; due_at: string | null }>
  return {
    todos: rows.map((row) => ({ id: row.id, title: widgetText(row.title) ?? 'A to-do', due_at: row.due_at ? new Date(row.due_at).toISOString() : null })),
    count: count ?? rows.length,
  }
}

/** What the person's own agent is called: the workspace's first built-in teammate, as the app picks it. */
async function readAgentName(svc: SupabaseClient, workspaceId: string): Promise<string | null> {
  const { data, error } = await svc
    .from('ai_team_member')
    .select('name')
    .eq('workspace_id', workspaceId)
    .eq('is_system', true)
    .order('created_at', { ascending: true })
    .order('id', { ascending: true })
    .limit(1)
    .maybeSingle()
  if (error) throw new Error(`agent not read: ${error.message}`)
  return widgetText((data as { name?: unknown } | null)?.name)
}

export async function readWidgetSnapshot(
  svc: SupabaseClient,
  caller: WidgetCaller,
  args: { timeZone: string; now?: number; events?: typeof readWidgetEvents },
): Promise<WidgetSnapshot> {
  const now = args.now ?? Date.now()
  const nowIso = new Date(now).toISOString()
  const { workspaceId, userId, memberId } = caller
  const must = <T extends { error: string | null }>(what: string, answer: T): T => {
    if (answer.error) throw new Error(`${what} not read: ${answer.error}`)
    return answer
  }

  const work = listOpenWorkInWorkspaces(svc, { workspaceIds: [workspaceId], memberIds: [memberId] }).then((a) => must('work', a).items as unknown as NeedJob[])
  const [forYou, asks, jobs, drafts, agentName, events, todos] = await Promise.all([
    listPendingCards(svc, { nowIso, memberIds: [memberId], place: 'for_you' }).then((a) => must('cards', a).cards),
    listPendingCards(svc, { nowIso, memberIds: [memberId], place: 'asks' }).then((a) => must('cards', a).cards),
    work,
    listEmailDrafts(svc, { workspaceId, userId, status: 'all', limit: EMAIL_DRAFTS_MAX, columns: DRAFT_COLUMNS }).then(({ data, error }) => {
      if (error) throw new Error(`drafts not read: ${error.message}`)
      return (data ?? []) as unknown as NeedDraft[]
    }),
    readAgentName(svc, workspaceId),
    (args.events ?? readWidgetEvents)({ userId, workspaceId }, { now, timeZone: args.timeZone }),
    work.then((rows) => readTodos(svc, caller, takenTodos(workspaceId, rows), nowIso)),
  ])

  const needs = needsOf(workspaceId, [...forYou, ...asks] as unknown as NeedCard[], jobs, drafts)
  return {
    workspace_id: workspaceId,
    agent_name: agentName,
    read_at: nowIso,
    count: needs.length,
    needs: needs.slice(0, WIDGET_NEEDS),
    events,
    todos: todos.todos,
    todo_count: todos.count,
  }
}
