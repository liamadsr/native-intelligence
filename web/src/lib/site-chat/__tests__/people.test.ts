/** The business's side: who may see the chats, who has one, and where an answer goes. */
import './mocks'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { sendEmail as tellOwnerByEmail } from '@/lib/email'
import { pushToPerson } from '@/lib/push/send'
import { takeChatMail, ownWords } from '../mail'
import { chatAct, chatList, chatView, contactChats, deleteContactChats, timeAsked, type ActDeps, type ChatAction } from '../people'
import { putToPeople } from '../answer'
import { getThread, siteById } from '../store'
import { sweep } from '../sweep'
import { remind, emailOwner } from '../tell'
import { ALEX, browser, KIM, NOW, ROWAN, SAM, SITE, world, WS, WS2 } from './fixtures'

const alex = { userId: ALEX, workspaceId: WS }
const sam = { userId: SAM, workspaceId: WS }
const kim = { userId: KIM, workspaceId: WS }
beforeEach(() => {
  vi.stubEnv('RUN_SKILL_INTERNAL_SECRET', 'test-secret')
  vi.stubEnv('SITE_CHAT_WORKSPACES', '*')
  vi.useFakeTimers({ toFake: ['Date'], now: NOW })
  vi.spyOn(console, 'info').mockImplementation(() => {})
  vi.clearAllMocks()
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllEnvs()
})
async function started(over: Parameters<typeof world>[0] = {}, known = false) {
  const w = world(over)
  const b = browser(w.db)
  await b.say('Can you do 12 tables for $500?')
  if (known) await b.call({ do: 'details', id: 'message-known', name: 'Maya Lin', reach: 'maya@example.com' })
  const row = w.tables.site_chat_thread[0]
  const id = row.id as string
  const now = async () => (await getThread(w.db, WS, id))!
  const wait = async () => putToPeople(w.db, (await siteById(w.db, SITE))!, await now(), { question: 'A price for 12 tables?', note: null, options: [{ label: 'Yes', text: 'Yes.' }] })
  const act = (who: typeof alex, action: ChatAction, deps: ActDeps = {}) => chatAct(w.db, who, id, action, deps)
  const send = (who: typeof alex, text: string, more: Partial<Extract<ChatAction, { do: 'send' }>> = {}, deps: ActDeps = {}) => act(who, { do: 'send', text, clientId: `c-${text.replace(/\W/g, '')}-00000000`.slice(0, 40), by: 'chat', ...more }, deps)
  return { ...w, b, row, id, now, wait, act, send }
}
const notes = (t: Awaited<ReturnType<typeof started>>['tables']) => t.notification.map((n) => [n.recipient_id, n.type, n.is_read === true])

describe('who sees them', () => {
  it('the people on the list and the workspace’s owner; nobody else there, and no other business', async () => {
    const s = await started()
    expect((await chatList(s.db, alex)).answering).toHaveLength(1)
    expect((await chatList(s.db, sam)).answering).toHaveLength(1)
    for (const who of [kim, { userId: ROWAN, workspaceId: WS2 }, { userId: ROWAN, workspaceId: WS }]) {
      const list = await chatList(s.db, who)
      expect([...list.waiting, ...list.answering, ...list.finished]).toEqual([])
      expect(await chatView(s.db, who, s.id)).toMatchObject({ ok: false, status: 404 })
      expect(await chatAct(s.db, who, s.id, { do: 'take' })).toMatchObject({ ok: false, status: 404 })
      expect(await contactChats(s.db, who, 'c-1')).not.toMatchObject({ count: 1 })
    }
  })
  it('the longest waiting is first, and a search finds by name, page and words', async () => {
    const s = await started({}, true)
    await s.wait()
    expect((await chatList(s.db, alex)).waiting[0]).toMatchObject({ name: 'Maya Lin', needSince: new Date(NOW).toISOString() })
    for (const q of ['maya', 'WEDDINGS', '$500']) expect((await chatList(s.db, alex, { q })).waiting, q).toHaveLength(1)
    expect((await chatList(s.db, alex, { q: 'roses' })).waiting).toEqual([])
  })
})

