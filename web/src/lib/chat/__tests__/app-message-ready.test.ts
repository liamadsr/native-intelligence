/**
 * The in-app hand-over's switch (app-message-ready.ts): on once migration
 * 735's marker function answers true, kept for the process; a no or a failed
 * call kept for a minute.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { APP_MESSAGE_NOT_READY_TTL_MS, APP_MESSAGE_READY_FN, appMessageTurnsReady, resetAppMessageTurnsReady } from '../app-message-ready'

const svc = (answer: () => Promise<{ data: unknown; error: unknown }>) => {
  const rpc = vi.fn(answer)
  return { client: { rpc } as never, rpc }
}

beforeEach(() => resetAppMessageTurnsReady())

describe('appMessageTurnsReady', () => {
  it('ready: asks the marker once, then keeps the yes for the process', async () => {
    const { client, rpc } = svc(async () => ({ data: true, error: null }))
    expect(await appMessageTurnsReady(client, 0)).toBe(true)
    expect(await appMessageTurnsReady(client, 10 * 24 * 3600_000)).toBe(true)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(rpc).toHaveBeenCalledWith(APP_MESSAGE_READY_FN)
  })

  it('not ready (735 not applied: no such function): no, kept for a minute, then asked again', async () => {
    let applied = false
    const { client, rpc } = svc(async () =>
      applied ? { data: true, error: null } : { data: null, error: { code: 'PGRST202', message: 'Could not find the function public.home_turn_takes_app_message' } },
    )
    expect(await appMessageTurnsReady(client, 1_000)).toBe(false)
    applied = true
    expect(await appMessageTurnsReady(client, 1_000 + APP_MESSAGE_NOT_READY_TTL_MS - 1)).toBe(false)
    expect(rpc).toHaveBeenCalledTimes(1)
    expect(await appMessageTurnsReady(client, 1_000 + APP_MESSAGE_NOT_READY_TTL_MS)).toBe(true)
    expect(rpc).toHaveBeenCalledTimes(2)
  })

  it('a call that throws, or an answer that is not true, is no (kept for a minute)', async () => {
    const thrown = svc(async () => {
      throw new Error('network')
    })
    expect(await appMessageTurnsReady(thrown.client, 0)).toBe(false)
    expect(await appMessageTurnsReady(thrown.client, 30_000)).toBe(false)
    expect(thrown.rpc).toHaveBeenCalledTimes(1)
    resetAppMessageTurnsReady()
    const odd = svc(async () => ({ data: 'yes', error: null }))
    expect(await appMessageTurnsReady(odd.client, 0)).toBe(false)
  })
})
