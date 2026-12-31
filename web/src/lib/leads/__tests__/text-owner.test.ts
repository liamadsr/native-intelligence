/** A lead by text: the exact reply shown, sent on a yes and never without one; and one text when away. */
import { describe, expect, it, vi } from 'vitest'
import { awayText, leadsAway, tellAwayOnce } from '../away'
import { sendApprovedLeadReply } from '../approved-reply'
import { heldForLead, leadText, manyLeadsText, textDueLeads, type TextOwnerDeps } from '../text-owner'
import type { LeadReply, LeadRow } from '../types'
import { ANA, contact, lead, later, leadsDb, T0, WS, type Tables } from './fixtures'

const formLead = (over: Partial<LeadRow> = {}) => lead({ source: 'form', reach_email: 'priya@example.com', reply_text: 'Hi Priya, June 12 works.', request: 'Wedding flowers for 120 guests', ...over })
const NOON = new Date('2026-12-28T17:00:00.000Z')

function setup(rows: LeadRow[], opts: { settings?: object; away?: boolean; zone?: string; sent?: object; tables?: Tables } = {}) {
  const s = leadsDb({ contact: [contact({ full_name: 'Priya Raman' })], lead: rows as never, workspace: [{ id: WS, settings: { leads: opts.settings ?? {} } }], tool_approval: [], reach_notice: [], ...opts.tables })
  const text = vi.fn(async () => (opts.sent ?? { sent: true, sid: 'SM1' }) as never)
  const hold = vi.fn(async () => ({ ok: true, approvalId: 'ap-1', cardId: 'card-1' }) as never)
  const deps: TextOwnerDeps = { text: text as never, hold: hold as never, claimNotice: (async () => 'claimed') as never, timeZone: async () => opts.zone ?? 'America/New_York', dealsOf: (async () => ({ deals: new Map(), pipelines: [] })) as never, now: NOON, away: async () => opts.away ?? false }
  const bodies = () => text.mock.calls.map((c) => ((c as unknown[])[1] as { body: string }).body)
  return { ...s, text, hold, deps, bodies, run: () => textDueLeads(s.db, s.tables.lead as unknown as LeadRow[], deps) }
}

describe('the text about a lead', () => {
  it('shows the exact reply, asks for a YES, and goes once', async () => {
    const s = setup([formLead()])
    expect(await s.run()).toBe(1)
    expect(await s.run()).toBe(0)
    expect(s.bodies()).toHaveLength(1)
    expect(s.bodies()[0]).toContain('New lead from your website form: Priya Raman. Wedding flowers for 120 guests.')
    expect(s.bodies()[0]).toContain('“Hi Priya, June 12 works.”')
    expect(s.bodies()[0]).toContain('Reply YES to email it to Priya')
    expect(s.hold.mock.calls[0]).toMatchObject([{}, { toolName: 'send_lead_reply', input: { reply: 'Hi Priya, June 12 works.' }, context: { leadReply: { leadId: 'lead-1', lastContactAt: T0 } } }])
  })

  it('asks for no yes when the reply can’t be sent, has a gap, or is too long to read in a text', async () => {
    for (const over of [{ reach_email: null }, { reply_text: 'Hi, [NEEDS INPUT: price]' }, { reply_text: 'x'.repeat(1200) }]) {
      const s = setup([formLead(over)])
      await s.run()
      expect(s.hold, JSON.stringify(over).slice(0, 40)).not.toHaveBeenCalled()
      expect(s.bodies()[0]).not.toContain('Reply YES')
    }
  })

  it('a lead a day old is on the page, never a late text', async () => {
    const s = setup([formLead({ last_contact_at: later(-60 * 30) })])
    expect(await s.run()).toBe(0)
    expect(s.tables.lead[0].texted_at).toBeTruthy()
  })

  it('waits for the morning, and is tried again when the send fails for now', async () => {
    const night = setup([formLead()], { zone: 'Asia/Tokyo' })
    expect(await night.run()).toBe(0)
    expect(night.tables.lead[0].texted_at).toBeNull()
    const down = setup([formLead()], { sent: { sent: false, reason: 'network' } })
    await down.run()
    expect(down.tables.lead[0].texted_at).toBeNull()
  })

  it('texts nothing with the switch off, and keeps nothing for later', async () => {
    const s = setup([formLead()], { settings: { text_me: false } })
    await s.run()
    expect(s.text).not.toHaveBeenCalled()
    expect(s.tables.lead[0].texted_at).toBeTruthy()
  })

  it('a night’s worth is one text', async () => {
    const people = ['a', 'b', 'c', 'd'].map((n) => contact({ id: `c-${n}`, full_name: `Person ${n.toUpperCase()}` }))
    const s = setup(['a', 'b', 'c', 'd'].map((n) => formLead({ id: `lead-${n}`, contact_id: `c-${n}` })), { tables: { contact: people } })
    expect(await s.run()).toBe(1)
    expect(s.bodies()[0]).toContain('4 people got in touch')
  })

  it('a booking needs no answer; a stranger’s link is taken out', () => {
    expect(leadText(lead({ turn: 'theirs', waiting_since: null, booked_for: '2027-01-02T15:00:00Z', booked_what: 'Two rugs' }), 'Helen Osei', { group: 'booked', ask: null, timeZone: 'America/New_York' })).toBe('Helen Osei booked on your website for Sat, Jan 2, 10 AM: Two rugs. Nothing to answer. Reply STOP to opt out.')
    expect(leadText(formLead({ request: 'See https://bad.example/x now' }), 'Priya', { group: 'yours', ask: null, timeZone: 'UTC' })).not.toContain('bad.example')
    expect(manyLeadsText(['A', 'B', 'C', 'D', 'E'], 2)).toContain('and 2 more. 2 of them booked.')
  })
})

