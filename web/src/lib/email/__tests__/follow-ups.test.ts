/** Emails that come back, kept (return-store.ts), and the follow-up written once when nobody answered (follow-ups.ts). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const h = vi.hoisted(() => ({ on: true }))
vi.mock('../mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn() } }))
vi.mock('@/lib/crm/email-drafts', () => ({ generateEmailDrafts: vi.fn() }))
vi.mock('@/lib/work/agent-paused', () => ({ readAgentPausedState: vi.fn() }))
vi.mock('../arrival-drafts', () => ({ draftingBlocked: vi.fn() }))
vi.mock('../step-store', () => ({ dropOldSteps: vi.fn() }))
vi.mock('../own-addresses', () => ({ ownMailAddresses: async () => new Set(['jordan@fernhill.example']) }))
import { runFollowUpPass, writeFollowUp } from '../follow-ups'
import { clearReturnOnDone, followUpAfterSend, readReturns, snoozedNow } from '../return-store'

type Row = Record<string, unknown>
const NOW = new Date('2026-12-31T15:00:00Z')
let tables: Record<string, Row[]>
const db = () => memoryDb(tables)
const row = (thread: string, over: Row = {}): Row => ({ user_id: 'u', account_id: 'box', provider_thread_id: thread, kind: 'follow_up', until: '2026-12-31T13:00:00Z', set_at: '2026-12-28T13:00:00Z', message_id: `${thread}-1`, sooner: true, drafted_at: null, ...over })
const mail = (thread: string, over: Row = {}): Row => ({ user_id: 'u', workspace_id: 'w', account_id: 'box', provider_thread_id: thread, provider_message_id: `${thread}-1`, from_email: 'jordan@fernhill.example', last_message_at: '2026-12-28T13:00:00Z', ...over })
beforeEach(() => {
  h.on = true
  tables = { mail_return: [], email_thread_index: [], connected_account: [{ id: 'box', user_id: 'u', capability: 'email' }, { id: 'theirs', user_id: 'other', capability: 'email' }] }
})

describe('the clock’s pass', () => {
  it('hands on each follow-up that is due, once', async () => {
    tables.mail_return = [row('a'), row('later', { until: '2027-01-02T13:00:00Z' }), row('snoozed', { kind: 'snooze' }), row('done', { drafted_at: '2026-12-31T13:01:00Z' })]
    const send = vi.fn(async () => {})
    expect(await runFollowUpPass(db(), NOW, send)).toEqual({ due: 1 })
    expect(send).toHaveBeenCalledWith([{ name: 'email/follow-up.due', data: { userId: 'u', accountId: 'box', threadId: 'a' } }])
    expect(await runFollowUpPass(db(), NOW, send)).toEqual({ due: 0 })
    expect(send).toHaveBeenCalledTimes(1)
  })
  it('takes them again when they couldn’t be handed on', async () => {
    tables.mail_return = [row('a')]
    vi.spyOn(console, 'error').mockImplementation(() => {})
    expect(await runFollowUpPass(db(), NOW, async () => Promise.reject(new Error('down')))).toEqual({ due: 0 })
    expect(tables.mail_return[0].drafted_at).toBeNull()
  })
  it('does nothing while the new Mail is off', async () => {
    h.on = false
    tables.mail_return = [row('a')]
    const send = vi.fn()
    expect(await runFollowUpPass(db(), NOW, send)).toEqual({ due: 0 })
    expect(send).not.toHaveBeenCalled()
  })
})

describe('writeFollowUp', () => {
  const draft = vi.fn(async () => ({ count: 1 }))
  const deps = (over = {}) => ({ paused: async () => 'active', blocked: async () => null, draft, ...over }) as never
  const write = (over = {}) => writeFollowUp(db(), { userId: 'u', accountId: 'box', threadId: 'a' }, deps(over))
  beforeEach(() => {
    draft.mockClear()
    vi.useFakeTimers({ now: NOW })
    return () => vi.useRealTimers()
  })
  it('drafts one, as a follow-up', async () => {
    tables.mail_return = [row('a')]
    tables.email_thread_index = [mail('a')]
    expect(await write()).toBe('written')
    expect(draft).toHaveBeenCalledWith('u', 'w', expect.objectContaining({ thread_ids: ['a'], followUp: true, max_drafts: 1 }))
    draft.mockResolvedValueOnce({ count: 0 })
    expect(await write()).toBe('not_written')
  })
  it.each([
    ['they answered', () => (tables.email_thread_index = [mail('a', { from_email: 'dana@larkspur.example', provider_message_id: 'a-2', last_message_at: '2026-12-30T10:00:00Z' })])],
    ['the person stopped waiting', () => (tables.mail_return = [])],
    ['it was put off again', () => (tables.mail_return = [row('a', { until: '2027-01-03T13:00:00Z' })])],
    ['the email is gone', () => (tables.email_thread_index = [])],
  ])('writes nothing when %s', async (_why, change) => {
    tables.mail_return = [row('a')]
    tables.email_thread_index = [mail('a')]
    change()
    expect(await write()).toBe('answered')
    expect(draft).not.toHaveBeenCalled()
  })
  it('writes nothing while the agent is paused, or may not draft', async () => {
    tables.mail_return = [row('a')]
    tables.email_thread_index = [mail('a')]
    expect(await write({ paused: async () => 'paused' })).toBe('held_back')
    expect(await write({ paused: async () => Promise.reject(new Error('x')) })).toBe('held_back')
    expect(await write({ blocked: async () => 'budget' })).toBe('held_back')
    expect(draft).not.toHaveBeenCalled()
  })
})

describe('what is kept', () => {
  const request = { kind: 'follow_up' as const, until: '2027-01-03T13:00:00Z' }
  it('a send’s wait, in the mailbox the thread is in, and never in someone else’s', async () => {
    tables.email_thread_index = [mail('a')]
    expect(await followUpAfterSend(db(), { userId: 'u', threadId: 'a', messageId: 'a-9', request })).toBe(true)
    expect(tables.mail_return).toMatchObject([{ user_id: 'u', account_id: 'box', provider_thread_id: 'a', kind: 'follow_up', message_id: 'a-9', drafted_at: null }])
    expect(await followUpAfterSend(db(), { userId: 'u', threadId: 'a', accountId: 'theirs', request })).toBe(false)
    expect(await followUpAfterSend(db(), { userId: 'u', threadId: 'a', request: null })).toBe(false)
    h.on = false
    expect(await followUpAfterSend(db(), { userId: 'u', threadId: 'a', request })).toBe(false)
  })
  it('Done ends a snooze and what is back, and keeps a wait that isn’t due', async () => {
    const soon = '2027-01-05T13:00:00Z'
    tables.mail_return = [row('a', { until: soon }), row('b', { kind: 'snooze', until: soon }), row('c')]
    for (const t of ['a', 'b', 'c']) await clearReturnOnDone(db(), 'u', t, NOW.getTime())
    expect(tables.mail_return.map((r) => r.provider_thread_id)).toEqual(['a'])
  })
  it('names the emails that are snoozed now', async () => {
    const until = '2027-01-05T13:00:00Z'
    tables.mail_return = [row('a', { kind: 'snooze', until }), row('b', { kind: 'snooze', until }), row('c', { until }), row('d', { user_id: 'other', kind: 'snooze', until })]
    const threads = [mail('a', { from_email: 'dana@larkspur.example' }), mail('b', { from_email: 'dana@larkspur.example', provider_message_id: 'b-2', last_message_at: '2026-12-30T10:00:00Z' }), mail('c'), mail('d')]
    expect([...(await snoozedNow('u', threads as never, NOW.getTime(), db()))]).toEqual(['box:a'])
  })
  it('before the migration, nothing comes back and nothing breaks', async () => {
    const none = { from: () => ({ select: () => ({ eq: () => ({ order: () => ({ limit: async () => ({ data: null, error: { code: 'PGRST205', message: "Could not find the table 'public.mail_return'" } }) }) }) }) }) }
    expect((await readReturns(none as never, 'u')).size).toBe(0)
  })
})