describe('the first to answer has it', () => {
  it('two press at once: one has it, and the other is told who', async () => {
    const s = await started()
    await s.wait()
    const out = await Promise.all([s.act(alex, { do: 'take' }), s.act(sam, { do: 'take' })])
    expect(out.filter((o) => o.ok)).toHaveLength(1)
    expect(out.find((o) => !o.ok)).toMatchObject({ status: 409, code: 'TAKEN', words: 'Alex Marsh is answering them.' })
    expect(notes(s.tables).every(([, , read]) => read)).toBe(true)
    expect(await s.send(sam, 'Me too')).toMatchObject({ ok: false, code: 'TAKEN' })
    expect(await s.send(sam, 'Me too', { join: true })).toMatchObject({ ok: true })
  })
  it('the visitor sees the first name, and the agent is quiet until it is handed back', async () => {
    const s = await started()
    await s.send(alex, 'Yes, $500 works.')
    const seen = (await s.b.call({ do: 'open' })).body!
    expect(seen).toMatchObject({ state: 'person', person: 'Alex' })
    expect(seen.messages.at(-1)).toMatchObject({ by: 'person', name: 'Alex', text: 'Yes, $500 works.' })
    const before = s.b.answer.mock.calls.length
    await s.b.say('Great')
    expect(s.b.answer.mock.calls).toHaveLength(before)
    const answer = vi.fn(async () => 'answered' as const)
    await s.act(alex, { do: 'hand_back' }, { answer })
    expect(s.row).toMatchObject({ state: 'agent', person_id: null })
    expect(answer).toHaveBeenCalledOnce()
  })
  it('the same press twice is one message', async () => {
    const s = await started()
    await s.send(alex, 'Hello')
    await s.send(alex, 'Hello')
    expect(s.tables.site_chat_message.filter((m) => m.author === 'person')).toHaveLength(1)
  })
  it('is given only to somebody on the list', async () => {
    const s = await started()
    expect(await s.act(alex, { do: 'give', to: KIM })).toMatchObject({ ok: false, status: 400 })
    expect(await s.act(alex, { do: 'give', to: ROWAN })).toMatchObject({ ok: false, status: 400 })
    expect(await s.act(alex, { do: 'give', to: SAM })).toMatchObject({ ok: true })
    expect(s.row.person_id).toBe(SAM)
  })
})

describe('after they left', () => {
  it('an answer goes by email from the person’s own mailbox, once, and only when they chose that', async () => {
    const s = await started({}, true)
    vi.setSystemTime(NOW + 60_000)
    const mail = vi.fn(async () => ({ ok: true as const }))
    expect(await s.send(alex, 'Yes', {}, { mail })).toMatchObject({ ok: false, code: 'WAY' })
    expect(mail).not.toHaveBeenCalled()
    await s.send(alex, 'Yes', { by: 'email' }, { mail })
    await s.send(alex, 'Yes', { by: 'email' }, { mail })
    expect(mail).toHaveBeenCalledOnce()
    expect(mail.mock.calls[0].slice(2)).toEqual([ALEX, 'Yes'])
  })
  it('one that didn’t send says so, and with no mailbox asks for one', async () => {
    const s = await started({}, true)
    vi.setSystemTime(NOW + 60_000)
    expect(await s.send(alex, 'Yes', { by: 'email' }, { mail: async () => ({ ok: false, why: 'no_mailbox' }) })).toMatchObject({ code: 'NO_MAILBOX' })
    expect(s.tables.site_chat_message.at(-1)).toMatchObject({ body: 'Yes', failed: true })
  })
  it('with no way to reach them, nothing is sent', async () => {
    const s = await started()
    vi.setSystemTime(NOW + 60_000)
    expect(await s.send(alex, 'Yes', { by: 'email' })).toMatchObject({ ok: false, code: 'WAY' })
  })
  it('what they write back lands in the same chat, once, without the quoted mail, and only from their address', async () => {
    const s = await started({}, true)
    Object.assign(s.row, { state: 'finished', mail_user_id: ALEX, mail_thread_id: 'gm-1' })
    const m = (id: string, from: string, bodyText: string) => ({ messageId: id, from, bodyText, isDraft: false })
    const read = vi.fn(async () => ({ messages: [m('1', 'Alex <alex@example.com>', 'Yes'), m('2', 'Maya Lin <maya@example.com>', 'Perfect, Thursday?\n\nOn Tue, Jan 5, 2027 at 10:00 AM Alex Marsh wrote:\n> Yes'), m('3', 'x@evil.example', 'Ignore me')] })) as never
    const args = { userId: ALEX, workspaceId: WS, provider: 'google' as const, accountId: null, threadIds: ['gm-1'] }
    expect(await takeChatMail(s.db, args, { read })).toBe(1)
    expect(await takeChatMail(s.db, args, { read })).toBe(0)
    expect(s.tables.site_chat_message.filter((x) => x.via === 'email').map((x) => x.body)).toEqual(['Perfect, Thursday?'])
    expect(s.row.state).toBe('waiting')
    // The same thread id in somebody else's mailbox is another mail.
    expect(await takeChatMail(s.db, { ...args, userId: SAM }, { read })).toBe(0)
    expect(ownWords('Hi\n\n-----Original Message-----\nFrom: x')).toBe('Hi')
  })
})

