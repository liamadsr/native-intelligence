/** Steps kept and run: only what was offered to this person on this email, once, and never again when it may have run. */
import { beforeEach, expect, it, vi } from 'vitest'
import { memoryDb } from '@/test/memory-db'

const h = vi.hoisted(() => ({ on: true }))
vi.mock('../mail-lanes-flag', () => ({ mailLanesOn: () => h.on }))
// Their dates are written out: the clock is too, or they expire.
vi.setSystemTime(new Date('2026-12-29T15:00:00Z'))
const { claimSteps, dropOffered, dropOldSteps, finishSteps, wasDone, leaveStep, readSettled, readSteps, stepForPage, stepsFit, writeSteps } = await import('../step-store')
const { stepsForReply, replyHash } = await import('../find-steps')

let tables: Record<string, Array<Record<string, unknown>>>
const db = () => memoryDb(tables)
const SCOPE = { userId: 'u', workspaceId: 'w', threadId: 't' }
const HASH = 'a'.repeat(64)
const later = (h: number) => new Date(Date.now() + h * 3_600_000).toISOString()
const NEW = (over = {}) => ({ tool: 'create_calendar_event' as const, input: { title: 'Call with Dana', start: later(24), end: later(25), attendees: ['dana@larkspur.example'] }, title: 'Book the call', detail: 'Wed', done_words: 'The call is booked', quote: 'Wednesday at 2:00 PM', ...over })
const hold = vi.fn(async (_db: unknown, _a: unknown) => ({ ok: true as const, approvalId: 'ap', cardId: 'card' }))
const approve = vi.fn(async (): Promise<unknown> => ({ ok: true, status: 'executed', success: true, result: {} }))
let cell: string | null = '8 AM'
const deps = { hold: hold as never, approve: approve as never, cell: async () => cell }
const run = async (ids: string[], from: 'offered' | 'failed' = 'offered', scope = SCOPE) => finishSteps(db(), scope, (await claimSteps(db(), scope, ids, [from])).rows, deps)
const offer = async (steps = [NEW()]) => (await writeSteps(db(), SCOPE, HASH, steps)).map((s) => s.id)

beforeEach(() => {
  h.on = true
  tables = { mail_step: [], attention_item: [] }
  hold.mockClear()
  approve.mockReset().mockResolvedValue({ ok: true, status: 'executed', success: true, result: {} })
})

it('runs the stored call once, whatever is pressed twice', async () => {
  const [id] = await offer()
  const [first, second] = await Promise.all([run([id]), run([id])])
  expect([first.length, second.length].sort()).toEqual([0, 1])
  expect(await run([id])).toEqual([])
  expect(approve).toHaveBeenCalledTimes(1)
  expect(hold.mock.calls[0][1]).toMatchObject({ toolName: 'create_calendar_event', input: tables.mail_step[0].input, context: { mailStep: { id } }, announce: false })
  expect(tables.mail_step[0]).toMatchObject({ status: 'done', quote: null })
})

it('never someone else’s, another email’s, or one that was changed since', async () => {
  const [id] = await offer()
  expect(await run([id], undefined, { ...SCOPE, userId: 'other' })).toEqual([])
  expect(await run([id], undefined, { ...SCOPE, threadId: 'x' })).toEqual([])
  tables.mail_step[0].input = { ...(tables.mail_step[0].input as object), attendees: ['someone@else.example'] }
  expect(await run([id])).toMatchObject([{ status: 'failed' }])
  expect(hold).not.toHaveBeenCalled()
})

it('one that didn’t work can be tried again; one that may have run can’t', async () => {
  const [a, b] = await offer([NEW(), NEW({ detail: 'Thu' })])
  approve.mockResolvedValueOnce({ ok: true, success: false, result: { success: false, error: 'No valid token for account' } })
  approve.mockResolvedValueOnce({ ok: true, success: false, result: { success: false, error: 'fetch failed' } })
  expect(await run([a, b])).toMatchObject([{ status: 'failed', problem: 'Your calendar needs you to sign in again.' }, { status: 'unknown' }])
  expect(await run([a], 'failed')).toMatchObject([{ status: 'done' }])
  expect(await run([b], 'failed')).toEqual([])
})

it('one that throws is said to be unknown, and the next still runs', async () => {
  const [a, b] = await offer([NEW(), NEW({ detail: 'Thu' })])
  approve.mockRejectedValueOnce(new Error('gone'))
  expect((await run([a, b])).map((s) => s.status)).toEqual(['unknown', 'done'])
})

it('nothing for a time that has passed, or while the new Mail is off', async () => {
  const [id] = await offer([NEW({ input: { start: later(-1), end: later(0) } })])
  h.on = false
  expect(await run([id])).toEqual([])
  h.on = true
  expect(await run([id])).toMatchObject([{ status: 'failed', problem: 'That time has passed.' }])
  expect(hold).not.toHaveBeenCalled()
})

