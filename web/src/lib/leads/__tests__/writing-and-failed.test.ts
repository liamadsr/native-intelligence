/** A reply being written, stopped, and one that didn't reach them. */
import { describe, expect, it, vi } from 'vitest'
vi.mock('@/lib/writing/review', async (original) => ({ ...(await original<object>()), logRunUsage: vi.fn(async () => {}) }))
vi.mock('@/lib/customers/store', async (original) => ({ ...(await original<object>()), getBusinessProfile: vi.fn(async () => null) }))
import { leadTextFailed } from '../delivery'
import { failureOfCode, failureOfText, failureWords } from '../failure'
import { setLeadNumber } from '../number'
import { beingWritten, replyOf, stopLeadReply, writeLeadReply, WRITING_MS } from '../reply'
import { sendLeadReply } from '../send'
import { recordLeadContact } from '../store'
import { sendApprovedLeadReply } from '../approved-reply'
import { heldForLead, leadText, textDueLeads, type TextOwnerDeps } from '../text-owner'
import type { LeadRow } from '../types'
import { ANA, contact, later, lead, leadsDb, mailLead, T0, WS, type Tables } from './fixtures'

const row = (tables: Tables) => tables.lead[0] as unknown as LeadRow
const texter = (over: Partial<LeadRow> = {}) => lead({ source: 'text', guest_id: 'g-1', reach_phone: '+18455550163', reply_text: 'Hi Victor, Sunday at 1?', ...over })
const nobodyWaits = { wait: async () => {} }

describe('being written', () => {
  const deps = { gate: (async () => ({ blocked: null })) as never, plan: async () => false }

  it('shows while it runs, and not after', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    let during = false
    const run = vi.fn(async () => {
      during = beingWritten(row(tables))
      return { text: 'Hi Dana' }
    })
    expect(await writeLeadReply(db, lead(), { asked: false }, { ...deps, run: run as never })).toBe('written')
    expect(during).toBe(true)
    expect(row(tables)).toMatchObject({ writing_at: null, reply_text: 'Hi Dana' })
  })

  it('a write that fails or dies leaves the page free to ask again', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    await expect(writeLeadReply(db, lead(), { asked: true }, { ...deps, run: (async () => { throw new Error('down') }) as never })).rejects.toThrow('down')
    expect(row(tables).writing_at).toBeNull()
    expect(beingWritten(lead({ writing_at: new Date(Date.now() - WRITING_MS - 1000).toISOString() }))).toBe(false)
  })

  it('Stop throws the words away, and the agent starts no other by itself', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    const run = vi.fn(async () => {
      await stopLeadReply(db, row(tables))
      return { text: 'Hi Dana' }
    })
    expect(await writeLeadReply(db, lead(), { asked: true }, { ...deps, run: run as never })).toBe('stopped')
    expect(row(tables)).toMatchObject({ reply_text: null, writing_at: null, turn: 'yours' })
    expect(await writeLeadReply(db, row(tables), { asked: false }, { ...deps, run: run as never })).toBe('stopped')
    expect(run).toHaveBeenCalledTimes(1)
    // The person's own press still writes one.
    await new Promise((r) => setTimeout(r, 5))
    expect(await writeLeadReply(db, row(tables), { asked: true }, { ...deps, run: (async () => ({ text: 'Again' })) as never })).toBe('written')
  })

  it('a stopped mail draft is taken out of the mailbox too', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [mailLead()] })
    const discard = vi.fn(async () => true)
    const drafts = async () => {
      await stopLeadReply(db, row(tables))
      tables.email_draft.push({ id: 'dr-9', user_id: ANA, workspace_id: WS, provider_thread_id: 'th-1', status: 'pending_review', body_text: 'x', created_at: T0 })
      return { count: 1, drafts: [{ id: 'dr-9' }] }
    }
    expect(await writeLeadReply(db, mailLead(), { asked: true }, { ...deps, drafts: drafts as never, discard })).toBe('stopped')
    expect(discard).toHaveBeenCalledWith(expect.anything(), ANA, 'dr-9')
  })

  it('a text shows its answer being written at once; stopped, the answer is dropped and never sent', async () => {
    const { db, tables } = leadsDb({ contact: [contact()] })
    await recordLeadContact(db, { workspaceId: WS, contactId: 'c-dana', userId: ANA, source: 'text', at: new Date().toISOString(), guestId: 'g-1', offMail: true })
    expect(beingWritten(row(tables))).toBe(true)
    await stopLeadReply(db, row(tables))
    const text = vi.fn()
    // True: the caller sends nothing to the customer.
    expect(await heldForLead(db, 'g-1', 'Yes we do.', { text: text as never })).toBe(true)
    expect(row(tables).reply_text).toBeFalsy()
    expect(text).not.toHaveBeenCalled()
  })

  it('writing again after a Stop gets an answer again, which still waits for a yes', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead({ guest_id: 'g-1', source: 'text', writing_stopped_at: later(1) })] })
    await recordLeadContact(db, { workspaceId: WS, contactId: 'c-dana', userId: ANA, source: 'text', at: later(5), guestId: 'g-1', offMail: true })
    expect(await heldForLead(db, 'g-1', 'Yes we do.', { text: (async () => ({ sent: false, reason: 'no_phone' })) as never, hold: (async () => ({ ok: false, code: 'x' })) as never, away: async () => false, timeZone: async () => 'UTC', dealsOf: (async () => ({ deals: new Map(), pipelines: [] })) as never, now: new Date(later(6)) })).toBe(true)
    expect(row(tables)).toMatchObject({ reply_text: 'Yes we do.', turn: 'yours' })
  })
})

