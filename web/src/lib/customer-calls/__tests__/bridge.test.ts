import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LiveCallControl, runLiveCall } from '@/lib/calls/live-bridge'
import { amountsIn, runCustomerCall, saidNotice, TROUBLE, wasRead } from '../bridge'
import type { CallSetup } from '../setup'
import { customerGreeting } from '../session'
import { NOTHING_HEARD, type Heard } from '../understand'
import { ADDRESS, NOW, OPEN, RUGS, SETTINGS, TZ, callRow } from './fixtures'

const setup = {
  business: { workspaceId: 'w', ownerUserId: 'u' },
  name: 'Example Rugs',
  owner: 'Liam',
  settings: SETTINGS,
  booking: { timeZone: TZ, profile: null, rules: { bookingDays: [0, 1, 2, 3, 4, 5, 6], bookingStart: '09:00', bookingEnd: '17:00', slotMinutes: 60, leadHours: 24, horizonDays: 21, bookingKind: 'pickup' } },
} as unknown as CallSetup

/** A call played by hand: words in, the lines given to the voice out. */
function play(opts: { hear?: (words: string) => Partial<Heard>; opening?: string; kind?: 'customer' | 'test' } = {}) {
  let clock = NOW
  let ms = 0
  let tick = () => {}
  const said: string[] = []
  const closed = vi.fn()
  const finish = vi.fn(async (_db: unknown, _input: { outcome: string | null; turns: Array<{ who: string; text: string }>; bookingId: string | null }) => 'booked' as const)
  const book = vi.fn(async () => ({ status: 'booked' as const, bookingId: 'b-1', quoteId: null }))
  const hear = vi.fn(async ({ words }: { words: string }) => ({ ...NOTHING_HEARD, ...(opts.hear?.(words) ?? {}) }))
  const save = vi.fn(async (..._args: unknown[]) => true)
  const script: { run: (api: { caller: (words: string) => Promise<string | null>; agent: (words: string) => void; wait: (ms: number) => void }) => Promise<void> } = { run: async () => {} }
  const live = (async (args: { caller: { via: string } }, deps: Parameters<typeof runLiveCall>[1]) => {
    expect(args.caller.via).toBe('customer')
    const control: LiveCallControl = { say: (t: string) => void said.push(t), close: closed } as never
    const emit = (type: string, delta: string) => deps.onEvent!({ type, delta, start_ms: (ms += 100), end_ms: (ms += 400) } as never, control)
    if (opts.opening !== '') emit('session.output_transcript.delta', opts.opening ?? customerGreeting('Example Rugs', null))
    else deps.onEvent!({ type: 'session.started' } as never, control)
    await script.run({
      caller: async (words) => {
        emit('session.input_transcript.delta', words)
        const r = await deps.runTurn!({ caller: args.caller as never, sessionId: 's', delegationId: 'd', words } as never, () => {})
        return r.kind === 'quiet' ? null : (r as { text: string }).text
      },
      agent: (words) => emit('session.output_transcript.delta', words),
      wait: (t) => {
        for (let i = 0; i < t; i += 1000) {
          clock += 1000
          tick()
        }
      },
    })
  }) as unknown as typeof runLiveCall
  const go = (run: typeof script.run) => {
    script.run = run
    return runCustomerCall(
      { sessionId: 's', call: callRow({ kind: opts.kind ?? 'customer' }), setup, apiKey: 'k' },
      {
        supabase: {} as never,
        live,
        hear: hear as never,
        finish: finish as never,
        save: save as never,
        now: () => clock,
        every: (fn) => ((tick = fn), () => {}),
        brainDeps: { now: () => clock, locate: async () => ({ lat: 40.785, lng: -73.977, matched: '' }), openSlots: async () => OPEN, book, theirBooking: async () => null, move: async () => 'failed' },
      },
    )
  }
  return { go, said, closed, finish, book, hear, save }
}

const job = (words: string): Partial<Heard> =>
  /rugs/.test(words)
    ? { intent: 'job', items: RUGS, address: ADDRESS, day: '2027-01-02', time: '10:00', name: 'Dana Whitlock' }
    : /yes/i.test(words)
      ? { answer: 'yes', answerWords: 'yes' }
      : /bye/.test(words)
        ? { intent: 'goodbye' }
        : {}

beforeEach(() => void vi.spyOn(console, 'warn').mockImplementation(() => {}))
afterEach(() => void vi.restoreAllMocks())

