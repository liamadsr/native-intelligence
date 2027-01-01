import { beforeEach, describe, expect, it, vi } from 'vitest'
import { runLeave, runLook, runReminder, runReword, runSend, type SetupJobDeps } from '../jobs'
import type { SetupStep } from '../store'
import { FIND, ORIGIN, setupDb } from './fake'

beforeEach(() => {
  for (const level of ['info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {})
})

function bench(step: SetupStep, over: Record<string, unknown> = {}, deps: SetupJobDeps = {}) {
  const h = setupDb(step, over)
  const said: string[] = []
  const send = vi.fn(async (..._args: unknown[]) => ({}))
  const all = {
    text: (async (_db: unknown, _s: unknown, text: string) => (said.push(text), true)) as never,
    send: send as never,
    findSent: (async () => null) as never,
    readThread: (async () => ({ messages: [{ messageId: 'm1', isDraft: false }, { messageId: 'd1', isDraft: true }] })) as never,
    ...deps,
  } satisfies SetupJobDeps
  return { ...h, said, send, deps: all }
}

describe('sending the reply', () => {
  it('goes to the one address the mail came from, once', async () => {
    const b = bench('working', { find: FIND })
    expect(await runSend(b.db, 'alex', 'SM1', b.deps)).toBe('sent')
    expect(b.send).toHaveBeenCalledTimes(1)
    expect(b.send.mock.calls[0][2]).toMatchObject({ to: ['dana@example.com'], subject: 'Re: Arch for Saturday', body_text: FIND.reply, thread_id: 't1' })
    expect(b.said[0]).toContain('Sent. Dana has an answer.')
    expect(await runSend(b.db, 'alex', 'SM1', b.deps)).toBe('not_working')
    expect(b.send).toHaveBeenCalledTimes(1)
  })

  it.each(['hello', 'connect', 'looking', 'reply', 'today', 'customers', 'ended'] as const)('never from step %s: nobody said yes', async (step) => {
    const b = bench(step, { find: FIND })
    await runSend(b.db, 'alex', 'SM1', b.deps)
    expect(b.send).not.toHaveBeenCalled()
  })

  it('not when the conversation moved on, or can’t be read', async () => {
    const moved = bench('working', { find: FIND }, { readThread: (async () => ({ messages: [{ messageId: 'm2', isDraft: false }] })) as never })
    expect(await runSend(moved.db, 'alex', 'SM1', moved.deps)).toBe('thread_moved')
    const unread = bench('working', { find: FIND }, { readThread: (async () => null) as never })
    expect(await runSend(unread.db, 'alex', 'SM1', unread.deps)).toBe('failed')
    expect(unread.row.step).toBe('reply')
    for (const b of [moved, unread]) expect(b.send).not.toHaveBeenCalled()
  })

  it('a send that comes late does nothing for a newer answer', async () => {
    const b = bench('working', { find: { ...FIND, turn: 'SM2' } })
    expect(await runSend(b.db, 'alex', 'SM1', b.deps)).toBe('not_working')
    expect(b.send).not.toHaveBeenCalled()
  })

  it('an unclear send is looked for, never sent again', async () => {
    const b = bench('working', { find: FIND }, { send: (async () => { throw new Error('socket hang up') }) as never })
    expect(await runSend(b.db, 'alex', 'SM1', b.deps)).toBe('unknown')
    expect(b.said[0]).toContain("couldn't tell if that went out")
    const again = bench('working', { find: { ...FIND, ref: '<x@y>' } })
    await runSend(again.db, 'alex', 'SM1', again.deps)
    expect(again.send).not.toHaveBeenCalled()
  })
})

describe('the other jobs', () => {
  it('the look shows a reply and waits; nobody waiting asks about today', async () => {
    const found = bench('looking', {}, { look: (async () => ({ kind: 'found', find: { ...FIND, shown: undefined }, words: 'Dana asked about Saturday.' })) as never })
    expect(await runLook(found.db, 'alex', found.deps)).toBe('found')
    expect(found.said[0]).toContain('Reply SEND, or tell me what to change.')
    expect(found.said[0]).toContain('send to dana@example.com')
    expect(found.row.find).toMatchObject({ shown: true })
    expect(found.send).not.toHaveBeenCalled()
    const none = bench('looking', {}, { look: (async () => ({ kind: 'nothing' })) as never })
    await runLook(none.db, 'alex', none.deps)
    expect(none.row.step).toBe('today')
  })

  it('NO keeps it as a draft in their own mailbox', async () => {
    const draft = vi.fn(async () => ({}))
    const b = bench('working', { find: FIND }, { draft: draft as never })
    expect(await runLeave(b.db, 'alex', 'SM1', b.deps)).toBe('drafted')
    expect(draft).toHaveBeenCalledTimes(1)
    expect(b.send).not.toHaveBeenCalled()
  })

  it('a rewording is shown again, to the same address', async () => {
    const b = bench('working', { find: FIND }, { reword: (async () => 'Sunday works.') as never })
    expect(await runReword(b.db, 'alex', 'SM1', 'say Sunday', b.deps)).toBe('reworded')
    expect(b.row).toMatchObject({ step: 'reply', find: { to: 'dana@example.com', reply: 'Sunday works.', rewords: 1 } })
  })

  it('one reminder, never after they connected or said not now', async () => {
    const mint = (async () => ({ ok: true, url: `${ORIGIN}/l/x` })) as never
    const b = bench('connect', {}, { mint, free: async () => true })
    expect(await runReminder(b.db, 'alex', ORIGIN, b.deps)).toBe('reminded')
    expect(await runReminder(b.db, 'alex', ORIGIN, b.deps)).toBe('not_needed')
    const done = bench('looking', {}, { mint, free: async () => true })
    expect(await runReminder(done.db, 'alex', ORIGIN, done.deps)).toBe('not_needed')
  })
})
