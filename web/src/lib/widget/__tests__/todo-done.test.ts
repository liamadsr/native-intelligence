/** Checking a to-do off on the widget (src/lib/widget/todo-done.ts): only the person's own, once, and with all that follows in the app. */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const hoisted = vi.hoisted(() => ({ notify: vi.fn(), emit: vi.fn(), track: vi.fn() }))
vi.mock('@/lib/notifications', () => ({ createNotification: hoisted.notify }))
vi.mock('@/lib/flows/emit-status-change', () => ({ emitStatusChange: hoisted.emit }))
vi.mock('@/lib/posthog', () => ({ trackServerEvent: hoisted.track }))

import { memberActivityHeaders } from '@/lib/activity-actor'
import type { WidgetCaller } from '../key'
import { setTodoDone } from '../todo-done'
import { fakeDb, type Row } from './fake-db'

const ANA: WidgetCaller = { keyId: 'k', userId: 'ana', workspaceId: 'w1', memberId: 'm-ana', memberName: 'Ana Ruiz', timeZone: null }
const todo = (over: Row = {}): Row => ({
  id: 't1', identifier: 'GEN-1', title: 'Call the florist', workspace_id: 'w1', user_id: 'ana', assignee_id: null, team_id: 'team', status_id: 'open', workflow_state: { name: 'Todo', category: 'unstarted' }, assignees: [], ...over,
})
const db = (...rows: Row[]) =>
  fakeDb({
    actions: rows,
    workflow_state: [
      { id: 'open', team_id: 'team', category: 'unstarted', is_default: true, sort_order: 0 },
      { id: 'shipped', team_id: 'team', category: 'completed', is_default: false, sort_order: 9 },
      { id: 'done', team_id: 'team', category: 'completed', is_default: false, sort_order: 5 },
      { id: 'other-done', team_id: 'other', category: 'completed', is_default: false, sort_order: 1 },
    ],
  })
const press = (d: ReturnType<typeof db>, done: boolean, who = ANA) => setTodoDone(d.client, who, 't1', done, () => d.client)
const nothingFollowed = () => {
  for (const fn of Object.values(hoisted)) expect(fn).not.toHaveBeenCalled()
}

beforeEach(() => vi.clearAllMocks())

describe('checking off', () => {
  it('moves it to the team’s first completed state, and tells the flows', async () => {
    const d = db(todo())
    expect(await press(d, true)).toBe('ok')
    expect(d.tables.actions[0].status_id).toBe('done')
    expect(hoisted.emit).toHaveBeenCalledWith({ entityType: 'action', entityId: 't1', workspaceId: 'w1', teamId: 'team', fromStatusId: 'open', toStatusId: 'done', actorUserId: 'ana' })
  })

  it('one assigned to her by somebody else is hers too; back on is the default state', async () => {
    const d = db(todo({ user_id: 'ben', assignee_id: 'm-ana', status_id: 'done', workflow_state: { name: 'Done', category: 'completed' } }))
    expect(await press(d, false)).toBe('ok')
    expect(d.tables.actions[0].status_id).toBe('open')
  })

  it.each([
    ['somebody else’s', { user_id: 'ben', assignee_id: 'm-ben' }],
    ['in another workspace', { workspace_id: 'w2' }],
  ])('%s is not found, and stays as it was', async (_name, over) => {
    const d = db(todo(over))
    expect(await press(d, true)).toBe('not_found')
    expect(d.tables.actions[0].status_id).toBe('open')
    nothingFollowed()
  })

  it('again changes nothing and nothing follows', async () => {
    const done = { status_id: 'shipped', workflow_state: { name: 'Shipped', category: 'completed' } }
    const d = db(todo(done))
    expect(await press(d, true)).toBe('ok')
    expect(d.tables.actions[0].status_id).toBe('shipped')
    expect(await press(db(todo()), false)).toBe('ok')
    nothingFollowed()
  })

  it('somebody moved it in between: theirs stands and nothing is announced', async () => {
    const d = db(todo())
    const moved = db(todo({ status_id: 'shipped' }))
    expect(await setTodoDone(d.client, ANA, 't1', true, () => moved.client)).toBe('ok')
    expect(moved.tables.actions[0].status_id).toBe('shipped')
    nothingFollowed()
  })

  it('a team with no completed state says so instead of yes', async () => {
    const d = db(todo({ team_id: 'empty' }))
    expect(await press(d, true)).toBe('no_state')
  })

  it('is written as the person’s own', () => {
    expect(memberActivityHeaders('ana')).toEqual({ 'x-activity-actor': 'member', 'x-activity-user': 'ana' })
  })
})

describe('what follows a change of state (src/lib/actions/completion.ts)', () => {
  it('the other people it is assigned to are told, not the one who did it', async () => {
    const { announceStatusChange } = await import('@/lib/actions/completion')
    announceStatusChange({
      workspaceId: 'w1',
      actor: { userId: 'ana', memberId: 'm-ana', name: 'Ana Ruiz' },
      action: { id: 't1', identifier: 'GEN-1', title: 'Call the florist', teamId: 'team', assigneeIds: ['m-ana', 'm-ben'] },
      fromStatusId: 'open',
      to: { id: 'done', name: 'Done', category: 'completed' },
    })
    expect(hoisted.notify).toHaveBeenCalledTimes(1)
    expect(hoisted.notify).toHaveBeenCalledWith(expect.objectContaining({ recipientId: 'm-ben', title: 'Ana Ruiz completed GEN-1', actorId: 'm-ana' }))
    expect(hoisted.track).toHaveBeenCalledWith('action_completed', expect.objectContaining({ userId: 'ana', workspaceId: 'w1' }), { action_id: 't1' })
    expect(hoisted.emit).toHaveBeenCalledTimes(1)
  })
})
