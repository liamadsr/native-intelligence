/** What a visitor's browser may do: whose chat it reaches, how much it may send, and what it never gets to see. */
import './mocks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { chatAct, chatView } from '../people'
import { bootChat, visitorCall } from '../visitor'
import { LIMITS } from '../types'
import { ALEX, browser, KEY, KEY2, nextId, NOW, ORIGIN, ORIGIN2, ROWAN, SITE, SITE2, solve, VISITOR2, world, WS, WS2 } from './fixtures'

const on = { on: () => true }
beforeEach(() => {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-secret')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'info').mockImplementation(() => {})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
})
const boot = (db: ReturnType<typeof world>['db'], origin: string | null, key = KEY, deps = on) => bootChat(new Request(`https://app.example/api/site-chat/${key}`, { headers: origin ? { origin } : {} }), key, db, deps)

describe('the button', () => {
  it('is given to the business’s own website alone', async () => {
    const { db } = world()
    const ok = await boot(db, ORIGIN)
    expect(ok.status).toBe(200)
    expect(ok.headers.get('access-control-allow-origin')).toBe(ORIGIN)
    expect(Object.keys(await ok.json()).sort()).toEqual(['color', 'ink', 'label', 'name', 'pass'])
    for (const o of [ORIGIN2, 'https://fernhill.example.evil.example', 'http://fernhill.example', 'null', null]) {
      const res = await boot(db, o)
      expect(res.status, String(o)).toBe(403)
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    }
  })
  it('isn’t there when the chat is off, unknown, or not for this workspace', async () => {
    expect((await boot(world({ site: { state: 'off' } }).db, ORIGIN)).status).toBe(404)
    expect((await boot(world().db, ORIGIN, 'x'.repeat(24))).status).toBe(404)
    expect((await boot(world().db, ORIGIN, KEY, { on: () => false })).status).toBe(404)
  })
  it('notes that the website asked, and that a missing one is back', async () => {
    const { db, tables } = world({ site: { gone_at: '2027-01-01T00:00:00Z', told_gone_at: '2027-01-02T00:00:00Z' } })
    await boot(db, ORIGIN)
    expect(tables.site_chat[0]).toMatchObject({ seen_at: new Date(NOW).toISOString(), gone_at: null, told_gone_at: null })
  })
})

describe('the pass', () => {
  it('opens only the chat it was made for, while its website is on the list', async () => {
    const { db, tables } = world()
    const b = browser(db)
    expect((await b.call({ do: 'open' })).status).toBe(200)
    expect((await b.call({ do: 'open', pass: `${b.pass}x` })).status).toBe(401)
    // Another business's key with this pass.
    expect((await browser(db, { key: KEY2 }).call({ do: 'open' })).status).toBe(401)
    tables.site_chat[0].origins = ['https://moved.example']
    expect((await b.call({ do: 'open' })).body?.code).toBe('CLOSED')
  })
  it('ends after twelve hours', async () => {
    const b = browser(world().db)
    vi.setSystemTime(NOW + 12 * 3_600_000 + 1)
    expect((await b.call({ do: 'open' })).status).toBe(401)
  })
})

