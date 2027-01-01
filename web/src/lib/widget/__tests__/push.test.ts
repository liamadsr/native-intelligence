/**
 * Telling the widget to read again (src/lib/widget/push.ts): many changes are
 * one push, a phone gets one every five minutes at most, and the last change
 * always gets there.
 */
import { describe, expect, it, vi } from 'vitest'
import type { ApnsConfig, ApnsResult } from '@/lib/push/apns'
import { sweepWidgetPushes, WIDGET_CHANGES_READ, WIDGET_PUSH_GAP_MS, type WidgetPushDeps } from '../push'
import { fakeDb, type Row } from './fake-db'

const CONFIG: ApnsConfig = { keyId: 'K', teamId: 'T', privateKey: 'pem', bundleId: 'com.example.app' }
const START = Date.parse('2027-01-01T12:00:00.000Z')
const MINUTE = 60_000
const token = (c: string) => c.repeat(64)
const key = (id: string, over: Row = {}): Row => ({
  id, user_id: 'ana', workspace_id: 'w1', bundle_id: 'com.example.app', environment: 'production', expires_at: new Date(START + 90 * 24 * 60 * MINUTE).toISOString(), push_token: token('a'), push_due: false, pushed_at: null, ...over,
})

function setup(keys: Row[], answers: ApnsResult[] = []) {
  const db = fakeDb({ widget_key: keys, widget_change: [] })
  let now = START
  let id = 0
  const send = vi.fn<WidgetPushDeps['send']>(async () => answers.shift() ?? { ok: true, apnsId: null })
  const deps: WidgetPushDeps = { config: CONFIG, now: () => now, send }
  return {
    db,
    deps,
    send,
    change: (user_id = 'ana', workspace_id = 'w1') => void db.tables.widget_change.push({ id: ++id, user_id, workspace_id }),
    after: (ms: number) => void (now += ms),
    sweep: () => sweepWidgetPushes(db.client, deps),
  }
}

describe('coalescing', () => {
  it('many changes are one push, and the rows are gone', async () => {
    const t = setup([key('k1')])
    for (let i = 0; i < 12; i++) t.change()
    expect(await t.sweep()).toEqual({ changes: 12, sent: 1, gone: 0, failed: 0 })
    expect(t.send).toHaveBeenCalledWith(CONFIG, { token: token('a'), environment: 'production' })
    expect(t.db.tables.widget_change).toEqual([])
    expect(await t.sweep()).toMatchObject({ changes: 0, sent: 0 })
  })

  it('a change soon after a push waits its turn, and is not lost', async () => {
    const t = setup([key('k1')])
    t.change()
    await t.sweep()
    t.after(MINUTE)
    t.change()
    for (let m = 1; m < WIDGET_PUSH_GAP_MS / MINUTE; m++) {
      expect((await t.sweep()).sent).toBe(0)
      t.after(MINUTE)
    }
    expect((await t.sweep()).sent).toBe(1)
    t.after(WIDGET_PUSH_GAP_MS)
    expect((await t.sweep()).sent).toBe(0)
  })

  it('a change written while it pushes is for the next one', async () => {
    const t = setup([key('k1')])
    t.change()
    t.send.mockImplementationOnce(async () => {
      t.change()
      return { ok: true, apnsId: null }
    })
    await t.sweep()
    expect(t.db.tables.widget_change).toHaveLength(1)
    t.after(WIDGET_PUSH_GAP_MS)
    expect((await t.sweep()).sent).toBe(1)
  })

  it('more changes than one read holds are all taken', async () => {
    const t = setup([key('k1'), key('k2', { user_id: 'ben', push_token: token('b') })])
    for (let i = 0; i < WIDGET_CHANGES_READ; i++) t.change()
    t.change('ben')
    expect(await t.sweep()).toMatchObject({ changes: WIDGET_CHANGES_READ + 1, sent: 2 })
  })

  it('reaches every phone of that person in that workspace, and nobody else’s', async () => {
    const t = setup([
      key('k1'),
      key('k2', { push_token: token('b'), environment: 'sandbox' }),
      key('other workspace', { workspace_id: 'w2', push_token: token('c') }),
      key('ben', { user_id: 'ben', push_token: token('d') }),
      key('no token', { push_token: null }),
      key('ran out', { push_token: token('e'), expires_at: new Date(START - 1).toISOString() }),
      key('another app', { push_token: token('f'), bundle_id: 'com.example.other' }),
    ])
    t.change()
    await t.sweep()
    expect(t.send.mock.calls.map(([, input]) => input)).toEqual([
      { token: token('a'), environment: 'production' },
      { token: token('b'), environment: 'sandbox' },
    ])
  })
})

describe('what Apple answers', () => {
  it('gone: the token is dropped and never tried again', async () => {
    const t = setup([key('k1')], [{ ok: false, gone: true, status: 410, reason: 'Unregistered' }])
    t.change()
    expect(await t.sweep()).toMatchObject({ gone: 1 })
    expect(t.db.tables.widget_key[0]).toMatchObject({ push_token: null, push_due: false })
    t.change()
    t.after(WIDGET_PUSH_GAP_MS)
    await t.sweep()
    expect(t.send).toHaveBeenCalledTimes(1)
  })

  it('gone, but the phone gave a new token meanwhile: the new one stays', async () => {
    const t = setup([key('k1')])
    t.change()
    t.send.mockImplementationOnce(async () => {
      t.db.tables.widget_key[0].push_token = token('9')
      return { ok: false, gone: true, status: 410, reason: 'Unregistered' }
    })
    await t.sweep()
    expect(t.db.tables.widget_key[0].push_token).toBe(token('9'))
  })

  it('a failure is tried again after the gap', async () => {
    const t = setup([key('k1')], [{ ok: false, gone: false, status: 503, reason: 'ServiceUnavailable' }])
    t.change()
    expect(await t.sweep()).toMatchObject({ failed: 1 })
    t.after(MINUTE)
    expect(await t.sweep()).toMatchObject({ sent: 0, failed: 0 })
    t.after(WIDGET_PUSH_GAP_MS)
    expect(await t.sweep()).toMatchObject({ sent: 1 })
  })
})

it('without the APNs settings nothing is sent and the rows don’t pile up', async () => {
  const t = setup([key('k1')])
  t.change()
  t.deps.config = null
  expect(await t.sweep()).toEqual({ changes: 0, sent: 0, gone: 0, failed: 0 })
  expect(t.send).not.toHaveBeenCalled()
  expect(t.db.tables.widget_change).toEqual([])
})