describe('a customer’s call', () => {
  it('books on a yes to the read-back that was said, keeps the words, and hangs up after goodbye', async () => {
    const p = play({ hear: job })
    await p.go(async ({ caller, agent, wait }) => {
      const read = await caller('two rugs, everything at once')
      expect(read).toContain('Is that right?')
      agent(read!)
      expect(await caller('yes')).toMatch(/^You're booked/)
      const bye = await caller('bye')
      agent(bye!)
      expect(p.closed).not.toHaveBeenCalled()
      wait(8_000)
      expect(p.closed).toHaveBeenCalled()
      expect(await caller('one more thing, two rugs')).toBeNull()
    })
    expect(p.book).toHaveBeenCalledOnce()
    const input = p.finish.mock.calls[0][1]
    expect(input).toMatchObject({ outcome: 'booked', bookingId: 'b-1' })
    expect(input.turns.map((t) => t.who).slice(0, 4)).toEqual(['agent', 'caller', 'agent', 'caller'])
  })

  it('does not take a yes to a read-back that was never said, or was said with another price', async () => {
    const p = play({ hear: job })
    await p.go(async ({ caller, agent }) => {
      await caller('two rugs')
      expect(await caller('yes')).toContain('Is that right?')
      agent('So that is Saturday January second at 210 West 78th Street, two rugs, $390 plus tax. Right?')
      expect(await caller('yes')).toContain('Is that right?')
    })
    expect(p.book).not.toHaveBeenCalled()
  })

  it('does not take a yes said before the read-back was out', async () => {
    const p = play({ hear: job })
    await p.go(async ({ caller, agent }) => {
      const read = (await caller('two rugs'))!
      agent(read.slice(0, read.indexOf('Two wool')))
      expect(await caller('yes')).toContain('Is that right?')
    })
    expect(p.book).not.toHaveBeenCalled()
  })

  it('puts a booking on the call at once, not only when the call ends', async () => {
    const p = play({ hear: job })
    await p.go(async ({ caller, agent }) => {
      agent((await caller('two rugs'))!)
      await caller('yes')
      expect(p.save).toHaveBeenCalledWith(expect.anything(), expect.anything(), expect.objectContaining({ outcome: 'booked', booking_id: 'b-1' }), ['live'], expect.anything())
    })
  })

  it('says it is an AI taking notes when the opening left it out', async () => {
    const p = play({ opening: 'Hi, thanks for calling!' })
    await p.go(async ({ caller }) => void (await caller('hello')))
    expect(p.said[0]).toMatch(/AI assistant here, and I take notes/)
    const q = play()
    await q.go(async ({ caller }) => void (await caller('hello')))
    expect(q.said).toEqual([])
  })

  it('tries a silent line twice, then lets it go', async () => {
    const p = play()
    await p.go(async ({ wait }) => wait(45_000))
    expect(p.said).toHaveLength(2)
    expect(p.said[1]).toBe("Sorry, I can't hear you. If you can hear me, try calling back.")
    expect(p.closed).toHaveBeenCalled()
  })

  it('asks again when the listening step fails, and books nothing', async () => {
    const p = play()
    p.hear.mockRejectedValue(new Error('down'))
    await p.go(async ({ caller }) => expect(await caller('two rugs')).toBe(TROUBLE))
    expect(p.book).not.toHaveBeenCalled()
    expect(p.finish).toHaveBeenCalledOnce()
  })
})

it('knows a read-back that was said from one that was cut off or changed', () => {
  const line = 'Let me read that back, Dana: Saturday, January 2, between 10 and 11 AM, at 210 West 78th Street. Two wool rugs, $690 plus tax. Is that right?'
  const allowed = new Set([690])
  expect(wasRead(line, line, false, allowed)).toBe(true)
  expect(wasRead(line.replace('$690', 'six hundred ninety dollars'), line, false, allowed)).toBe(true)
  expect(wasRead(line.slice(0, 95), line, false, allowed)).toBe(false)
  expect(wasRead(line.replace('$690', '$390'), line, true, allowed)).toBe(false)
  expect(wasRead('', line, true, allowed)).toBe(false)
})

it('reads amounts and the notice', () => {
  expect(amountsIn('$1,200.50 and $ 40, not 12')).toEqual([1200.5, 40])
  expect(saidNotice("I'm the A.I. assistant and I take notes")).toBe(true)
  expect(saidNotice('I said I would note it')).toBe(false)
})