describe('didn’t reach them', () => {
  const send = (sent: object, over: Partial<LeadRow> = {}) => {
    const s = leadsDb({ contact: [contact({ next_followup_at: null })], lead: [texter(over)] })
    const text = vi.fn(async () => sent)
    return { ...s, text, go: () => sendLeadReply(s.db, row(s.tables), ANA, { draftId: null, text: 'Hi Victor, Sunday at 1?' }, { text: text as never }) }
  }

  it('says why, keeps the words and the clock', async () => {
    const s = send({ sent: false, reason: 'refused', code: 21614 })
    const res = await s.go()
    expect(res).toMatchObject({ ok: false, error: '(845) 555-0163 is a landline, so it can’t get texts. Your words are saved, and it’s still your turn.' })
    expect(row(s.tables)).toMatchObject({ reply_failed: 'landline', reply_text: 'Hi Victor, Sunday at 1?', turn: 'yours', waiting_since: T0, sending_at: null, send_ref: null })
  })

  it('one nobody can tell about is not called a failure', async () => {
    const s = send({ sent: false, reason: 'network' })
    await s.go()
    expect(row(s.tables)).toMatchObject({ reply_failed: null, send_ref: expect.any(String) })
  })

  it('one that goes out clears the last failure and remembers what was sent', async () => {
    const s = send({ sent: true, sid: 'SM1' }, { reply_failed: 'refused' })
    expect(await s.go()).toEqual({ ok: true })
    expect(row(s.tables)).toMatchObject({ turn: 'theirs', reply_failed: null, sent_sid: 'SM1', sent_text: 'Hi Victor, Sunday at 1?', sent_waiting_since: T0 })
  })

  it('a carrier that says so later: your turn again, waiting since they first asked, the follow-up taken back', async () => {
    const s = send({ sent: true, sid: 'SM1' })
    await s.go()
    expect(s.tables.contact[0].next_followup_at).toBeTruthy()
    expect(await leadTextFailed(s.db, 'SM1', 30006, nobodyWaits)).toBe(true)
    expect(row(s.tables)).toMatchObject({ turn: 'yours', waiting_since: T0, reply_text: 'Hi Victor, Sunday at 1?', reply_failed: 'landline', sent_sid: null, texted_at: null })
    expect(s.tables.contact[0].next_followup_at).toBeNull()
    // Said twice: once is enough.
    expect(await leadTextFailed(s.db, 'SM1', 30006, nobodyWaits)).toBe(false)
  })

  it('they wrote again since: their new message stands', async () => {
    const s = send({ sent: true, sid: 'SM1' })
    await s.go()
    await recordLeadContact(s.db, { workspaceId: WS, contactId: 'c-dana', userId: ANA, source: 'text', at: new Date(Date.now() + 1000).toISOString(), guestId: 'g-1', offMail: true })
    expect(await leadTextFailed(s.db, 'SM1', 30006, nobodyWaits)).toBe(false)
    expect(row(s.tables)).toMatchObject({ reply_failed: null, reply_text: null })
  })

  it('the owner is told it didn’t reach them, with nothing a yes would send', async () => {
    const failed = texter({ reply_failed: 'landline' })
    const s = leadsDb({ contact: [contact({ full_name: 'Victor Hale' })], lead: [failed] })
    const text = vi.fn(async (..._a: unknown[]) => ({ sent: true, sid: 'SM2' }))
    const hold = vi.fn()
    const deps: TextOwnerDeps = { text: text as never, hold: hold as never, timeZone: async () => 'UTC', dealsOf: (async () => ({ deals: new Map(), pipelines: [] })) as never, now: new Date(later(30)), away: async () => false }
    expect(await textDueLeads(s.db, [failed], deps)).toBe(1)
    const { body } = text.mock.calls[0][1] as { body: string }
    expect(body).toContain('Your reply didn’t reach Victor Hale')
    expect(body).not.toMatch(/reply yes/i)
    expect(hold).not.toHaveBeenCalled()
    expect(leadText(failed, 'Victor Hale', { group: 'yours', ask: null, timeZone: 'UTC' })).toBe(body)
  })

  it('knows a landline from a phone that is off, and an opt-out', () => {
    expect([21614, 30006, 30003, 21610, 30007, null].map(failureOfCode)).toEqual(['landline', 'landline', 'unreachable', 'opted_out', 'refused', 'refused'])
    expect(['network', 'unsubscribed', 'no_phone', 'daily_cap', 'lookup_failed'].map((r) => failureOfText(r))).toEqual([null, 'opted_out', 'no_number', 'daily_cap', 'refused'])
    expect(failureWords('landline', null)).toMatch(/^That number is a landline/)
  })
})

