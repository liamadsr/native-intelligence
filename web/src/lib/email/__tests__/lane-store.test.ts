/** The inbox sorted, and what the person changes about it (lane-store.ts), on an in-memory database. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

vi.mock('@/lib/workspace-member-emails', () => ({ listMemberEmails: vi.fn(async () => [{ userId: 'u', email: 'jordan@fernhill.example' }]) }))
const held = vi.hoisted(() => ({ rows: [] as Array<Record<string, unknown>> }))
vi.mock('../own-addresses', () => ({ ownMailAddresses: vi.fn(async () => new Set(['jordan@fernhill.example'])) }))
vi.mock('../held-threads', () => ({ heldThreadsFor: vi.fn(async () => held.rows) }))

import { waitingCount } from '../return-store'
import { alwaysInLane, readLaneThreads, readMailSettings, readSortedMail, writeMailSettings, writeThreadLane } from '../lane-store'

const NOW = Date.parse('2026-12-29T15:00:00Z')
const scope = { userId: 'u', workspaceId: 'w', accountIds: ['box'] }
type Row = Record<string, unknown>
const mail = (id: string, over: Row = {}): Row => ({
  id: `i-${id}`, user_id: 'u', workspace_id: 'w', account_id: 'box', provider_thread_id: id, provider_message_id: `${id}-1`, folder: 'inbox', from_email: `${id}@elsewhere.example`,
  last_message_at: '2026-12-29T09:00:00Z', auto_classified: 'personal', needs_reply: false, lane: null, lane_by: null, ask: null, ask_message_id: null, ...over,
})
let tables: Record<string, Row[]>
const db = () => memoryDb(tables)
beforeEach(() => {
  held.rows = []
  tables = { email_thread_index: [], mail_lane: [], mail_setting: [], email_auto_archive: [], company: [], contact: [] }
})

describe('readSortedMail', () => {
  it('puts each email in its lane, counts them, and says what has no line yet', async () => {
    tables.company = [{ id: 'c', workspace_id: 'w', domain: 'larkspur.example', is_workspace_company: false }]
    tables.email_thread_index = [
      mail('dana', { from_email: 'dana@larkspur.example', needs_reply: true, ask: 'Wants a call', ask_message_id: 'dana-1' }),
      mail('old-ask', { needs_reply: true, ask: 'Wants a call', ask_message_id: 'an-older-one' }),
      mail('sam', { from_email: 'sam@larkspur.example' }),
      mail('priya', { from_email: 'priya@fernhill.example' }),
      mail('news', { auto_classified: 'newsletter' }),
      mail('someone-elses', { user_id: 'other' }),
      mail('other-workspace', { workspace_id: 'w2' }),
      mail('archived', { folder: 'archive' }),
    ]
    held.rows = [{ provider_thread_id: 'sam', account_id: 'box', subject: 'Samples' }]
    const got = await readSortedMail(db(), scope, NOW)
    const by = Object.fromEntries(got.threads.map((t) => [t.provider_thread_id, t]))
    expect(Object.fromEntries(got.threads.map((t) => [t.provider_thread_id, t.lane]))).toEqual({ dana: 'needs', 'old-ask': 'needs', sam: 'needs', priya: 'team', news: 'other' })
    expect(by.dana.ask).toBe('Wants a call')
    // Whose lane it goes back to once it is answered; only in Needs you.
    expect([by.dana.home, by['old-ask'].home, by.news.home]).toEqual(['customers', 'other', undefined])
    expect(by['old-ask'].ask).toBeNull()
    expect(by.sam).toMatchObject({ held: true, held_subject: 'Samples' })
    expect(by.news.group).toBe('newsletters')
    expect(got.lanes.map((l) => [l.id, l.count])).toEqual([['needs', 3], ['customers', 0], ['team', 1], ['other', 1]])
    expect(got.unread_asks).toBe(2)
    // What the page has no use for stays on the server.
    expect(by.dana).not.toHaveProperty('ask_message_id')
  })

  it('keeps an email the person answered last with who they wrote to, by name', async () => {
    tables.company = [{ id: 'c', workspace_id: 'w', domain: 'larkspur.example', is_workspace_company: false }]
    tables.contact = [{ id: 'p', workspace_id: 'w', email: 'dana@larkspur.example', full_name: 'Dana Whitlock', company_id: 'c', merged_into_contact_id: null }]
    tables.email_thread_index = [mail('a', { from_email: 'jordan@fernhill.example', participant_emails: ['jordan@fernhill.example', 'dana@larkspur.example'] })]
    const [t] = (await readSortedMail(db(), scope, NOW)).threads
    expect(t).toMatchObject({ lane: 'customers', to: { name: 'Dana Whitlock', email: 'dana@larkspur.example' } })
    expect(t).not.toHaveProperty('participant_emails')
  })

  it('never puts what looks like phishing in Team or Customers', async () => {
    tables.email_thread_index = [mail('a', { from_email: 'priya@fernhill.example', trust: 'suspicious', trust_message_id: 'a-1' })]
    expect((await readSortedMail(db(), scope, NOW)).threads[0]).toMatchObject({ lane: 'other', group: 'junk' })
  })

  it('lists what went to Spam as junk for a month, and nothing else that is in Spam', async () => {
    const spam = { folder: 'spam', trust: 'suspicious', needs_reply: true }
    tables.email_thread_index = [
      mail('bank', { ...spam, trust_message_id: 'bank-1' }),
      mail('old', { ...spam, trust_message_id: 'old-1', last_message_at: '2026-11-20T09:00:00Z' }),
      mail('gmails-own', { folder: 'spam' }),
      mail('someone-elses', { ...spam, user_id: 'other' }),
    ]
    held.rows = [{ provider_thread_id: 'bank', account_id: 'box', subject: 'x' }]
    const { threads } = await readSortedMail(db(), scope, NOW)
    expect(threads.map((t) => t.provider_thread_id)).toEqual(['bank'])
    expect(threads[0]).toMatchObject({ lane: 'other', group: 'junk', folder: 'spam' })
  })

  it('lists the last day’s tidied mail under Everything else, until it is undone', async () => {
    tables.email_thread_index = [mail('receipt', { folder: 'archive', auto_classified: 'transactional', needs_reply: true })]
    tables.email_auto_archive = [{ id: 'b1', user_id: 'u', workspace_id: 'w', status: 'done', undone_at: null, updated_at: '2026-12-29T12:00:00Z', archived_ids: ['receipt'] }]
    const got = await readSortedMail(db(), scope, NOW)
    expect(got.threads).toHaveLength(1)
    expect(got.threads[0]).toMatchObject({ lane: 'other', group: 'updates', tidied: 'b1' })
    tables.email_auto_archive[0].undone_at = '2026-12-29T13:00:00Z'
    expect((await readSortedMail(db(), scope, NOW)).threads).toEqual([])
  })

  it('keeps a snoozed email out of every lane until it is back, and lists an unanswered one in Needs you with its follow-up', async () => {
    const back = (id: string, kind: string, until: string) => ({ user_id: 'u', account_id: 'box', provider_thread_id: id, kind, until, set_at: '2026-12-29T09:30:00Z', message_id: `${id}-1`, sooner: true })
    tables.email_thread_index = [
      mail('off', { needs_reply: true }), mail('due', {}),
      mail('late', { folder: 'archive', from_email: 'jordan@fernhill.example', participant_emails: ['ruth@calder.example'] }),
      mail('waits', { folder: 'archive', from_email: 'jordan@fernhill.example', participant_emails: ['amara@reyes.example'] }),
      mail('answered', { needs_reply: true, provider_message_id: 'answered-2', last_message_at: '2026-12-29T12:00:00Z' }),
    ]
    tables.mail_return = [back('off', 'snooze', '2026-12-31T13:00:00Z'), back('due', 'snooze', '2026-12-29T13:00:00Z'), back('late', 'follow_up', '2026-12-29T13:00:00Z'), back('waits', 'follow_up', '2026-12-31T13:00:00Z'), back('answered', 'follow_up', '2026-12-31T13:00:00Z')]
    held.rows = [{ provider_thread_id: 'late', account_id: 'box', subject: 's' }, { provider_thread_id: 'waits', account_id: 'box', subject: 's' }]
    const got = await readSortedMail(db(), scope, NOW)
    const by = Object.fromEntries(got.threads.map((t) => [t.provider_thread_id, t]))
    expect(Object.fromEntries(got.threads.map((t) => [t.provider_thread_id, [t.lane, t.back?.now]]))).toEqual({ off: ['snoozed', false], due: ['needs', true], late: ['needs', true], waits: ['snoozed', false], answered: ['needs', undefined] })
    expect(by.late.held).toBe(true)
    // Asked for longer: what was written waits too.
    expect(by.waits.held).toBeFalsy()
    expect(got.lanes[0].count).toBe(3)
  })

  it('counts what is snoozed as the list does, for the menu while Mail isn’t open', async () => {
    const back = (id: string, until: string, over: Row = {}) => ({ user_id: 'u', account_id: 'box', provider_thread_id: id, kind: 'snooze', until, set_at: '2026-12-29T09:30:00Z', message_id: `${id}-1`, sooner: true, ...over })
    const LATER = '2026-12-31T13:00:00Z'
    tables.email_thread_index = [mail('off'), mail('waits', { folder: 'archive' }), mail('due'), mail('binned', { folder: 'trash' }), mail('wrote', { provider_message_id: 'wrote-2', last_message_at: '2026-12-29T12:00:00Z' }), mail('elsewhere', { workspace_id: 'w2' })]
    tables.mail_return = [back('off', LATER), back('waits', LATER, { kind: 'follow_up' }), back('due', '2026-12-29T13:00:00Z'), back('binned', LATER), back('wrote', LATER), back('elsewhere', LATER), back('gone', LATER), back('off', LATER, { user_id: 'other' })]
    expect(await waitingCount(db(), scope, NOW)).toBe(2)
    expect((await readSortedMail(db(), scope, NOW)).threads.filter((t) => t.back && !t.back.now)).toHaveLength(2)
    expect(await waitingCount(db(), { ...scope, accountIds: ['another'] }, NOW)).toBe(0)
  })

  it('no mailbox: the lanes, empty', async () => {
    const got = await readSortedMail(db(), { ...scope, accountIds: [] }, NOW)
    expect(got.threads).toEqual([])
    expect(got.lanes).toHaveLength(4)
  })
})

describe('before migration 751', () => {
  it('leaves out the columns the database lacks and still lists the mail', async () => {
    const asked: string[] = []
    const rows = await readLaneThreads(async (columns) => {
      asked.push(columns)
      return columns.includes('lane') ? { data: null, error: { code: '42703', message: 'column email_thread_index.lane does not exist' } } : { data: [{ id: 'a' }], error: null }
    })
    expect(rows).toEqual([{ id: 'a' }])
    expect(asked).toHaveLength(2)
    expect(asked[1]).toContain('important_reason')
  })
  it('throws on any other failure', async () => {
    await expect(readLaneThreads(async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }))).rejects.toThrow(/timeout/)
  })
})

describe('settings', () => {
  it('are the defaults until one is changed', async () => {
    expect(await readMailSettings(db(), 'u')).toEqual({ tidy: true, junk: true, followup_days: 3 })
    expect(await writeMailSettings(db(), 'u', { tidy: false })).toMatchObject({ tidy: false })
    expect(tables.mail_setting).toHaveLength(1)
    expect(tables.mail_setting[0]).toMatchObject({ user_id: 'u' })
  })
})

describe('moving an email', () => {
  it('changes every workspace’s copy of the person’s own email, in that mailbox', async () => {
    tables.email_thread_index = [mail('t'), mail('t', { id: 'x', workspace_id: 'w2' }), mail('t', { id: 'y', user_id: 'other' }), mail('t', { id: 'z', account_id: 'box2' })]
    await writeThreadLane(db(), { userId: 'u', accountId: 'box', threadId: 't' }, { lane: 'team', by: 'person' })
    expect(tables.email_thread_index.map((r) => r.lane)).toEqual(['team', 'team', null, null])
  })
  it('the app leaves what the person put somewhere', async () => {
    tables.email_thread_index = [mail('t', { lane: 'team', lane_by: 'person' })]
    await writeThreadLane(db(), { userId: 'u', accountId: 'box', threadId: 't' }, { lane: 'customers', by: 'app' })
    expect(tables.email_thread_index[0].lane).toBe('team')
  })
  it('a sender is always in one lane only', async () => {
    tables.mail_lane = [{ id: 'own', user_id: 'u', kind: 'own', name: 'Suppliers', rule: 'x', people: ['dana@larkspur.example'], domains: [], position: 1 }]
    await alwaysInLane(db(), 'u', 'Dana@larkspur.example', 'team')
    expect(tables.mail_lane.map((r) => [r.kind, r.people])).toEqual([['own', []], ['team', ['dana@larkspur.example']]])
    await alwaysInLane(db(), 'u', 'dana@larkspur.example', null)
    expect(tables.mail_lane.every((r) => !(r.people as string[]).length)).toBe(true)
  })
})
