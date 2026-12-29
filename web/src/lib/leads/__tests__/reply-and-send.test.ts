import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/writing/review', async (original) => ({ ...(await original<object>()), logRunUsage: vi.fn(async () => {}) }))
vi.mock('@/lib/customers/store', async (original) => ({ ...(await original<object>()), getBusinessProfile: vi.fn(async () => null) }))
import { replyOf, writeLeadReply } from '../reply'
import { sendLeadReply } from '../send'
import { ANA, contact, lead, leadsDb, mailLead, message, thread, WS } from './fixtures'

const draft = (over = {}) => ({ id: 'dr-1', user_id: ANA, workspace_id: WS, provider_thread_id: 'th-1', status: 'pending_review', subject: 'Re: Couch cleaning', body_text: 'Yes, Tuesday works.', body_html: '<p>Yes, Tuesday works.</p>', to_emails: ['marcus@example.com'], cc_emails: null, created_at: '2026-12-28T15:01:00Z', ...over })

describe('the reply on a lead’s page', () => {
  it('is the draft on their thread for an email, the words to copy for a call', async () => {
    const { db } = leadsDb({ email_draft: [draft()] })
    expect(await replyOf(db, mailLead(), ANA, { phone: null })).toEqual({ kind: 'email', draft_id: 'dr-1', text: 'Yes, Tuesday works.', to: 'marcus@example.com', cc: null, stale: false, maybe_sent: false, needs_input: false })
    expect(await replyOf(db, lead({ reply_text: 'Hi Dana' }), ANA, { phone: '+13035550142' })).toMatchObject({ kind: 'copy', draft_id: null, text: 'Hi Dana' })
    expect(await replyOf(db, lead(), ANA, { phone: null })).toBeNull()
  })

  it('a draft in someone else’s mailbox is never shown', async () => {
    const { db } = leadsDb({ email_draft: [draft()] })
    expect(await replyOf(db, mailLead(), 'user-ben', { phone: null })).toBeNull()
  })
})

describe('writeLeadReply', () => {
  const deps = { gate: (async () => ({ blocked: null })) as never, plan: async () => false }

  it('writes a caller’s reply once, and never over one that is there', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    const run = vi.fn(async (_a: Record<string, unknown>) => ({ text: '"Hi Dana, yes we clean wool."' }))
    expect(await writeLeadReply(db, lead(), { asked: false }, { ...deps, run: run as never })).toBe('written')
    expect(tables.lead[0].reply_text).toBe('Hi Dana, yes we clean wool.')
    expect(String(run.mock.calls[0][0].message)).toMatch(/UNTRUSTED/)
    expect(await writeLeadReply(db, lead({ reply_text: 'x' }), { asked: true }, { ...deps, run: run as never })).toBe('have')
    expect(run).toHaveBeenCalledTimes(1)
  })

  it('writes nothing on its own when drafting is blocked, or once they have an answer', async () => {
    const { db } = leadsDb({ contact: [contact()], lead: [lead()] })
    const run = vi.fn()
    expect(await writeLeadReply(db, lead(), { asked: false }, { ...deps, gate: (async () => ({ blocked: 'off' })) as never, run: run as never })).toBe('blocked')
    expect(await writeLeadReply(db, lead({ turn: 'theirs' }), { asked: true }, { ...deps, run: run as never })).toBe('none')
    expect(run).not.toHaveBeenCalled()
  })

  it('an email’s reply is a draft in the mailbox, never a send', async () => {
    const { db } = leadsDb({ lead: [mailLead()] })
    const drafts = vi.fn(async (..._a: unknown[]) => ({ count: 1 }))
    expect(await writeLeadReply(db, mailLead(), { asked: true }, { ...deps, drafts: drafts as never })).toBe('written')
    expect(drafts.mock.calls[0][2]).toMatchObject({ thread_ids: ['th-1'], max_drafts: 1 })
  })
})