describe('another number', () => {
  const setup = () => leadsDb({ contact: [contact({ phone: '+18455550163' })], lead: [texter({ reply_failed: 'landline' })] })
  const guest = (over = {}) => (async () => ({ id: 'g-2', ownerUserId: ANA, state: 'active', optedOut: false, ...over })) as never

  it('one that never texted is for calling or copying: no text goes to it', async () => {
    const { db, tables } = setup()
    expect(await setLeadNumber(db, row(tables), '(845) 555-0177', { guestOf: (async () => null) as never })).toEqual({ ok: true })
    expect(row(tables)).toMatchObject({ reach_phone: '+18455550177', guest_id: null, reply_failed: null, reply_text: 'Hi Victor, Sunday at 1?' })
    expect(tables.contact[0].phone).toBe('+18455550163')
  })
  it('one that did text the business can be texted, unless it said STOP or is someone else’s', async () => {
    for (const [over, want] of [[{}, 'g-2'], [{ optedOut: true }, null], [{ ownerUserId: 'user-ben' }, null], [{ state: 'removed' }, null]] as const) {
      const { db, tables } = setup()
      await setLeadNumber(db, row(tables), '845 555 0177', { guestOf: guest(over) })
      expect(row(tables).guest_id).toBe(want)
    }
  })
  it('refuses the same number, and what isn’t one', async () => {
    const { db, tables } = setup()
    expect(await setLeadNumber(db, row(tables), '845-555-0163')).toMatchObject({ ok: false })
    expect(await setLeadNumber(db, row(tables), 'no')).toMatchObject({ ok: false })
  })
  it('takes back the yes asked for the old number, and never turns the reply into an email', async () => {
    const approval = { id: 'ap-1', status: 'pending', expires_at: later(9999) }
    const { db, tables } = leadsDb({ contact: [contact({ phone: '+18455550163' })], lead: [texter({ reply_failed: 'landline', approval_id: 'ap-1', reach_email: 'victor@example.com', provider_thread_id: 'th-1' })], tool_approval: [approval] })
    await setLeadNumber(db, row(tables), '845 555 0177', { guestOf: (async () => null) as never })
    expect(row(tables).approval_id).toBeNull()
    expect(Date.parse(tables.tool_approval[0].expires_at as string)).toBeLessThan(Date.now())
    expect(await replyOf(db, row(tables), ANA, { phone: null })).toMatchObject({ kind: 'copy', to: '(845) 555-0177', text: 'Hi Victor, Sunday at 1?' })
  })
  it('a yes only sends to where the owner was told it goes', async () => {
    const s = leadsDb({ contact: [contact()], lead: [texter()] })
    const text = vi.fn(async () => ({ sent: true, sid: 'SM1' }))
    const yes = (to: string) => sendApprovedLeadReply(s.db, { userId: ANA, workspaceId: WS, leadId: 'lead-1', lastContactAt: T0, text: 'Hi Victor, Sunday at 1?', to }, { text: text as never, timeZone: async () => 'UTC' })
    expect(await yes('(845) 555-0100')).toMatchObject({ success: false })
    expect(text).not.toHaveBeenCalled()
    expect(await yes('(845) 555-0163')).toMatchObject({ success: true })
  })
})

describe('things that happen at once', () => {
  it('they wrote again while a send was failing: the failure doesn’t land on the new message', async () => {
    const s = leadsDb({ contact: [contact()], lead: [texter()] })
    const text = vi.fn(async () => {
      await recordLeadContact(s.db, { workspaceId: WS, contactId: 'c-dana', userId: ANA, source: 'text', at: later(5), guestId: 'g-1', offMail: true })
      return { sent: false, reason: 'refused', code: 21614 }
    })
    await sendLeadReply(s.db, { ...row(s.tables) }, ANA, { draftId: null, text: 'Hi Victor, Sunday at 1?' }, { text: text as never })
    expect(row(s.tables)).toMatchObject({ reply_failed: null, reply_text: null, sending_at: null, send_ref: null })
  })
  it('a draft the mailbox kept is shown, not called stopped', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [mailLead()] })
    const drafts = async () => {
      await stopLeadReply(db, row(tables))
      return { count: 1, drafts: [{ id: 'dr-9' }] }
    }
    expect(await writeLeadReply(db, mailLead(), { asked: true }, { gate: (async () => ({ blocked: null })) as never, plan: async () => false, drafts: drafts as never, discard: async () => false })).toBe('written')
  })
})