describe('a first message', () => {
  it('starts a chat with its page, without the end of the address, and goes to the agent', async () => {
    const { db, tables } = world()
    const b = browser(db)
    expect((await b.say('Do you deliver?')).status).toBe(200)
    expect(tables.site_chat_thread).toHaveLength(1)
    expect(tables.site_chat_thread[0]).toMatchObject({ workspace_id: WS, page_url: `${ORIGIN}/weddings`, page_title: 'Weddings', last_text: 'Do you deliver?' })
    expect(JSON.stringify(tables)).not.toContain('203.0.113.7')
    expect(JSON.stringify(tables.site_chat_thread)).not.toContain('v'.repeat(32))
    expect(b.answer).toHaveBeenCalledOnce()
  })
  it('from a script: a filled hidden field is answered and dropped; no check or too fast is refused', async () => {
    const { db, tables } = world()
    const b = browser(db)
    expect(await b.say('Buy followers', { website: 'https://spam.example' })).toEqual({ status: 200, body: { ok: true } })
    expect((await b.say('Hi', { check: 'no' })).body?.code).toBe('CHECK')
    expect((await b.say('Hi', { after: 100 })).body?.code).toBe('CHECK')
    expect((await b.say('Hi', { after: undefined })).body?.code).toBe('CHECK')
    expect(tables.site_chat_thread).toEqual([])
  })
  it('a check is good for its own message only', async () => {
    const b = browser(world().db)
    const id = nextId()
    const check = solve(b.pass, id)
    expect((await b.call({ do: 'send', id: nextId(), text: 'Hi', after: 4000, check })).body?.code).toBe('CHECK')
  })
  it('sent twice because the answer was lost is one message', async () => {
    const { db, tables } = world()
    const b = browser(db)
    const id = nextId()
    const body = { do: 'send', id, text: 'Hello', after: 4000, check: solve(b.pass, id) }
    await b.call(body)
    expect((await b.call(body)).status).toBe(200)
    expect(tables.site_chat_message).toHaveLength(1)
    expect(b.answer).toHaveBeenCalledOnce()
  })
})

describe('limits', () => {
  it('2,000 characters a message', async () => {
    const b = browser(world().db)
    expect((await b.say('a'.repeat(LIMITS.chars))).status).toBe(200)
    expect((await b.say('a'.repeat(LIMITS.chars + 1))).status).toBe(400)
    expect((await b.call({ do: 'send', text: 'a'.repeat(70_000) })).status).toBe(400)
  })
  it('30 an hour and 60 a day for one visitor', async () => {
    const { db, tables } = world()
    const b = browser(db)
    const burst = async () => {
      let ok = 0
      for (let i = 0; i < 35; i++) if ((await b.say(`Message ${i}`)).status === 200) ok++
      return ok
    }
    expect(await burst()).toBe(30)
    expect((await b.say('More')).body?.code).toBe('RATE_LIMITED')
    vi.setSystemTime(NOW + 3_600_000)
    expect(await burst()).toBe(30)
    vi.setSystemTime(NOW + 2 * 3_600_000)
    expect(await burst()).toBe(0)
    expect(tables.site_chat_message).toHaveLength(60)
  })
  it('a new id for every message doesn’t help: the connection is counted too', async () => {
    const { db, tables } = world()
    let ok = 0
    for (let i = 0; i < 20; i++) if ((await browser(db, { visitor: String(i).padStart(32, '0') }).say('Hi')).status === 200) ok++
    expect(ok).toBe(LIMITS.newChatsPerConnectionHour)
    expect(tables.site_chat_thread).toHaveLength(LIMITS.newChatsPerConnectionHour)
    // Somebody else is not held up by it.
    expect((await browser(db, { visitor: VISITOR2, ip: '198.51.100.4' }).say('Hi')).status).toBe(200)
  })
  it('a forged forwarded address is not where they are', async () => {
    const { db } = world()
    const statuses: number[] = []
    for (let i = 0; i < 14; i++) {
      const visitor = String(i).padStart(32, '0')
      const b = browser(db, { visitor })
      const id = nextId()
      const res = await visitorCall(new Request('https://app.example/x', { method: 'POST', headers: { 'content-type': 'application/json', 'x-real-ip': '203.0.113.7', 'x-forwarded-for': `10.0.0.${i}` }, body: JSON.stringify({ pass: b.pass, visitor, do: 'send', id, text: 'Hi', after: 4000, check: solve(b.pass, id) }) }), KEY, db, b.deps)
      statuses.push(res.status)
    }
    expect(statuses.filter((s) => s === 429)).toHaveLength(2)
  })
})

