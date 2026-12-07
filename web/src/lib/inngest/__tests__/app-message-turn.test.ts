/**
 * home/app-message-turn.requested (app-message-turn.ts): the send and read
 * steps finish the turn inside the same step, so the reply's words never
 * become a step output; only a turn still running at a step's budget hands on
 * its read state. And the one log line carries counts and ids only.
 */
import { describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/inngest/client', () => ({ inngest: { createFunction: (cfg: unknown, fn: unknown) => ({ cfg, fn }) } }))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({}) }))

import { appMessageTurn, appMessageTurnLogLine, appMessageTurnStep } from '../app-message-turn'
import { APP_MESSAGE_TURN_REQUESTED_EVENT } from '@/lib/chat/home-turn'

const data = { conversationId: 'home-1', userId: 'u', workspaceId: 'w', workItemIds: [], reason: 'app_message' } as never
const row = { id: 't1' } as never
const state = { rowId: 't1', cursor: 3 } as never

describe('appMessageTurnStep', () => {
  it('a failed send is failed, and nothing is finished here', async () => {
    const finish = vi.fn()
    expect(await appMessageTurnStep({} as never, data, row, async () => ({ kind: 'failed', error: 'send_failed' }), false, { finish })).toEqual({ kind: 'failed', error: 'send_failed' })
    expect(finish).not.toHaveBeenCalled()
  })

  it('still running at the budget: hands on the read state only', async () => {
    const finish = vi.fn()
    const out = await appMessageTurnStep({} as never, data, row, async () => ({ kind: 'read', result: { done: false, state } }) as never, false, { finish })
    expect(out).toEqual({ kind: 'reading', state })
    expect(finish).not.toHaveBeenCalled()
  })

  it('read to its end: finished in the same step, outcomes only', async () => {
    const finish = vi.fn(async () => ({ outcome: 'written', written: true, text: 'the reply’s words' }))
    const out = await appMessageTurnStep({} as never, data, row, async () => ({ kind: 'read', result: { done: true, end: 'completed', state } }) as never, false, { finish: finish as never })
    expect(out).toEqual({ kind: 'settled', outcome: 'written', written: true })
    expect(JSON.stringify(out)).not.toContain('words')
  })

  it('an end other than completed is named in the outcome; the last step finishes even unfinished', async () => {
    const finish = vi.fn(async () => ({ outcome: 'written', written: true }))
    expect(await appMessageTurnStep({} as never, data, row, async () => ({ kind: 'read', result: { done: true, end: 'cancelled', state } }) as never, false, { finish: finish as never })).toEqual({
      kind: 'settled',
      outcome: 'written:cancelled',
      written: true,
    })
    expect(await appMessageTurnStep({} as never, data, row, async () => ({ kind: 'read', result: { done: false, state } }) as never, true, { finish: finish as never })).toMatchObject({ kind: 'settled' })
  })
})

describe('appMessageTurn', () => {
  const fn = appMessageTurn as unknown as { cfg: { id: string; concurrency: unknown; triggers: unknown }; fn: (ctx: unknown) => Promise<unknown> }

  it('runs on its own event, one turn of a conversation at a time', () => {
    expect(fn.cfg.id).toBe('app-message-turn')
    expect(fn.cfg.triggers).toEqual([{ event: APP_MESSAGE_TURN_REQUESTED_EVENT }])
    expect(fn.cfg.concurrency).toEqual([{ limit: 1, key: 'event.data.conversationId' }])
  })

  it('skips an event of any other reason without a step', async () => {
    const step = { run: vi.fn(), sleep: vi.fn() }
    const out = await fn.fn({ event: { data: { ...(data as object), reason: 'text' } }, step })
    expect(out).toEqual({ status: 'skipped', reason: 'bad_event' })
    expect(step.run).not.toHaveBeenCalled()
  })

  it('the log line: counts and ids only', () => {
    const line = appMessageTurnLogLine({ conversationId: 'home-1', rowId: 't1', messages: 2, outcome: 'written' })
    expect(line).toContain('[app-message-turn]')
    expect(line).toContain('messages=2')
    expect(line).not.toContain('[home-turn]')
  })
})