it('a reply that promises nothing isn’t read again, and another text drops what the old one offered', async () => {
  expect(await readSteps(db(), SCOPE, HASH)).toBeNull()
  await writeSteps(db(), SCOPE, HASH, [])
  expect(await readSteps(db(), SCOPE, HASH)).toEqual([])
  // One another device may be sending right now stays an hour.
  tables.mail_step[0].created_at = later(-0.5)
  await writeSteps(db(), SCOPE, 'c'.repeat(64), [])
  expect(tables.mail_step).toHaveLength(2)
  for (const r of tables.mail_step) r.created_at = later(-2)
  await writeSteps(db(), SCOPE, 'b'.repeat(64), [NEW()])
  expect(tables.mail_step.map((r) => r.tool)).toEqual(['create_calendar_event'])
})

it('shows what the last send did, until it is left', async () => {
  const [a, b] = await offer([NEW(), NEW({ detail: 'Thu' })])
  approve.mockResolvedValueOnce({ ok: true, success: false, result: { success: false, error: 'nope' } })
  await run([a, b])
  expect((await readSettled(db(), SCOPE)).map((r) => r.status)).toEqual(['failed', 'done'])
  await leaveStep(db(), SCOPE, a)
  expect((await readSettled(db(), SCOPE)).map((r) => r.id)).toEqual([b])
})

it('a run nobody finished is unknown after two minutes', () => {
  const row = { id: 'x', status: 'running', tool: 'create_action', input: {}, settled_at: later(-1), created_at: later(-1) } as never
  expect(stepForPage(row).status).toBe('unknown')
})

const REPLY = 'Let’s talk Wednesday at 2:00 PM.'
const thread = { threadId: 't', subject: 'January', participantEmails: [], source: 'provider' as const, messages: [
  { messageId: 'm', from: 'Dana Whitlock <dana@larkspur.example>', to: 'jordan@fernhill.example', cc: '', isDraft: false, date: '', subject: '', bodyText: 'Could we talk?', hasAttachments: false, attachmentNames: [] },
  { messageId: 'd', from: 'jordan@fernhill.example', to: 'Dana Whitlock <dana@larkspur.example>', cc: '', isDraft: true, date: '', subject: '', bodyText: REPLY, hasAttachments: false, attachmentNames: [] },
] }
const ask = vi.fn(async () => ({ object: { steps: [{ kind: 'book', quote: 'talk Wednesday at 2:00 PM', what: 'call', start: '2026-12-30T14:00', end: null, row: null, column: null, value: null, title: null, due: null }] } }))
const findDeps = {
  readThread: async () => thread as never, paused: async () => 'active' as never, blocked: async () => null as never, own: async () => new Set(['jordan@fernhill.example']), zone: async () => ({ timeZone: 'America/New_York', source: 'member' }) as never,
  calendars: async () => [{ id: 'c', account_email: 'jordan@fernhill.example' }], rows: async () => [], run: ask as never, plan: async () => false, now: new Date('2026-12-29T15:00:00Z'),
}
const find = (over = {}) => stepsForReply(db(), SCOPE, { draftId: 'd', accountId: 'box' }, { ...findDeps, ...over })

