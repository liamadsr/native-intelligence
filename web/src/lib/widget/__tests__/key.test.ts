/**
 * The widget's key (src/lib/widget/key.ts): issued once and kept as a hash,
 * one per install, good for 90 days, and dead the moment the person leaves
 * the workspace. A failed read is an error, never a bad key.
 */
import { describe, expect, it } from 'vitest'
import { hashWidgetKey, issueWidgetKey, resolveWidgetKey, revokeWidgetKey, saveWidgetPushToken, widgetKeyOf, widgetPushToken, WIDGET_KEY_DAYS } from '../key'
import { fakeDb } from './fake-db'

const NOW = Date.parse('2027-01-01T12:00:00.000Z')
const DAY = 24 * 60 * 60_000
const INSTALL = '11111111-1111-4111-8111-111111111111'
const ANA = { installId: INSTALL, userId: 'ana', workspaceId: 'w1', bundleId: 'com.example.app', environment: 'production' as const, now: NOW }
const members = () => [
  { id: 'm-ana', user_id: 'ana', workspace_id: 'w1', display_name: 'Ana Ruiz', time_zone: 'America/New_York' },
  { id: 'm-ana-2', user_id: 'ana', workspace_id: 'w2', display_name: 'Ana Ruiz', time_zone: null },
  { id: 'm-ben', user_id: 'ben', workspace_id: 'w1', display_name: 'Ben Okafor', time_zone: null },
]

describe('issuing', () => {
  it('answers a random key, keeps only its hash, and ends in 90 days', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const a = await issueWidgetKey(db.client, ANA)
    const b = await issueWidgetKey(db.client, { ...ANA, installId: '22222222-2222-4222-8222-222222222222' })
    expect(a.key).toMatch(/^niw_[A-Za-z0-9_-]{43}$/)
    expect(a.key).not.toBe(b.key)
    expect(Date.parse(a.expiresAt)).toBe(NOW + WIDGET_KEY_DAYS * DAY)
    expect(JSON.stringify(db.tables.widget_key)).not.toContain(a.key)
    expect(db.tables.widget_key[0].key_hash).toBe(hashWidgetKey(a.key))
  })

  it('again for the same install replaces the key and keeps its push token and the push it is owed', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const first = await issueWidgetKey(db.client, ANA)
    Object.assign(db.tables.widget_key[0], { push_token: 'a'.repeat(64), push_due: true })
    const second = await issueWidgetKey(db.client, { ...ANA, workspaceId: 'w2' })
    expect(db.tables.widget_key).toHaveLength(1)
    expect(await resolveWidgetKey(db.client, first.key, NOW)).toBeNull()
    expect(await resolveWidgetKey(db.client, second.key, NOW)).toMatchObject({ userId: 'ana', workspaceId: 'w2', memberId: 'm-ana-2' })
    expect(db.tables.widget_key[0]).toMatchObject({ push_token: 'a'.repeat(64), push_due: true })
  })

  it('by another person on the same phone ends the first one’s key, token and all', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const ana = await issueWidgetKey(db.client, ANA)
    db.tables.widget_key[0].push_token = 'a'.repeat(64)
    const ben = await issueWidgetKey(db.client, { ...ANA, userId: 'ben' })
    expect(await resolveWidgetKey(db.client, ana.key, NOW)).toBeNull()
    expect(await resolveWidgetKey(db.client, ben.key, NOW)).toMatchObject({ userId: 'ben', memberId: 'm-ben' })
    expect(db.tables.widget_key[0].push_token).toBeNull()
  })

  it('clears the person’s own keys that ran out, nobody else’s', async () => {
    const old = (user_id: string, n: number) => ({ id: `old-${n}`, install_id: `i${n}`, user_id, workspace_id: 'w1', key_hash: `h${n}`, expires_at: new Date(NOW - DAY).toISOString() })
    const db = fakeDb({ widget_key: [old('ana', 1), old('ben', 2)], member: members() })
    await issueWidgetKey(db.client, ANA)
    expect(db.tables.widget_key.map((r) => r.user_id)).toEqual(['ben', 'ana'])
  })
})

describe('a request’s key', () => {
  it('speaks for its person in its workspace', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const { key } = await issueWidgetKey(db.client, ANA)
    expect(await resolveWidgetKey(db.client, key, NOW)).toMatchObject({ userId: 'ana', workspaceId: 'w1', memberId: 'm-ana', memberName: 'Ana Ruiz', timeZone: 'America/New_York' })
  })

  it('is refused when unknown, past its time, or taken back', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const { key } = await issueWidgetKey(db.client, ANA)
    expect(await resolveWidgetKey(db.client, `niw_${'x'.repeat(43)}`, NOW)).toBeNull()
    expect(await resolveWidgetKey(db.client, key, NOW + WIDGET_KEY_DAYS * DAY)).toBeNull()
    expect(await revokeWidgetKey(db.client, key, NOW)).toBe(true)
    expect(await resolveWidgetKey(db.client, key, NOW)).toBeNull()
    expect(await revokeWidgetKey(db.client, key, NOW)).toBe(false)
  })

  it('is refused once the person is out of that workspace, whatever else they belong to', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const { key } = await issueWidgetKey(db.client, ANA)
    db.tables.member = db.tables.member.filter((m) => m.id !== 'm-ana')
    expect(await resolveWidgetKey(db.client, key, NOW)).toBeNull()
  })

  it('a database that can’t answer is an error, not a bad key', async () => {
    const db = fakeDb({ widget_key: [], member: members() })
    const { key } = await issueWidgetKey(db.client, ANA)
    db.broken.add('member')
    await expect(resolveWidgetKey(db.client, key, NOW)).rejects.toThrow()
  })

  it('is read from a Bearer header of its own shape only', () => {
    const key = `niw_${'A'.repeat(43)}`
    expect(widgetKeyOf(`Bearer ${key}`)).toBe(key)
    for (const bad of [null, '', key, `Basic ${key}`, 'Bearer eyJhbGciOi.x.y', `Bearer nid_${'A'.repeat(43)}`, `Bearer ${key}A`, `Bearer ${key} x`]) expect(widgetKeyOf(bad)).toBeNull()
  })
})

describe('the push token', () => {
  it('is hex, kept in lower case', () => {
    expect(widgetPushToken('AB'.repeat(32))).toBe('ab'.repeat(32))
    for (const bad of [null, 7, '', 'xyz', 'ab', 'a'.repeat(201)]) expect(widgetPushToken(bad)).toBeNull()
  })

  it('is on one key at a time: an app installed again takes it over', async () => {
    const token = 'a'.repeat(64)
    const db = fakeDb({ widget_key: [{ id: 'k1', push_token: token, push_due: true }, { id: 'k2', push_token: null, push_due: false }, { id: 'k3', push_token: 'b'.repeat(64) }] })
    await saveWidgetPushToken(db.client, 'k2', token)
    expect(db.tables.widget_key.map((r) => r.push_token)).toEqual([null, token, 'b'.repeat(64)])
    await saveWidgetPushToken(db.client, 'k2', null)
    expect(db.tables.widget_key.map((r) => r.push_token)).toEqual([null, null, 'b'.repeat(64)])
  })
})
