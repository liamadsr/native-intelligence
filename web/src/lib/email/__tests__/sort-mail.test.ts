/** Reading new mail for its line and its lane (sort-mail.ts): what is asked, what is believed, what is kept. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

vi.mock('@/lib/writing/review', () => ({ logRunUsage: vi.fn(async () => {}) }))
vi.mock('../held-threads', () => ({ heldThreadsFor: vi.fn(async () => []) }))
import { groundAsk, sortMail, worthSorting, SORT_PASS_MAX, type SortMailDeps } from '../sort-mail'
import type { LaneIndexRow } from '../lane-store'

const OWN = '11111111-1111-4111-8111-111111111111'
type Row = Record<string, unknown>
const mail = (id: string, over: Row = {}): Row => ({
  id: `i-${id}`, user_id: 'u', workspace_id: 'w', account_id: 'box', provider_thread_id: id, provider_message_id: `${id}-1`, folder: 'inbox', from_email: 'owen@marshprint.example',
  last_message_at: '2026-12-29T09:00:00Z', auto_classified: 'personal', needs_reply: true, lane: null, lane_by: null, ask: null, ask_message_id: null, ...over,
})
let tables: Record<string, Row[]>
let answer: (message: string) => unknown
const sent: string[] = []
const deps = (over: SortMailDeps = {}): SortMailDeps => ({
  readPaused: async () => 'active',
  blocked: async () => null,
  own: async () => new Set(['jordan@fernhill.example']),
  plan: async () => false,
  readThread: (async (_u: string, id: string) => ({ subject: 'Invoice 1042', messages: [{ messageId: `${id}-1`, isDraft: false, from: 'Owen <owen@marshprint.example>', bodyText: 'Please pay $1,850 by January 15.' }] })) as unknown as SortMailDeps['readThread'],
  run: (async (args: { message: string }) => {
    sent.push(args.message)
    return { object: answer(args.message) }
  }) as unknown as SortMailDeps['run'],
  ...over,
})
const run = (over?: SortMailDeps, args = {}) => sortMail(memoryDb(tables), { userId: 'u', workspaceId: 'w', ...args }, deps(over))
beforeEach(() => {
  sent.length = 0
  tables = { email_thread_index: [mail('a')], mail_lane: [] }
  answer = () => ({ emails: [{ n: 1, ask: 'Wants $1,850 by January 15', lane: null }] })
})

describe('groundAsk', () => {
  it('keeps a short line whose numbers are in the email', () => {
    expect(groundAsk('Wants $1,850 by January 15.', 'pay $1,850 by January 15th')).toBe('Wants $1,850 by January 15')
    expect(groundAsk('Wants the drop at 7 AM', 'at 7:00 please')).toBe('Wants the drop at 7 AM')
  })
  it('drops one with a number the email doesn’t have, a link, or too much of it', () => {
    expect(groundAsk('Wants $2,000', 'pay $1,850')).toBeNull()
    expect(groundAsk('Wants $18', 'pay $1,800')).toBeNull()
    expect(groundAsk('Wants $500', 'on the 5th')).toBeNull()
    expect(groundAsk('Go to https://pay.example', '')).toBeNull()
    expect(groundAsk('x'.repeat(91), '')).toBeNull()
    expect(groundAsk(null, '')).toBeNull()
  })
})

describe('sortMail', () => {
  it('keeps the line and which message it is about, and nothing of the email', async () => {
    expect(await run()).toEqual({ sorted: 1, left: 0 })
    expect(tables.email_thread_index[0]).toMatchObject({ ask: 'Wants $1,850 by January 15', ask_message_id: 'a-1', lane: null })
    expect(JSON.stringify(tables.email_thread_index)).not.toMatch(/Invoice 1042|Please pay/)
    // Once a message.
    expect(await run()).toEqual({ sorted: 0, left: 0 })
    expect(sent).toHaveLength(1)
  })
  it('takes a lane only when it is one of the person’s', async () => {
    tables.mail_lane = [{ id: OWN, user_id: 'u', kind: 'own', name: 'Suppliers', rule: 'Anyone we buy from', people: [], domains: [], position: 1 }]
    answer = () => ({ emails: [{ n: 1, ask: null, lane: 'made-up' }] })
    await run()
    expect(tables.email_thread_index[0].lane).toBeNull()
    tables.email_thread_index = [mail('b')]
    answer = () => ({ emails: [{ n: 1, ask: null, lane: OWN }] })
    await run()
    expect(tables.email_thread_index[0]).toMatchObject({ lane: OWN, lane_by: 'app' })
  })
  it('asks nothing while the agent is paused, the plan is used up, or the database has no place for the answer', async () => {
    expect(await run({ readPaused: (async () => 'paused') as unknown as SortMailDeps['readPaused'] })).toMatchObject({ skipped: 'paused' })
    expect(await run({ blocked: (async () => 'usage') as SortMailDeps['blocked'] })).toMatchObject({ skipped: 'usage' })
    delete tables.email_thread_index[0].ask_message_id
    expect(await run()).toMatchObject({ skipped: 'not_ready' })
    expect(sent).toEqual([])
  })
  it('skips a mailbox that hasn’t the newest message yet, and asks nothing when the person wrote last', async () => {
    const thread = (messageId: string, from: string) => (async () => ({ subject: 's', messages: [{ messageId, isDraft: false, from, bodyText: 'x' }] })) as unknown as SortMailDeps['readThread']
    expect(await run({ readThread: thread('older', 'owen@marshprint.example') })).toEqual({ sorted: 0, left: 0 })
    expect(tables.email_thread_index[0].ask_message_id).toBeNull()
    expect(await run({ readThread: thread('a-1', 'Jordan <jordan@fernhill.example>') })).toEqual({ sorted: 1, left: 0 })
    expect(tables.email_thread_index[0]).toMatchObject({ ask: null, ask_message_id: 'a-1' })
    expect(sent).toEqual([])
  })
  it('stops after a pass and says how many are left', async () => {
    tables.email_thread_index = Array.from({ length: SORT_PASS_MAX + 5 }, (_, i) => mail(`t${i}`))
    answer = (m) => ({ emails: [...m.matchAll(/^Email (\d+)$/gm)].map((x) => ({ n: Number(x[1]), ask: null, lane: null })) })
    expect(await run()).toEqual({ sorted: SORT_PASS_MAX, left: 5 })
    expect(sent).toHaveLength(3)
  })
  it('a failed call changes nothing and doesn’t throw', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await run({ run: (async () => { throw new Error('down') }) as unknown as SortMailDeps['run'] })).toEqual({ sorted: 0, left: 0 })
    expect(tables.email_thread_index[0].ask_message_id).toBeNull()
    warn.mockRestore()
  })
})

describe('worthSorting', () => {
  const t = (over: Row = {}) => mail('a', over) as unknown as LaneIndexRow
  const own = new Set(['jordan@fernhill.example'])
  it('not a receipt, unless the person described a lane', () => {
    const receipt = t({ needs_reply: false, auto_classified: 'transactional' })
    expect(worthSorting(receipt, [], own)).toBe(false)
    expect(worthSorting(receipt, [{ id: OWN, kind: 'own', name: 'S', rule: 'x', people: [], domains: [], position: 1 }], own)).toBe(true)
  })
  it('not their own message, not phishing, not outside the inbox', () => {
    expect(worthSorting(t(), [], own)).toBe(true)
    expect(worthSorting(t({ from_email: 'Jordan@fernhill.example' }), [], own)).toBe(false)
    expect(worthSorting(t({ trust: 'suspicious', trust_message_id: 'a-1' }), [], own)).toBe(false)
    expect(worthSorting(t({ folder: 'archive' }), [], own)).toBe(false)
  })
})