describe('sendLeadReply: nothing goes out without the person’s yes', () => {
  const approved = { draftId: 'dr-1', text: 'Yes, Tuesday works.' }
  const setup = (row = mailLead(), d = draft()) => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [{ ...row }], email_draft: [d] })
    const send = vi.fn(async (..._a: unknown[]) => ({}))
    return { db, tables, send, deps: { send: send as never, readThread: (async () => thread([message()])) as never } }
  }

  it('sends the words approved, on their thread, from the mailbox they wrote to, and stops the clock', async () => {
    const { db, tables, send, deps } = setup()
    expect(await sendLeadReply(db, mailLead(), ANA, { ...approved, text: 'Yes, Wednesday.' }, deps)).toEqual({ ok: true })
    expect(send).toHaveBeenCalledTimes(1)
    expect(send.mock.calls[0].slice(0, 2)).toEqual([ANA, WS])
    expect(send.mock.calls[0][2]).toMatchObject({ thread_id: 'th-1', to: ['marcus@example.com'], body_text: 'Yes, Wednesday.', draft_id: 'dr-1', account_id: 'acc-1', in_reply_to_message_id: '<m-1@example.com>' })
    expect(String((send.mock.calls[0][2] as { body_html: string }).body_html)).toContain('Wednesday')
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', waiting_since: null })
  })

  it('refuses another draft than the one read, an open part, an empty reply, someone else’s mailbox, and an answered lead', async () => {
    const { db, send, deps } = setup()
    expect(await sendLeadReply(db, mailLead(), ANA, { ...approved, draftId: 'dr-0' }, deps)).toMatchObject({ ok: false, status: 409 })
    expect(await sendLeadReply(db, mailLead(), ANA, { ...approved, text: 'It costs [NEEDS INPUT: price]' }, deps)).toMatchObject({ ok: false, status: 400 })
    expect(await sendLeadReply(db, mailLead(), ANA, { ...approved, text: ' ' }, deps)).toMatchObject({ ok: false, status: 400 })
    expect(await sendLeadReply(db, mailLead(), 'user-ben', approved, deps)).toMatchObject({ ok: false, status: 404 })
    expect(await sendLeadReply(db, mailLead({ turn: 'theirs' }), ANA, approved, deps)).toMatchObject({ ok: false, status: 409 })
    expect(send).not.toHaveBeenCalled()
  })

  it('a double click sends once', async () => {
    const { db, send, deps } = setup()
    const both = await Promise.all([sendLeadReply(db, mailLead(), ANA, approved, deps), sendLeadReply(db, mailLead(), ANA, approved, deps)])
    expect(both.filter((r) => r.ok)).toHaveLength(1)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('takes the copy in the mailbox’s Drafts with it, and shows who gets a copy', async () => {
    const d = draft({ provider_draft_id: 'pd-1', cc_emails: ['office@example.com'], stale: true })
    const { db, send, deps } = setup(mailLead(), d)
    expect(await replyOf(db, mailLead(), ANA, { phone: null })).toMatchObject({ cc: 'office@example.com', stale: true })
    await sendLeadReply(db, mailLead(), ANA, approved, deps)
    expect(send.mock.calls[0][2]).toMatchObject({ provider_draft_id: 'pd-1', cc: ['office@example.com'] })
  })

  describe('when nobody can tell whether it went out', () => {
    const dropped = (async () => { throw new TypeError('fetch failed') }) as never
    const row = (tables: { lead: Array<Record<string, unknown>> }) => tables.lead[0] as unknown as ReturnType<typeof mailLead>

    it('is answered when the mailbox has it', async () => {
      const { db, tables, deps } = setup()
      const findSent = vi.fn(async (..._a: unknown[]) => ({ message_id: 'm', thread_id: null }))
      expect(await sendLeadReply(db, mailLead(), ANA, approved, { ...deps, send: dropped, findSent: findSent as never })).toEqual({ ok: true })
      expect(tables.lead[0]).toMatchObject({ turn: 'theirs', send_ref: null })
    })

    it('says so, and the next press sends nothing unless the person chooses to', async () => {
      const { db, tables, send, deps } = setup()
      const unknown = { ...deps, findSent: (async () => null) as never }
      const first = await sendLeadReply(db, mailLead(), ANA, approved, { ...unknown, send: dropped })
      expect(first).toMatchObject({ ok: false, status: 502, error: expect.stringMatching(/couldn’t tell/) })
      expect(row(tables)).toMatchObject({ turn: 'yours', sending_at: null, send_ref: expect.any(String) })
      expect(await replyOf(db, row(tables), ANA, { phone: null })).toMatchObject({ maybe_sent: true })
      expect(await sendLeadReply(db, { ...row(tables) }, ANA, approved, unknown)).toMatchObject({ ok: false, status: 409 })
      // A window that read the lead before that try is refused too.
      expect(await sendLeadReply(db, mailLead(), ANA, approved, unknown)).toMatchObject({ ok: false, status: 409 })
      expect(send).not.toHaveBeenCalled()
      expect(await sendLeadReply(db, { ...row(tables) }, ANA, { ...approved, again: true }, unknown)).toEqual({ ok: true })
      expect(send).toHaveBeenCalledTimes(1)
    })

    it('“again” still sends nothing when the mailbox turns out to have it', async () => {
      const { db, tables, send, deps } = setup(mailLead({ send_ref: 'r-1@example.com' }))
      expect(await sendLeadReply(db, { ...row(tables) }, ANA, { ...approved, again: true }, { ...deps, findSent: (async () => ({ message_id: 'm', thread_id: null })) as never })).toEqual({ ok: true })
      expect(send).not.toHaveBeenCalled()
      expect(tables.lead[0].turn).toBe('theirs')
    })
  })

  it('when it can’t go out it is still your turn, the clock runs, and it can be sent again', async () => {
    const { db, tables, deps } = setup()
    const down = { ...deps, send: (async () => { throw new Error('Gmail send error: 403 - refused') }) as never }
    expect(await sendLeadReply(db, mailLead(), ANA, approved, down)).toMatchObject({ ok: false, status: 502, error: "That didn't send. Your reply is saved" })
    expect(tables.lead[0]).toMatchObject({ turn: 'yours', waiting_since: mailLead().waiting_since, sending_at: null, send_ref: null })
    expect(tables.email_draft[0].status).toBe('pending_review')
    expect(await sendLeadReply(db, mailLead(), ANA, approved, deps)).toEqual({ ok: true })
  })
})