describe('the yes', () => {
  const args = (over = {}) => ({ userId: ANA, workspaceId: WS, leadId: 'lead-1', lastContactAt: T0, text: 'Hi Priya, June 12 works.', to: 'priya@example.com', ...over })
  const send = vi.fn(async () => ({ message_id: 'm', thread_id: 'th-9' }))
  const go = (rows: LeadRow[], over = {}) => {
    send.mockClear()
    const s = setup(rows)
    return sendApprovedLeadReply(s.db, args(over), { send: send as never, timeZone: async () => 'America/New_York', now: NOON }).then((r) => ({ r, ...s }))
  }

  it('sends those words to the customer’s own address, once', async () => {
    const { r, db, tables } = await go([formLead()])
    expect(r).toMatchObject({ success: true, said: expect.stringContaining('Sent to Priya at 12:00 PM') })
    expect(send.mock.calls[0]).toMatchObject([ANA, WS, { to: ['priya@example.com'], body_text: 'Hi Priya, June 12 works.' }])
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', provider_thread_id: 'th-9' })
    expect(await sendApprovedLeadReply(db, args(), { send: send as never })).toMatchObject({ success: false })
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('sends nothing when the reply changed, they wrote again, or it is someone else’s lead', async () => {
    for (const [rows, over] of [
      [[formLead({ reply_text: 'Another reply' })], {}],
      [[formLead({ last_contact_at: later(3) })], {}],
      [[formLead({ user_id: 'user-ben' })], {}],
      [[formLead({ turn: 'theirs', waiting_since: null })], {}],
    ] as Array<[LeadRow[], object]>) {
      const { r } = await go(rows, over)
      expect(r.success).toBe(false)
      expect(send).not.toHaveBeenCalled()
    }
  })
})

describe('someone who texts the business', () => {
  it('gets the assistant’s answer only on a yes: it is held as the reply, and the owner is texted it', async () => {
    const s = setup([lead({ source: 'text', guest_id: 'g-1', reach_phone: '+19175550188' })])
    expect(await heldForLead(s.db, 'g-1', 'Yes, we pick up in Brooklyn.', s.deps)).toBe(true)
    expect(s.tables.lead[0].reply_text).toBe('Yes, we pick up in Brooklyn.')
    expect(s.bodies()[0]).toContain('Reply YES to text it to')
  })
  it('a second answer before the yes is asked again with its own words', async () => {
    const s = setup([lead({ source: 'text', guest_id: 'g-1', reach_phone: '+19175550188', reply_text: 'Old', texted_at: T0, approval_id: 'ap-0' })])
    expect(await heldForLead(s.db, 'g-1', 'New words.', s.deps)).toBe(true)
    expect(s.bodies()).toHaveLength(1)
    expect(s.bodies()[0]).toContain('“New words.”')
    expect(s.tables.lead[0].approval_id).toBe('ap-1')
  })
  it('an answer finished after the owner answered, or they booked, is dropped: never sent without a yes', async () => {
    const s = setup([lead({ guest_id: 'g-1', turn: 'theirs', waiting_since: null })], { tables: { agent_guest: [{ id: 'g-1', answers_held: true }] } })
    expect(await heldForLead(s.db, 'g-1', 'Hello', s.deps)).toBe(true)
    expect(s.text).not.toHaveBeenCalled()
    expect(s.tables.lead[0].reply_text).toBeNull()
  })
  it('a customer with no open lead is answered as before', async () => {
    const s = setup([lead({ guest_id: 'g-1', turn: 'theirs', waiting_since: null })])
    expect(await heldForLead(s.db, 'g-1', 'Hello', s.deps)).toBe(false)
    expect(s.text).not.toHaveBeenCalled()
  })
})

describe('away', () => {
  const old = new Date(NOON.getTime() - 20 * 86_400_000).toISOString()
  const recent = new Date(NOON.getTime() - 3 * 86_400_000).toISOString()
  const dormancy = async () => 'dormant' as const

  it('is two weeks with no use, no open app and no answered text', async () => {
    const away = (tables: Tables, d: () => Promise<'dormant' | 'active' | 'unknown'> = dormancy) => leadsAway(leadsDb(tables).db, WS, { dormancy: d, now: NOON })
    expect(await away({ user_presence: [{ user_id: ANA, active_at: old }] })).toBe(true)
    expect(await away({ user_presence: [{ user_id: ANA, active_at: recent }] })).toBe(false)
    expect(await away({ lead_workspace: [{ workspace_id: WS, last_used_at: recent }] })).toBe(false)
    expect(await away({}, async () => 'active')).toBe(false)
    expect(await away({}, async () => 'unknown')).toBe(false)
  })

  it('is said in one text, not one per lead', async () => {
    const s = setup([formLead()], { away: true })
    const tellAway = vi.fn((db, who, d) => tellAwayOnce(db, who, { ...d, text: s.text as never }))
    s.deps.tellAway = tellAway as never
    expect(await s.run()).toBe(1)
    s.tables.lead.push(formLead({ id: 'lead-2', contact_id: 'c-2' }) as never)
    expect(await s.run()).toBe(0)
    expect(s.bodies()).toHaveLength(1)
    expect(s.bodies()[0]).toContain('I’ve stopped reading your email and writing replies')
    expect(s.hold).not.toHaveBeenCalled()
  })

  it('counts what came in', () => {
    expect(awayText([{ source: 'form' }, { source: 'form' }, { source: 'booking' }, { source: 'text' }])).toContain('Since then: 2 website enquiries, 1 booking and 1 text. They’re all on Leads.')
  })
})