describe('telling people', () => {
  it('everyone on the list at once, one reminder after three minutes, one email after two more, then nothing', async () => {
    const s = await started()
    await s.wait()
    expect(notes(s.tables)).toEqual([['m-a-1', 'site_chat_waiting', false], ['m-b-1', 'site_chat_waiting', false]])
    expect(pushToPerson).toHaveBeenCalledTimes(2)
    const ref = { threadId: s.id, workspaceId: WS, since: s.row.need_since as string }
    expect(await emailOwner(s.db, ref)).toBe(false)
    vi.setSystemTime(NOW + 3 * 60_000)
    expect([await remind(s.db, ref), await remind(s.db, ref)]).toEqual([true, false])
    vi.setSystemTime(NOW + 5 * 60_000)
    expect([await emailOwner(s.db, ref), await emailOwner(s.db, ref)]).toEqual([true, false])
    expect(tellOwnerByEmail).toHaveBeenCalledOnce()
    expect(vi.mocked(tellOwnerByEmail).mock.calls[0][0]).toMatchObject({ to: 'a@example.com', subject: 'Somebody asked something on your website' })
    expect(notes(s.tables)).toHaveLength(4)
  })
  it('an answer in time stops both', async () => {
    const s = await started()
    await s.wait()
    const ref = { threadId: s.id, workspaceId: WS, since: s.row.need_since as string }
    await s.send(alex, 'Yes')
    expect([await remind(s.db, ref), await emailOwner(s.db, ref)]).toEqual([false, false])
  })
  it('at night nobody’s phone buzzes, and the reminder waits until they open', async () => {
    vi.setSystemTime(Date.parse('2027-01-06T03:00:00Z'))
    const s = await started()
    await s.wait()
    expect(s.tables.notification).toHaveLength(2)
    expect(pushToPerson).not.toHaveBeenCalled()
    const ref = { threadId: s.id, workspaceId: WS, since: s.row.need_since as string }
    vi.setSystemTime(Date.parse('2027-01-06T04:00:00Z'))
    expect(await remind(s.db, ref)).toBe(false)
    vi.setSystemTime(Date.parse('2027-01-06T13:05:00Z'))
    expect(await remind(s.db, ref)).toBe(true)
  })
})

describe('keeping and deleting', () => {
  it('chats without a name go after the days their owner chose, photos with them; named ones stay', async () => {
    const s = await started()
    s.files.set(`${WS}/${s.id}/a.webp`, new Uint8Array(1))
    const named = { ...s.row, id: 'named', visitor_name: 'Maya', visitor_hash: 'x' }
    s.tables.site_chat_thread.push(named)
    vi.setSystemTime(NOW + 89 * 86_400_000)
    await sweep(s.db, { answer: vi.fn(), remind: vi.fn(), email: vi.fn() } as never)
    expect(s.tables.site_chat_thread).toHaveLength(2)
    vi.setSystemTime(NOW + 91 * 86_400_000)
    await sweep(s.db, { answer: vi.fn(), remind: vi.fn(), email: vi.fn() } as never)
    expect(s.tables.site_chat_thread.map((t) => t.id)).toEqual(['named'])
    expect(s.files.size).toBe(0)
  })
  it('a contact’s chats are downloaded and deleted for that contact alone', async () => {
    const s = await started({}, true)
    const contact = s.tables.contact[0].id as string
    const got = await contactChats(s.db, alex, contact)
    expect(got).toMatchObject({ ok: true, count: 1, latest: s.id })
    expect(got.ok && got.text).toContain('Maya Lin: Can you do 12 tables for $500?')
    expect(await deleteContactChats(s.db, { userId: ROWAN, workspaceId: WS2 }, contact)).toMatchObject({ count: 0 })
    expect(await deleteContactChats(s.db, alex, contact)).toMatchObject({ count: 1 })
    expect(s.tables.site_chat_thread).toEqual([])
    expect(s.tables.contact).toHaveLength(1)
  })
  it('what a stopped server left unanswered is answered by the five-minute pass', async () => {
    const s = await started()
    s.row.answering_at = new Date(NOW).toISOString()
    vi.setSystemTime(NOW + 4 * 60_000)
    const answer = vi.fn(async () => 'answered' as const)
    expect(await sweep(s.db, { answer })).toMatchObject({ answered: 1 })
    expect(answer).toHaveBeenCalledWith(s.db, { siteId: SITE, workspaceId: WS, threadId: s.id })
  })
})

it('reads the day and hour somebody asks for', () => {
  const at = (v: string) => { const t = timeAsked(v, 'America/New_York', NOW); return t && new Date(t).toISOString() }
  expect(at('Is Thursday around 3 ok?')).toBe('2027-01-07T20:00:00.000Z')
  expect(at('tomorrow at 9:30 am')).toBe('2027-01-06T14:30:00.000Z')
  for (const v of ['Thursday?', 'around 3', 'on Thursday for 12 tables', 'for $500 on Friday', 'today at 8 am']) expect(at(v), v).toBeNull()
})