describe('what is never kept or passed on', () => {
  it('a card number: removed before anything is stored, and the agent isn’t asked', async () => {
    const { db, tables } = world()
    const b = browser(db)
    const { body } = await b.say('My card is 4242 4242 4242 4242, ok?')
    expect(JSON.stringify(tables)).not.toMatch(/4242/)
    expect(tables.site_chat_message[0].body).toBe('My card is [card number removed], ok?')
    expect(JSON.stringify(body)).toContain('Please don’t send card numbers here')
    expect(b.answer).not.toHaveBeenCalled()
  })
  it('what the agent asked its people, their summary and the ids of people never reach the visitor', async () => {
    const { db, tables } = world()
    const b = browser(db)
    await b.say('Can I get 20% off?')
    Object.assign(tables.site_chat_thread[0], { state: 'person', person_id: ALEX, summary: 'Haggling again', need: { question: 'Discount?', note: 'Seems cheap', options: [] } })
    tables.site_chat_message.push({ id: 900, workspace_id: WS, thread_id: tables.site_chat_thread[0].id, author: 'agent', body: 'I’ve asked.', photos: [], extra: { asked: 'Discount for a cheap one?' }, via: 'chat', created_at: new Date(NOW).toISOString() })
    tables.site_chat_message.push({ id: 901, workspace_id: WS, thread_id: tables.site_chat_thread[0].id, author: 'note', person_id: ALEX, body: '', photos: [], extra: { note: 'contact' }, via: 'chat', created_at: new Date(NOW).toISOString() })
    const text = JSON.stringify((await b.call({ do: 'open' })).body)
    for (const secret of ['Haggling', 'cheap', ALEX, 'Marsh', WS, tables.site_chat_thread[0].id as string]) expect(text).not.toContain(secret)
    expect(text).toContain('"person":"Alex"')
  })
})

describe('one visitor, one business', () => {
  it('another visitor, or the same browser on another business’s website, sees nothing of it', async () => {
    const { db, tables } = world()
    await browser(db).say('My address is 12 Elm Street')
    for (const b of [browser(db, { visitor: VISITOR2 }), browser(db, { key: KEY2, site: SITE2, origin: ORIGIN2 })]) {
      expect((await b.call({ do: 'open' })).body?.messages).toEqual([])
      expect((await b.call({ do: 'time', start: '2027-01-06T15:00:00Z' })).status).toBe(400)
      expect((await b.call({ do: 'leave' })).status).toBe(204)
    }
    expect(tables.site_chat_thread[0].visitor_left_at ?? null).toBeNull()
    await browser(db, { key: KEY2, site: SITE2, origin: ORIGIN2 }).say('Hello there')
    expect(tables.site_chat_thread.map((t) => t.workspace_id)).toEqual([WS, WS2])
    expect(tables.site_chat_thread[0].visitor_hash).not.toBe(tables.site_chat_thread[1].visitor_hash)
  })
  it('a photo of somebody else’s chat can’t be put in a message', async () => {
    const { db, tables } = world()
    const b = browser(db)
    await b.say('Look', { photos: [{ path: `${WS2}/some-thread/${crypto.randomUUID()}.webp`, width: 10, height: 10 }] })
    expect(tables.site_chat_message[0].photos).toEqual([])
  })
  it('the other business can neither read nor do anything with it', async () => {
    const { db, tables } = world()
    await browser(db).say('Private words')
    const id = tables.site_chat_thread[0].id as string
    const rowan = { userId: ROWAN, workspaceId: WS2 }
    expect(await chatView(db, rowan, id)).toMatchObject({ ok: false, status: 404 })
    for (const action of [{ do: 'take' }, { do: 'finish' }, { do: 'block' }, { do: 'delete' }, { do: 'send', text: 'Hi', clientId: 'abcdefgh1', by: 'chat' }] as const) expect(await chatAct(db, rowan, id, action)).toMatchObject({ ok: false, status: 404 })
    // Their own user with this workspace's id: not a member, so nothing.
    expect(await chatView(db, { userId: ROWAN, workspaceId: WS }, id)).toMatchObject({ ok: false, status: 404 })
    expect(tables.site_chat_thread[0].state).toBe('agent')
  })
})

