/** Junk: to the mailbox's Spam when the person has it on, and back when they say it isn't. */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const h = vi.hoisted(() => ({ on: true }))
vi.mock('../mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
vi.mock('../thread-triage', () => ({ changeEmailThreads: vi.fn() }))
const { leftSpam, moveJunk, notJunk, saidNotJunk } = await import('../junk')

const T = { userId: 'u', workspaceId: 'w', threadId: 't' }
let tables: Record<string, Array<Record<string, unknown>>>
const db = () => memoryDb(tables)
const change = vi.fn()
beforeEach(() => {
  h.on = true
  change.mockReset().mockResolvedValue([{ status: 'changed' }])
  const row = { user_id: 'u', account_id: 'box', provider_thread_id: 't', provider_message_id: 'm2', trust: 'suspicious', trust_message_id: 'm2' }
  tables = { mail_setting: [], email_thread_index: [{ id: '1', workspace_id: 'w', ...row }, { id: '2', workspace_id: 'w2', ...row }, { id: '3', workspace_id: 'w', ...row, user_id: 'other' }] }
})

const M = { ...T, messageId: 'm2' }
it('goes to Spam when the judged message is all there is and isn’t starred, and not with the setting or Mail lanes off', async () => {
  expect(await moveJunk(db(), { ...T, messageId: null }, { change })).toBe(false)
  expect(await moveJunk(db(), M, { change })).toBe(true)
  expect(change).toHaveBeenCalledWith('u', 'w', ['t'], { spam: true }, { skipStarred: true, onlyMessage: 'm2' })
  tables.mail_setting = [{ user_id: 'u', tidy: true, junk: false, followup_days: 3, keep_open: false }]
  expect(await moveJunk(db(), M, { change })).toBe(false)
  tables.mail_setting = []
  h.on = false
  expect(await moveJunk(db(), M, { change })).toBe(false)
  expect(change).toHaveBeenCalledTimes(1)
})

it('not junk: back, unmarked on every copy, and never marked again for this message', async () => {
  expect(await notJunk(db(), T, { change })).toEqual({ ok: true })
  expect(change).toHaveBeenCalledWith('u', 'w', ['t'], { spam: false })
  const [a, b, other] = tables.email_thread_index
  for (const r of [a, b]) {
    expect(r).toMatchObject({ trust: null, trust_message_id: 'm2', needs_reply: true })
    expect(saidNotJunk(r, 'm2')).toBe(true)
    expect(saidNotJunk(r, 'm3')).toBe(false)
  }
  expect(other.trust).toBe('suspicious')
})

it('a mailbox that refuses keeps the mark', async () => {
  change.mockResolvedValue([{ status: 'failed', error: 'Gmail is busy right now.' }])
  expect(await notJunk(db(), T, { change })).toEqual({ ok: false, error: 'Gmail is busy right now.' })
  expect(tables.email_thread_index[0].trust).toBe('suspicious')
  expect(await notJunk(db(), { ...T, threadId: 'x' }, { change })).toEqual({ ok: false })
})

describe('back in the inbox at the mailbox', () => {
  const at = '2026-12-29T10:00:00.000Z'
  const later = '2026-12-29T10:05:00.000Z'
  const thread = { userId: 'u', accountId: 'box', threadId: 't' }
  const row = () => tables.email_thread_index[0]
  beforeEach(() => {
    for (const r of tables.email_thread_index) Object.assign(r, { folder: 'spam', synced_at: at, last_message_at: at, needs_reply: false, auto_classified: 'personal', local_archived_at: at, local_archived_history_id: '50' })
  })

  it('the same message alone: the person’s "not junk", on every copy', async () => {
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm2-back', at }, inInbox: () => true })
    for (const r of tables.email_thread_index.slice(0, 2)) expect(r).toMatchObject({ folder: 'inbox', local_archived_at: null, trust: null, trust_message_id: 'm2-back', needs_reply: true })
    expect(saidNotJunk(row(), 'm2-back')).toBe(true)
    expect(tables.email_thread_index[2].folder).toBe('spam')
  })

  it('a newer message left alone in the thread is not the one that was judged', async () => {
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm3', at: later }, inInbox: () => true })
    expect(row()).toMatchObject({ folder: 'inbox', trust: 'suspicious', trust_message_id: 'm2', needs_reply: false })
  })

  it('a new message with it: back in the inbox, and judged on its own', async () => {
    await leftSpam(db(), thread, { fetchedAt: later, only: null, inInbox: () => true })
    expect(row()).toMatchObject({ folder: 'inbox', trust: 'suspicious', trust_message_id: 'm2' })
  })

  it('stays when it isn’t there, when the read is older than the move, or when Gmail’s answer is', async () => {
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm2', at }, inInbox: () => false })
    await leftSpam(db(), thread, { fetchedAt: '2026-12-29T09:59:00.000Z', only: { id: 'm2', at }, inInbox: () => true })
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm2', at }, inInbox: () => true, evidence: { historyId: '50', newestMessageAt: null } })
    expect(row()).toMatchObject({ folder: 'spam', trust: 'suspicious' })
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm2', at }, inInbox: () => true, evidence: { historyId: '51', newestMessageAt: null } })
    expect(row()).toMatchObject({ folder: 'inbox', trust: null })
  })

  it('asks where it is only when the index has it in Spam', async () => {
    for (const r of tables.email_thread_index) r.folder = 'inbox'
    const inInbox = vi.fn(() => true)
    await leftSpam(db(), thread, { fetchedAt: later, only: { id: 'm2', at }, inInbox })
    expect(inInbox).not.toHaveBeenCalled()
  })
})
