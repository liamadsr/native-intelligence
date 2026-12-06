/**
 * A computer coming back online (presence.ts): one `device/online` per
 * offline-to-online transition, never one for a beat while online, and only
 * one when two beats race.
 */
import { describe, expect, it, vi } from 'vitest'
import { DEVICE_ONLINE_EVENT, noteDeviceBeat, wasOffline } from '../presence'
import { ONLINE_WINDOW_MS } from '../store'
import { DEVICE, USER, seeded } from './fake-db'

const NOW = Date.parse('2026-12-01T10:00:00.000Z')
const OLD = new Date(NOW - 2 * 3600_000).toISOString()

describe('wasOffline', () => {
  it('only a time older than the online window is an offline spell; a never-seen device is not', () => {
    expect(wasOffline(OLD, NOW)).toBe(true)
    expect(wasOffline(new Date(NOW - ONLINE_WINDOW_MS / 2).toISOString(), NOW)).toBe(false)
    expect(wasOffline(null, NOW)).toBe(false)
    expect(wasOffline('nonsense', NOW)).toBe(false)
  })
})

describe('noteDeviceBeat', () => {
  it('sends one event for the beat that ends an offline spell, keyed by the device and the moment', async () => {
    const db = seeded()
    db.tables.user_device[0].last_seen_at = OLD
    const send = vi.fn(async () => undefined)
    expect(await noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: OLD, now: NOW }, { send })).toBe(true)
    const at = new Date(NOW).toISOString()
    expect(send).toHaveBeenCalledWith({ name: DEVICE_ONLINE_EVENT, id: `device-online:${DEVICE}:${at}`, data: { userId: USER, deviceId: DEVICE, at } })
    expect(db.tables.user_device[0].last_seen_at).toBe(at)
  })

  it('a beat while online costs nothing: no write, no event', async () => {
    const db = seeded()
    const send = vi.fn()
    expect(await noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: new Date(NOW - 1000).toISOString(), now: NOW }, { send })).toBe(false)
    expect(send).not.toHaveBeenCalled()
    expect(db.writes).toHaveLength(0)
  })

  it('two beats at once, both reading the old time: one event', async () => {
    const db = seeded()
    db.tables.user_device[0].last_seen_at = OLD
    const send = vi.fn(async () => undefined)
    const out = await Promise.all([
      noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: OLD, now: NOW }, { send }),
      noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: OLD, now: NOW + 5 }, { send }),
    ])
    expect(out.filter(Boolean)).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('never throws; a failed send is retried on the next beat (C3)', async () => {
    const db = seeded()
    db.tables.user_device[0].last_seen_at = OLD
    const send = vi.fn(async () => {
      throw new Error('inngest down')
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(await noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: OLD, now: NOW }, { send })).toBe(false)
    warn.mockRestore()
    // The old time is back, so the next beat still sees the offline spell...
    expect(db.tables.user_device[0].last_seen_at).toBe(OLD)
    const ok = vi.fn(async () => undefined)
    expect(await noteDeviceBeat(db as never, { userId: USER, deviceId: DEVICE, lastSeenAt: OLD, now: NOW + 30_000 }, { send: ok })).toBe(true)
    // ...and sends it.
    expect(ok).toHaveBeenCalledTimes(1)
  })
})