describe('leaving a name', () => {
  it('makes one lead, and the same person by another way in is not a second', async () => {
    const { db, tables } = world()
    const b = browser(db)
    await b.say('What about 12 tables?')
    expect((await b.call({ do: 'details', id: nextId(), name: '', reach: 'maya@example.com' })).body?.code).toBe('NAME')
    expect((await b.call({ do: 'details', id: nextId(), name: 'Maya Lin', reach: 'maya' })).body?.code).toBe('REACH')
    expect((await b.call({ do: 'details', id: nextId(), name: 'Maya Lin', reach: 'Maya@example.com' })).status).toBe(200)
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead[0]).toMatchObject({ workspace_id: WS, source: 'chat' })
    await b.say('And can you come Thursday?')
    await browser(db, { visitor: VISITOR2, ip: '198.51.100.4' }).call({ do: 'details', id: 'message-other', name: 'Maya Lin', reach: 'maya@example.com', text: 'Me again', check: solve(browser(db).pass, 'message-other') })
    expect(tables.contact).toHaveLength(1)
    expect(tables.lead).toHaveLength(1)
  })
})

describe('blocked', () => {
  it('a blocked visitor finds the chat closed for thirty days, on that browser and that connection', async () => {
    const { db, tables } = world()
    const b = browser(db)
    await b.say('Rude words')
    await chatAct(db, { userId: ALEX, workspaceId: WS }, tables.site_chat_thread[0].id as string, { do: 'block' })
    expect((await b.say('More')).body?.code).toBe('CLOSED')
    expect((await browser(db, { visitor: VISITOR2 }).call({ do: 'open' })).body?.code).toBe('CLOSED')
    expect((await browser(db, { ip: '198.51.100.9', visitor: VISITOR2 }).call({ do: 'open' })).status).toBe(200)
    vi.setSystemTime(NOW + 31 * 86_400_000)
    expect((await browser(db).call({ do: 'open' })).status).toBe(200)
  })
})

describe('the owner’s try', () => {
  it('works before the chat is on, tells nobody and leaves no lead', async () => {
    const { db, tables } = world({ site: { state: 'setup' } })
    expect((await browser(db).call({ do: 'open' })).body?.code).toBe('CLOSED')
    const b = browser(db, { trial: ALEX, origin: 'trial' })
    await b.say('Discount?', { check: undefined, after: undefined })
    await b.call({ do: 'details', id: nextId(), name: 'Alex', reach: 'alex@example.com' })
    expect(tables.site_chat_thread).toHaveLength(1)
    expect(tables.site_chat_thread[0].trial).toBe(true)
    expect([tables.lead, tables.contact, tables.notification]).toEqual([[], [], []])
    expect(await chatView(db, { userId: ALEX, workspaceId: WS }, tables.site_chat_thread[0].id as string)).toMatchObject({ ok: false })
    expect((await b.call({ do: 'fresh' })).body?.messages).toEqual([])
    expect(tables.site_chat_thread).toEqual([])
    expect((await browser(db).call({ do: 'fresh' })).status).toBe(403)
  })
  it('and only there is it shown what would have been asked', async () => {
    const { db, tables } = world()
    const b = browser(db, { trial: ALEX, origin: 'trial', deps: { answer: vi.fn(async () => 'nothing' as const) } })
    await b.say('Discount?')
    tables.site_chat_message.push({ id: 900, workspace_id: WS, thread_id: tables.site_chat_thread[0].id, author: 'agent', body: 'I’ve asked.', photos: [], extra: { asked: 'A discount?' }, via: 'chat', created_at: new Date(NOW).toISOString() })
    expect((await b.call({ do: 'open' })).body?.messages.at(-1)).toMatchObject({ asked: 'A discount?' })
  })
})

