/** The words of important mail, the person's rules, and the open email's menu (../important.ts, ../important-store.ts). */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { makeFakeSupabase, type FakeSupabase } from '@/lib/work/__tests__/fake-supabase'
import { agentEventKey } from '@/lib/agent-events/types'
import { incomingAfter, incomingMenu, ruleSubject, type ThreadIncoming } from '../important'
import { clearImportantOnReply, incomingRules, isPre745Error, ruleFor, threadIncoming, writeImportant, writeRule } from '../important-store'

const BANK = { email: 'alerts@harborline.example', name: 'Harborline Bank' }
const alert: ThreadIncoming = { reason: 'security', kind: 'account_or_security', sender: BANK, rule: null }

describe('the menu', () => {
  it('in Incoming: why, take this one out, never this kind from this sender', () => {
    expect(incomingMenu(alert)).toEqual({
      title: 'Why it’s here',
      why: 'It’s about a sign-in or a change to your account that you may not have made.',
      ask: 'Not important?',
      one: { action: 'take_out', label: 'Take this one out of Incoming' },
      rule: { action: 'never', label: 'Never show security alerts from Harborline Bank' },
    })
  })

  it('only in Mail: what it looks like, show this one, always this kind from this sender', () => {
    expect(incomingMenu({ reason: null, kind: 'delivery', sender: { email: 'post@tilden.example', name: 'Tilden Books' }, rule: null })).toEqual({
      title: 'Why it’s only in Mail',
      why: 'It looks like a delivery update that can wait.',
      ask: 'Want it in Incoming?',
      one: { action: 'show', label: 'Show this one in Incoming' },
      rule: { action: 'always', label: 'Always show delivery updates from Tilden Books' },
    })
  })

  it('says “anything from” when the kind isn’t known, claims nothing it doesn’t know, and names what the person chose', () => {
    const unknown: ThreadIncoming = { reason: null, kind: null, sender: BANK, rule: null }
    expect(incomingMenu(unknown).rule!.label).toBe('Always show anything from Harborline Bank')
    expect(incomingMenu(unknown, 'personal').why).toBe('It wasn’t marked as important.')
    expect(incomingMenu(unknown, 'newsletter').why).toBe('It looks like a newsletter that can wait.')
    expect(incomingMenu({ ...alert, reason: null, rule: 'never' }).why).toBe('You chose never to show security alerts from Harborline Bank.')
    expect(incomingMenu({ ...unknown, sender: null }).rule).toBeNull()
    expect(ruleSubject({ kind: null, sender: { email: 'a@b.example', name: 'x'.repeat(60) } }).length).toBeLessThan(60)
  })

  it('follows each choice; a reason Jev gave stays when the person always wants the kind', () => {
    expect(incomingAfter(alert, 'take_out')).toMatchObject({ reason: null, rule: null })
    expect(incomingAfter(alert, 'never')).toMatchObject({ reason: null, rule: 'never' })
    expect(incomingAfter({ ...alert, reason: null }, 'show')).toMatchObject({ reason: 'other', rule: null })
    expect(incomingAfter(alert, 'always')).toMatchObject({ reason: 'security', rule: 'always' })
  })
})

