/** What goes wrong at the edges: a lost reply, two things at once, mail after the end, somebody who left. */
import './mocks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { answerThread } from '../answer'
import { askForTime } from '../booking'
import { cut } from '../guard'
import { takeChatMail } from '../mail'
import { chatAct, chatView } from '../people'
import { addMessage, deleteThreads, getThread, insertThread, siteByKey, siteById, type Db } from '../store'
import { sweep } from '../sweep'
import { emailOwner, tellHolder } from '../tell'
import { visitorCall } from '../visitor'
import { ALEX, browser, KEY, NOW, SAM, SITE, world, WS } from './fixtures'

const alex = { userId: ALEX, workspaceId: WS }
const sam = { userId: SAM, workspaceId: WS }
beforeEach(() => {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-secret')
  vi.stubEnv('SITE_CHAT_WORKSPACES', '*')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
async function started(over: Parameters<typeof world>[0] = {}) {
  const w = world(over)
  const b = browser(w.db)
  await b.say('Do you deliver?')
  const row = w.tables.site_chat_thread[0]
  const id = row.id as string
  return { ...w, b, row, id, site: async () => (await siteById(w.db, SITE))!, now: async () => (await getThread(w.db, WS, id))! }
}
const mailFrom = (text: string) => vi.fn(async () => ({ messages: [{ messageId: '1', from: 'maya@example.com', bodyText: text, isDraft: false }] })) as never
const MAIL = { userId: ALEX, workspaceId: WS, provider: 'google' as const, accountId: null, threadIds: ['gm-1'] }

it('a body that doesn’t say how long it is, is read up to the limit and no further', async () => {
  let given = 0
  const endless = new ReadableStream<Uint8Array>({ pull: (c) => { given += 50_000; c.enqueue(new Uint8Array(50_000).fill(97)) } })
  const res = await visitorCall(new Request(`https://app.example/api/site-chat/${KEY}`, { method: 'POST', body: endless, duplex: 'half', headers: { 'content-type': 'application/json' } } as RequestInit), KEY, world().db, { on: () => true })
  expect(res.status).toBe(400)
  expect(given).toBeLessThan(300_000)
})

describe('mail on a chat that was finished', () => {
  it('opens it for anybody on the list, and the agent doesn’t answer where nobody reads', async () => {
    const s = await started({ site: { answers: 'agent' } })
    Object.assign(s.row, { state: 'finished', person_id: ALEX, visitor_email: 'maya@example.com', mail_user_id: ALEX, mail_thread_id: 'gm-1' })
    await takeChatMail(s.db, MAIL, { read: mailFrom('One more thing: Sunday?') })
    expect(s.row).toMatchObject({ state: 'waiting', person_id: null })
    const run = vi.fn()
    expect(await answerThread(s.db, { siteId: SITE, workspaceId: WS, threadId: s.id }, { run: run as never })).toBe('nothing')
    expect(run).not.toHaveBeenCalled()
    expect(await chatAct(s.db, sam, s.id, { do: 'take' })).toEqual({ ok: true })
    expect(s.row).toMatchObject({ state: 'person', person_id: SAM })
    expect(await chatAct(s.db, sam, s.id, { do: 'hand_back' })).toMatchObject({ ok: false, status: 409 })
  })
})

it('an answer that was being written is not said over a person who took the chat', async () => {
  const s = await started({ site: { offer_times: true } })
  const run = vi.fn(async () => ({ object: { answer: 'Here are some times.', page: null, ask: null, offer_times: true, end: 'no', summary: '' } }))
  // They take it while the calendar is read.
  const slots = vi.fn(async () => {
    await chatAct(s.db, alex, s.id, { do: 'take' })
    return { slots: [], timeZone: 'America/New_York' }
  })
  await answerThread(s.db, { siteId: SITE, workspaceId: WS, threadId: s.id }, { run: run as never, slots: slots as never })
  expect(slots).toHaveBeenCalled()
  expect(s.tables.site_chat_message.filter((m) => m.author === 'agent')).toEqual([])
  expect(s.row).toMatchObject({ state: 'person', person_id: ALEX })
})

describe('a time', () => {
  const START = '2027-01-07T20:00:00.000Z'
  const booking = (over = {}) => vi.fn(async () => ({ id: 'b-1', state: 'requested', startsAt: START, ...over })) as never
  it('is asked for once: the same press again says the same, another time waits for the answer', async () => {
    const s = await started()
    s.row.booking_id = 'b-1'
    const request = vi.fn()
    const again = await askForTime(s.db, await s.site(), await s.now(), START, 'Alex', { request, booking: booking() })
    expect(again.ok).toBe(true)
    expect(await askForTime(s.db, await s.site(), await s.now(), '2027-01-08T20:00:00.000Z', 'Alex', { request, booking: booking() })).toMatchObject({ ok: false })
    expect(request).not.toHaveBeenCalled()
  })
  it('that we never offered is not asked for with somebody’s name', async () => {
    const s = await started()
    const res = await s.b.call({ do: 'details', id: 'message-known', name: 'Maya Lin', reach: 'maya@example.com', start: START })
    expect(res.status).toBe(200)
    expect(s.row.booking_id ?? null).toBeNull()
    expect(s.tables.site_chat_message.some((m) => String(m.client_id).startsWith('time:'))).toBe(false)
  })
})

it('two first requests at once are one conversation', async () => {
  const { db, tables } = world()
  const row = { workspace_id: WS, site_id: SITE, visitor_hash: 'a'.repeat(64), trial: false }
  const [one, two] = [await insertThread(db, row), await insertThread(db, row)]
  expect(two.id).toBe(one.id)
  expect(tables.site_chat_thread).toHaveLength(1)
})

it('a message kept but not passed on reaches people with the next try, or with the five-minute pass', async () => {
  for (const how of ['again', 'pass'] as const) {
    const s = await started({ site: { answers: 'people' } })
    // As if the database went away between keeping it and telling anybody.
    Object.assign(s.row, { state: 'agent', need: null, need_since: null, last_at: new Date(NOW - 5 * 60_000).toISOString() })
    if (how === 'again') await s.b.say('Do you deliver?', { id: s.tables.site_chat_message.find((m) => m.author === 'visitor')!.client_id })
    else await sweep(s.db)
    expect(s.row.state, how).toBe('waiting')
    expect(s.tables.site_chat_message.filter((m) => m.author === 'visitor')).toHaveLength(1)
  }
})
it('words are never cut in the middle of an emoji', () => {
  expect(cut(`${'a'.repeat(199)}🌷`, 200)).toBe('a'.repeat(199))
  expect(cut('🌷', 200)).toBe('🌷')
})

describe('whoever set it up', () => {
  it('has left the workspace: who runs it gets the mail', async () => {
    const s = await started({ site: { created_by: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee' } })
    const since = new Date(NOW - 6 * 60_000).toISOString()
    Object.assign(s.row, { state: 'waiting', need_since: since, reminded_at: since, need: { question: 'Sunday?', note: null, options: [] } })
    const emailOf = vi.fn(async () => 'alex@example.com')
    expect(await emailOwner(s.db, { threadId: s.id, workspaceId: WS, since }, { emailOf, send: vi.fn(async () => ({ error: null })) as never })).toBe(true)
    expect(emailOf).toHaveBeenCalledWith(ALEX)
    expect(s.tables.site_chat[0].created_by).toBe(ALEX)
  })
  it('has no account any more: the chat stays, under who runs the workspace', async () => {
    const { db } = world({ site: { created_by: null } })
    expect((await siteByKey(db, KEY))?.createdBy).toBe(ALEX)
  })
})

it('a chat’s photos go with it, also those kept before the workspace was merged into this one', async () => {
  const s = await started()
  const old = `old-workspace/${s.id}/one.webp`
  s.files.set(old, new Uint8Array(1))
  s.files.set(`${WS}/${s.id}/two.webp`, new Uint8Array(1))
  s.files.set('old-workspace/another/three.webp', new Uint8Array(1))
  await addMessage(s.db as Db, await s.now(), { author: 'visitor', body: '', photos: [{ path: old, width: 1, height: 1 }] })
  await deleteThreads(s.db, [await s.now()])
  expect([...s.files.keys()]).toEqual(['old-workspace/another/three.webp'])
})

it('whoever has it is told of new words only when it isn’t on their screen', async () => {
  const s = await started()
  await chatAct(s.db, alex, s.id, { do: 'take' })
  await chatView(s.db, alex, s.id)
  const push = vi.fn(async () => null)
  await tellHolder(s.db, await s.site(), await s.now(), { push })
  expect(push).not.toHaveBeenCalled()
  vi.setSystemTime(NOW + 10_000)
  await tellHolder(s.db, await s.site(), await s.now(), { push })
  expect(push).toHaveBeenCalledTimes(1)
})
