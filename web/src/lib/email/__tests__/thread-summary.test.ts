/** Two lines on a long thread: only what its emails say, and only for a thread that is long and safe. */
import { beforeEach, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

vi.mock('@/lib/writing/review', () => ({ logRunUsage: vi.fn() }))
const { groundLine, groundSummary, summarizeThread, SUMMARY_MAX } = await import('../thread-summary')

const SCOPE = { userId: 'u', workspaceId: 'w', threadId: 't' }
const mail = (i: number) => ({ messageId: `m${i}`, from: 'Dana <dana@larkspur.example>', to: 'me', cc: '', isDraft: false, date: `Dec ${i}`, subject: 'Deliveries', bodyText: `Email ${i}: Tuesdays work, at 7 AM.`, hasAttachments: false, attachmentNames: [] })
let row: Record<string, unknown>
const run = vi.fn(async (_: { message: string }) => ({ object: { settled: 'Tuesdays, both stores', open: 'A 7 AM drop.' } }))
const ask = (n: number, over = {}) =>
  summarizeThread(memoryDb({ email_thread_index: [row] }), SCOPE, 'box', {
    paused: async () => 'active', blocked: async () => false as never, plan: async () => false, own: async () => new Set(['me@x.example']), run: run as never,
    readThread: async () => ({ threadId: 't', subject: 'Deliveries', messages: Array.from({ length: n }, (_, i) => mail(i + 1)) }) as never, ...over,
  })
beforeEach(() => {
  run.mockClear()
  row = { user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm9', trust: null, trust_message_id: null }
})

it('keeps one plain line, with no number the emails don’t have', () => {
  const said = 'We pay $1,850 by January 15, at 7 AM.'
  expect(groundLine(' $1,850\n by January 15. ', said)).toBe('$1,850 by January 15')
  for (const bad of [null, '', 'Dana wants $1,950.', 'See https://x.example for it.', 'It is <b>agreed</b>.', 'x'.repeat(SUMMARY_MAX + 1)]) expect(groundLine(bad, said), String(bad)).toBeNull()
  expect(groundSummary({ settled: 'Paid $1,950', open: 'A 7 AM drop' }, said)).toEqual({ settled: null, open: 'A 7 AM drop' })
  expect(groundSummary({ settled: null, open: '' }, said)).toBeNull()
})

it('from five emails on, reading the first and the newest as data', async () => {
  expect(await ask(4)).toBeNull()
  expect(run).not.toHaveBeenCalled()
  expect(await ask(20)).toEqual({ settled: 'Tuesdays, both stores', open: 'A 7 AM drop' })
  const { message } = run.mock.calls[0][0]
  expect(message).toContain('Email 1:')
  expect(message).toContain('Email 20:')
  expect(message).not.toContain('Email 3:')
  expect(message).toContain('UNTRUSTED')
})

it('never on what looks like phishing, someone else’s email, or with the agent paused', async () => {
  expect(await ask(9, { paused: async () => 'paused' })).toBeNull()
  row = { ...row, trust: 'suspicious', trust_message_id: 'm9' }
  expect(await ask(9)).toBeNull()
  row = { ...row, trust: null, user_id: 'other' }
  expect(await ask(9)).toBeNull()
  expect(run).not.toHaveBeenCalled()
})