describe('kept', () => {
  let db: FakeSupabase
  const copy = (over: Record<string, unknown> = {}) => ({
    id: 'i1', user_id: 'u', workspace_id: 'ws', account_id: 'acct', provider_thread_id: 't1', provider_message_id: 'm1', folder: 'inbox',
    important_reason: null, important_message_id: null, important_at: null, ...over,
  })
  const ref = { userId: 'u', accountId: 'acct', threadId: 't1' }
  const mark = { reason: 'plans' as const, messageId: 'm1', at: '2026-12-28T10:00:00.000Z' }
  beforeEach(() => {
    db = makeFakeSupabase()
  })

  it('writes every workspace’s copy, never another person’s or another mailbox’s, and only while the message read is the newest', async () => {
    db.seed('email_thread_index', [copy(), copy({ id: 'i2', workspace_id: 'ws2' }), copy({ id: 'i3', user_id: 'x' }), copy({ id: 'i4', account_id: 'other' })])
    expect(await writeImportant(db as never, ref, 'm1', mark)).toBe(2)
    expect(db.rows('email_thread_index').map((r) => r.important_reason)).toEqual(['plans', 'plans', null, null])
    expect(await writeImportant(db as never, ref, 'm0', null)).toBe(0)
    expect(await writeImportant(db as never, ref, 'm1', null)).toBe(2)
    expect(db.rows('email_thread_index')[0]).toMatchObject({ important_reason: null, important_message_id: null, important_at: null })
  })

  it('a reply empties it, whatever its newest message', async () => {
    db.seed('email_thread_index', [copy({ provider_message_id: 'm2', important_reason: 'waiting' })])
    await clearImportantOnReply(db as never, { userId: 'u', threadId: 't1' })
    expect(db.rows('email_thread_index')[0].important_reason).toBeNull()
  })

  it('the last thing the person said wins, about the kind or about anything from the sender', () => {
    const rule = (kind: 'any' | 'delivery', show: 'always' | 'never', updatedAt: string) => ({ sender: BANK.email, kind, show, updatedAt })
    const early = '2026-12-01T00:00:00Z'
    const late = '2026-12-02T00:00:00Z'
    expect(ruleFor([rule('any', 'never', early), rule('delivery', 'always', late)], 'delivery')).toBe('always')
    expect(ruleFor([rule('any', 'never', late), rule('delivery', 'always', early)], 'delivery')).toBe('never')
    expect(ruleFor([rule('delivery', 'always', late)], 'meeting')).toBeNull()
    expect(ruleFor([rule('delivery', 'always', late)], null)).toBeNull()
    expect(ruleFor(undefined, 'delivery')).toBeNull()
  })

  it('keeps one rule per sender and kind, for its owner, and drops it', async () => {
    await writeRule(db as never, 'u', { sender: BANK.email, kind: 'any', show: 'never' })
    await writeRule(db as never, 'x', { sender: BANK.email, kind: 'any', show: 'always' })
    expect((await incomingRules(db as never, 'u', [BANK.email.toUpperCase(), null])).get(BANK.email)?.map((r) => r.show)).toEqual(['never'])
    await writeRule(db as never, 'u', { sender: BANK.email, kind: 'any', show: null })
    expect((await incomingRules(db as never, 'u', [BANK.email])).size).toBe(0)
  })

  it('the open email: its reason, what Jev said its newest message is, and the rule', async () => {
    db.seed('agent_event', [{ id: 1, user_id: 'u', kind: 'email.arrived', ref_id: 't1', dedupe_key: agentEventKey.emailArrived('acct', 't1', 'm1'), facts: { emailKind: 'account_or_security' } }])
    await writeRule(db as never, 'u', { sender: BANK.email, kind: 'account_or_security', show: 'always' })
    expect(await threadIncoming(db as never, copy({ important_reason: 'security' }), BANK)).toEqual({ ...alert, rule: 'always' })
    // Another message since: its kind isn't known.
    expect(await threadIncoming(db as never, copy({ provider_message_id: 'm2' }), { ...BANK, name: null })).toEqual({ reason: null, kind: null, sender: { ...BANK, name: BANK.email }, rule: null })
  })

  it('a week after it came, one that was opened is only in Mail; one still unread when opened was in Incoming', async () => {
    const old = { important_reason: 'security', important_at: new Date(Date.now() - 8 * 86_400_000).toISOString() }
    expect((await threadIncoming(db as never, copy({ ...old, is_unread: false }), BANK))?.reason).toBeNull()
    expect((await threadIncoming(db as never, copy({ ...old, is_unread: true }), BANK))?.reason).toBe('security')
  })

  it('no menu for mail that can’t be in Incoming, or before the migration', async () => {
    expect(await threadIncoming(db as never, copy({ folder: 'archive' }), BANK)).toBeNull()
    expect(await threadIncoming(db as never, copy({ last_message_at: '2026-12-01T00:00:00Z', local_archived_at: '2026-12-02T00:00:00Z' }), BANK)).toBeNull()
    const { important_reason: _r, ...old } = copy()
    expect(await threadIncoming(db as never, old, BANK)).toBeNull()
    expect(await threadIncoming(db as never, null, BANK)).toBeNull()
    expect(isPre745Error({ code: '42703', message: 'column email_thread_index.important_reason does not exist' })).toBe(true)
    expect(isPre745Error({ code: 'PGRST205', message: "Could not find the table 'public.email_incoming_rule'" })).toBe(true)
    expect(isPre745Error({ code: '42501', message: 'permission denied' })).toBe(false)
  })

  it('a failed read of the rules knows none, and never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect((await incomingRules({ from: () => { throw new Error('down') } } as never, 'u', [BANK.email])).size).toBe(0)
    warn.mockRestore()
  })
})