it('reads a reply once a text, and not for a suspicious email or a paused agent', async () => {
  ask.mockClear()
  tables.email_thread_index = [{ user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm', trust: 'suspicious', trust_message_id: 'm' }]
  expect(await find()).toEqual([])
  tables.email_thread_index[0].trust = null
  expect(await find({ paused: async () => 'paused' })).toEqual([])
  expect(ask).not.toHaveBeenCalled()
  expect(await find()).toMatchObject([{ title: 'Book the call', status: 'offered' }])
  expect(await find()).toHaveLength(1)
  expect(ask).toHaveBeenCalledTimes(1)
  expect(tables.mail_step[0].draft_hash).toBe(replyHash('w', REPLY, ['dana@larkspur.example'], 'America/New_York'))
  expect(await find({ readThread: async () => null })).toEqual([])
})

it('the same words to someone else, or in another zone, are read again; the browser’s zone comes first, and nobody guesses one', async () => {
  const start = () => tables.mail_step.map((r) => (r.input as { start?: string }).start)
  tables.email_thread_index = [{ user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm' }]
  const other = { ...thread, messages: [thread.messages[0], { ...thread.messages[1], to: 'Owen <owen@marsh.example>' }] }
  await find()
  expect(await find({ readThread: async () => other as never })).toMatchObject([{ input: { attendees: ['owen@marsh.example'] } }])
  tables.mail_step = []
  await stepsForReply(db(), SCOPE, { draftId: 'd', accountId: null, timeZone: 'America/Los_Angeles' }, { ...findDeps, zone: async () => ({ timeZone: 'America/New_York', source: 'member' }) as never })
  expect(start()).toEqual(['2026-12-30T22:00:00.000Z'])
  tables.mail_step = []
  expect(await find({ zone: async () => ({ timeZone: 'UTC', source: 'utc' }) as never })).toEqual([])
})

it('no booking on another of the person’s calendars, and what an earlier reply did isn’t offered again', async () => {
  tables.email_thread_index = [{ user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm' }]
  expect(await find({ calendars: async () => [{ id: 'c', account_email: 'home@else.example' }] })).toEqual([])
  tables.mail_step = []
  const [first] = await find()
  await run([first.id])
  const again = { ...thread, messages: [thread.messages[0], { ...thread.messages[1], bodyText: 'Confirming: we talk Wednesday at 2:00 PM.' }] }
  expect(await find({ readThread: async () => again as never })).toEqual([])
})

it('the sender’s words quoted under a reply promise nothing', async () => {
  tables.email_thread_index = [{ user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm' }]
  const quoted = { ...thread, messages: [thread.messages[0], { ...thread.messages[1], bodyText: 'Thanks, Dana.\n\nOn Tue, Dec 29, 2026 at 9:00 AM Dana Whitlock <dana@larkspur.example> wrote:\n> Let’s talk Wednesday at 2:00 PM.' }] }
  expect(await find({ readThread: async () => quoted as never })).toEqual([])
})

it('the email that goes has to say the step, to everyone it invites', async () => {
  const [id] = await offer()
  const fits = (words: string, recipients: string[]) => stepsFit(db(), SCOPE, [id], { words, recipients })
  expect(await fits('See you Wednesday at 2:00 PM', ['Dana@larkspur.example', 'sam@x.example'])).toBe(true)
  expect(await fits('See you Thursday at 2:00 PM', ['dana@larkspur.example'])).toBe(false)
  expect(await fits('See you Wednesday at 2:00 PM', ['sam@x.example'])).toBe(false)
})

it('a row somebody changed since is left alone', async () => {
  const change = () => NEW({ tool: 'write_rows' as const, input: { table: 't', rows: [{ id: 'r', values: { Time: '7 AM' } }] }, was: '8 AM' })
  const [a] = await offer([change()])
  cell = '9 AM'
  expect(await run([a])).toMatchObject([{ status: 'failed', problem: 'Someone changed it to 9 AM since, so it was left alone.' }])
  expect(hold).not.toHaveBeenCalled()
  cell = '8 AM'
  expect(await run([a], 'failed')).toMatchObject([{ status: 'done' }])
})

it('a step another device took is told as it stands, and what nobody took goes', async () => {
  const [a, b] = await offer([NEW(), NEW({ detail: 'Thu' })])
  await claimSteps(db(), SCOPE, [a])
  expect(await claimSteps(db(), SCOPE, [a])).toMatchObject({ rows: [], steps: [{ id: a, status: 'running' }] })
  await dropOffered(db(), SCOPE)
  expect(tables.mail_step.map((r) => r.id)).toEqual([a])
  const [c] = await offer([NEW()].slice(0, 0)).then(() => writeSteps(db(), SCOPE, 'd'.repeat(64), [NEW()])).then((r) => r.map((x) => x.id))
  await dropOldSteps(db(), Date.now() + 6 * 86_400_000)
  expect(tables.mail_step.some((r) => r.id === c)).toBe(true)
  await dropOldSteps(db(), Date.now() + 8 * 86_400_000)
  expect(tables.mail_step.map((r) => r.id)).toEqual([a])
  expect(b).toBeTruthy()
})

it('a row set to something else since can be set again', () => {
  const to = (value: string) => ({ tool: 'write_rows' as const, input: { table: 't', rows: [{ id: 'r', values: { Time: value } }] } })
  expect(wasDone([to('8 AM')], to('8 AM'))).toBe(true)
  expect(wasDone([to('7 AM'), to('8 AM')], to('8 AM'))).toBe(false)
})
it('an Outlook draft’s quote is cut before its text is one line, and another clock books nothing', async () => {
  tables.email_thread_index = [{ user_id: 'u', workspace_id: 'w', provider_thread_id: 't', provider_message_id: 'm' }]
  const as = (over: object) => ({ readThread: async () => ({ ...thread, messages: [thread.messages[0], { ...thread.messages[1], ...over }] }) as never })
  expect(await find(as({ ownText: 'Sorry, I can’t make that.' }))).toEqual([])
  expect(await find(as({ bodyText: `${REPLY} Your time, that is 11, Pacific.` }))).toEqual([])
})
