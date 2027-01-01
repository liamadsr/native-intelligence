/**
 * What the widget shows (src/lib/widget/snapshot.ts). The count is the iPhone
 * app's (ios/App/Shell/NeedsYou.swift, refresh) and the to-dos its "mine"
 * (ios/App/Areas/Todo/MyTodos.swift); nobody else's rows and no other
 * workspace's are in it; no address is; a source that fails is an error.
 */
import { describe, expect, it, vi } from 'vitest'
import type { WidgetCaller } from '../key'
import { draftTitle, needsOf, readWidgetSnapshot, takenTodos, type NeedDraft } from '../snapshot'
import { WIDGET_TEXT_MAX, widgetText } from '../text'
import { fakeDb, type Row } from './fake-db'

const NOW = Date.parse('2027-01-01T12:00:00.000Z')
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()
const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`
const ANA: WidgetCaller = { keyId: 'k', userId: uuid(1), workspaceId: uuid(2), memberId: uuid(3), memberName: 'Ana Ruiz', timeZone: null }
const BEN = { user: uuid(11), member: uuid(13) }
const ELSEWHERE = uuid(22)

const card = (n: number, over: Row = {}): Row => ({
  id: `c${n}`, workspace_id: ANA.workspaceId, member_id: ANA.memberId, kind: 'question', title: `Card ${n}`, payload: {}, proposal_id: null, status: 'pending', expires_at: null, created_at: ago(n), ...over,
})
const job = (n: number, over: Row = {}): Row => ({
  id: `j${n}`, workspace_id: ANA.workspaceId, member_id: ANA.memberId, status: 'needs_input', title: `Job ${n}`, source: {}, created_at: ago(n), last_beat_at: null, ...over,
})
const draft = (n: number, over: Partial<NeedDraft> & Row = {}): NeedDraft & Row => ({
  id: `d${n}`, workspace_id: ANA.workspaceId, user_id: ANA.userId, status: 'pending_review', to_emails: ['Nora Whitfield <nora@example.com>'], provider_draft_id: null, provider_thread_id: null, is_reply: true, created_at: ago(n), ...over,
})
const todo = (n: number, over: Row = {}): Row => ({
  id: uuid(100 + n), workspace_id: ANA.workspaceId, user_id: ANA.userId, assignee_id: null, title: `To-do ${n}`, due_at: null, confirmation: 'confirmed', is_dismissed: false, snoozed_until: null, created_at: ago(n), workflow_state: { category: 'unstarted' }, ...over,
})
const db = (tables: Record<string, Row[]>) =>
  fakeDb({
    attention_item: [], tracked_job: [], email_draft: [], actions: [],
    ai_team_member: [
      { id: 'b', workspace_id: ANA.workspaceId, is_system: true, name: 'Triage', created_at: ago(10) },
      { id: 'a', workspace_id: ANA.workspaceId, is_system: true, name: 'Juno', created_at: ago(20) },
      { id: 'c', workspace_id: ANA.workspaceId, is_system: false, name: 'Custom', created_at: ago(30) },
      { id: 'd', workspace_id: ELSEWHERE, is_system: true, name: 'Other', created_at: ago(99) },
    ],
    ...tables,
  })
const read = (d: ReturnType<typeof db>, events = vi.fn(async () => [])) => readWidgetSnapshot(d.client, ANA, { timeZone: 'UTC', now: NOW, events })

describe('what needs the person', () => {
  it('counts cards, jobs that wait and drafts with no card, newest first, each once', () => {
    const needs = needsOf(
      ANA.workspaceId,
      [card(5), card(5), card(9, { kind: 'draft_email', payload: { draftId: 'd1' } }), card(8, { kind: 'draft_email', payload: { draftId: 'box-2' } })] as never,
      [job(3), job(30, { status: 'needs_review', last_beat_at: ago(1) }), job(2, { status: 'running' }), job(1, { status: 'queued' })] as never,
      [draft(1), draft(2, { provider_draft_id: 'box-2' }), draft(4, { status: 'edited' }), draft(6, { status: 'sent' }), draft(7, { status: 'approved' })],
    )
    expect(needs.map((n) => [n.id, n.source, n.kind])).toEqual([
      ['j30', 'work', 'needs_review'],
      ['j3', 'work', 'needs_input'],
      ['draft:d4', 'draft', 'draft_email'],
      ['c5', 'card', 'question'],
      ['c8', 'card', 'draft_email'],
      ['c9', 'card', 'draft_email'],
    ])
  })

  it('says which one has an email written, and which one needs a sign-in', () => {
    const needs = needsOf(
      ANA.workspaceId,
      [card(1, { kind: 'draft_email', payload: { draftId: 'd1' } }), card(2, { kind: 'draft_email' }), card(3, { kind: 'approval', payload: { browserSignIn: { site: 'example.com' } } })] as never,
      [job(4)] as never,
      [draft(5)],
    )
    expect(needs.map((n) => [n.id, n.has_draft, n.signs_in])).toEqual([
      ['c1', true, false],
      ['c2', false, false],
      ['c3', false, true],
      ['j4', false, false],
      ['draft:d5', true, false],
    ])
  })

  it('names who a draft is for, never an address', () => {
    expect(draftTitle(draft(1))).toBe('Answer Nora Whitfield')
    expect(draftTitle(draft(1, { is_reply: false, to_emails: ['"Nora Whitfield" <nora@example.com>'] }))).toBe('Write to Nora Whitfield')
    for (const to of [['nora@example.com'], ['<nora@example.com>'], ['nora@example.com <nora@example.com>'], [], null]) expect(draftTitle(draft(1, { to_emails: to }))).toBe('Answer an email')
    expect(draftTitle(draft(1, { is_reply: null, to_emails: [] }))).toBe('Write an email')
    expect(draftTitle(draft(1, { is_reply: null, to_emails: [], email_thread: { provider_thread_id: 't' } }))).toBe('Answer an email')
  })

  it('a title is one line and not long', () => {
    expect(widgetText('  Two\n lines ')).toBe('Two lines')
    expect(widgetText(' ')).toBeNull()
    expect(Array.from(widgetText('😀'.repeat(500)) ?? '')).toHaveLength(WIDGET_TEXT_MAX)
  })
})

describe('the read', () => {
  it('has only this person’s rows, in this workspace', async () => {
    const other = { workspace_id: ELSEWHERE }
    const snapshot = await read(
      db({
        attention_item: [card(1), card(2, { member_id: BEN.member }), card(3, { status: 'accepted' }), card(4, { expires_at: ago(1) })],
        tracked_job: [job(1), job(2, { member_id: BEN.member }), job(3, other)],
        email_draft: [draft(1), draft(2, { user_id: BEN.user }), draft(3, other)],
        actions: [todo(1), todo(2, other), todo(3, { user_id: BEN.user }), todo(4, { user_id: BEN.user, assignee_id: BEN.member })],
      }),
    )
    expect(snapshot.needs.map((n) => n.id).sort()).toEqual(['c1', 'draft:d1', 'j1'])
    expect(snapshot.count).toBe(3)
    expect(snapshot.todos.map((t) => t.title)).toEqual(['To-do 1'])
    expect(snapshot).toMatchObject({ workspace_id: ANA.workspaceId, agent_name: 'Juno', read_at: new Date(NOW).toISOString(), events: [] })
    expect(JSON.stringify(snapshot)).not.toContain('@')
  })

  it('counts everything and sends twenty', async () => {
    const snapshot = await read(db({ attention_item: Array.from({ length: 25 }, (_, i) => card(i + 1)) }))
    expect(snapshot.count).toBe(25)
    expect(snapshot.needs).toHaveLength(20)
    expect(snapshot.needs[0].id).toBe('c1')
  })

  it('has the to-dos the app calls mine, soonest due first', async () => {
    const snapshot = await read(
      db({
        actions: [
          todo(1),
          todo(2, { due_at: '2027-01-03T00:00:00+00:00' }),
          todo(3, { user_id: BEN.user, assignee_id: ANA.memberId, due_at: '2027-01-02T00:00:00+00:00' }),
          todo(4, { assignee_id: BEN.member }),
          todo(5, { confirmation: 'suggested' }),
          todo(6, { is_dismissed: true }),
          todo(7, { snoozed_until: new Date(NOW + 60_000).toISOString() }),
          todo(8, { snoozed_until: ago(1), is_dismissed: null }),
          todo(9, { workflow_state: { category: 'completed' } }),
          todo(10, { workflow_state: { category: 'canceled' } }),
          todo(11, { workflow_state: { category: 'won' } }),
          todo(12),
        ],
        tracked_job: [job(1, { status: 'running', source: { action_id: uuid(112).toUpperCase() } })],
      }),
    )
    expect(snapshot.todos.map((t) => t.title)).toEqual(['To-do 3', 'To-do 2', 'To-do 1', 'To-do 8', 'To-do 11'])
    expect(snapshot.todos[0].due_at).toBe('2027-01-02T00:00:00.000Z')
    expect(snapshot.todo_count).toBe(5)
  })

  it('counts every to-do and sends ten', async () => {
    const snapshot = await read(db({ actions: Array.from({ length: 14 }, (_, i) => todo(i + 1)) }))
    expect(snapshot.todos).toHaveLength(10)
    expect(snapshot.todo_count).toBe(14)
  })

  it('a to-do is taken only by work that is going on, here, with a real id', () => {
    const on = (n: number, over: Row) => job(n, { source: { action_id: uuid(n) }, ...over }) as never
    expect(
      takenTodos(ANA.workspaceId, [on(1, { status: 'queued' }), on(2, { status: 'waiting_on_child' }), on(3, { status: 'needs_input' }), on(4, { status: 'running', workspace_id: ELSEWHERE }), on(5, { status: 'running', source: { action_id: '1),id.eq.(2' } })]),
    ).toEqual([uuid(1), uuid(2)])
  })

  it.each(['attention_item', 'tracked_job', 'email_draft', 'actions', 'ai_team_member'])('fails when %s can’t be read, instead of counting less', async (table) => {
    const d = db({})
    d.broken.add(table)
    await expect(read(d)).rejects.toThrow()
  })

  it('a calendar that couldn’t be read is null, and the rest still comes', async () => {
    const snapshot = await readWidgetSnapshot(db({ attention_item: [card(1)] }).client, ANA, { timeZone: 'UTC', now: NOW, events: async () => null })
    expect(snapshot.events).toBeNull()
    expect(snapshot.count).toBe(1)
  })
})
