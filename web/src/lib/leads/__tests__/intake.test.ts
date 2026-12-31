import { describe, expect, it, vi } from 'vitest'
import { takeLeadsFromMail } from '../intake'
import type { LeadIntake } from '../understand'
import { ANA, contact, deal, lead, later, leadsDb, mailLead, message, T0, thread, WS, type Tables } from './fixtures'

const WORK: LeadIntake = { kind: 'work_request', name: 'Marcus Lee', phone: null, request: 'Couch and two chairs cleaned', said_yes_to_texts: null }
const CALL: LeadIntake = { kind: 'phone_call', name: 'Dana Whitlock', phone: '+13035550142', request: 'Two wool rugs cleaned', said_yes_to_texts: true }
const OTHER: LeadIntake = { kind: 'other', name: null, phone: null, request: null, said_yes_to_texts: null }
const alertMail = (over = {}) => message({ from: 'Phone service <no-reply@calls.example.com>', subject: 'New call summary', bodyText: 'New call from Dana Whitlock (303) 555-0142. Two wool rugs.', ...over })

const row = (over = {}) => ({ id: 'idx-1', provider_message_id: 'pm-1', user_id: ANA, workspace_id: WS, provider: 'google', account_id: 'acc-1', provider_thread_id: 'th-1', from_email: 'marcus@example.com', participant_emails: ['marcus@example.com', 'ana@example.com'], is_draft: false, last_message_at: T0, ...over })

function setup(opts: { tables?: Tables; messages?: ReturnType<typeof message>[]; read?: LeadIntake | LeadIntake[]; from?: string; known?: string[]; members?: string[]; status?: string; paused?: string; blocked?: 'dormant' | 'usage'; arrivals?: number; settings?: object; subject?: string; noHeaders?: boolean }) {
  const from = opts.from ?? 'marcus@example.com'
  const { db, tables } = leadsDb({ email_thread_index: [row({ from_email: from })], ...(opts.settings ? { workspace: [{ id: WS, settings: { leads: opts.settings } }] } : {}), ...opts.tables })
  const answers = [opts.read ?? WORK].flat()
  const understand = vi.fn(async () => answers.length > 1 ? answers.shift()! : answers[0])
  const makeContact = vi.fn(async (_ws: string, c: { email: string; fullName: string; visibility?: string }) => {
    const made = contact({ id: 'c-new', email: c.email, full_name: c.fullName, visibility: c.visibility })
    tables.contact.push(made)
    return made
  })
  const run = () =>
    takeLeadsFromMail(db, { userId: ANA, workspaceId: WS, provider: 'google', accountId: 'acc-1', threadIds: ['th-1'], mailboxEmail: 'ana@example.com' }, {
      arrivals: (async () => (opts.arrivals === 0 ? [] : [{ threadId: 'th-1', fromEmail: from, messageId: '<m-1@example.com>', stableId: 'stable-1' }])) as never,
      own: (async () => new Set(['ana@example.com'])) as never,
      known: (async () => new Set(opts.known ?? [])) as never,
      members: async () => new Set(opts.members ?? []),
      readThread: (async () => thread(opts.messages ?? [message()])) as never,
      headers: (async (_db: unknown, a: { rows: Array<{ id: string }> }) => (opts.noHeaders ? {} : Object.fromEntries(a.rows.map((r) => [r.id, { subject: opts.subject ?? null, snippet: null, from_name: null }])))) as never,
      understand: understand as never,
      makeContact: makeContact as never,
      dealsOf: (async () => ({ deals: new Map(opts.status ? [['c-dana', deal({ status: opts.status })]] : []), pipelines: [] })) as never,
      paused: async () => opts.paused ?? 'active',
      blocked: async () => opts.blocked ?? null,
      timeZone: async () => 'America/New_York',
      plan: async () => false,
    })
  return { run, tables, understand, makeContact }
}

describe('emails become leads', () => {
  it('someone new asking for work is a lead on a private contact, with the request beside the name', async () => {
    const { run, tables } = setup({})
    const result = await run()
    expect(result.leadIds).toHaveLength(1)
    expect(tables.contact[0]).toMatchObject({ full_name: 'Marcus Lee', visibility: 'private', relationship_type: 'lead' })
    expect(tables.lead[0]).toMatchObject({ source: 'email', turn: 'yours', waiting_since: T0, request: 'Couch and two chairs cleaned', provider_thread_id: 'th-1' })
  })

  it('a mail about anything else is not, nor one from someone known, a colleague, or with email switched off', async () => {
    const other = setup({ read: OTHER })
    await other.run()
    expect(other.tables.lead).toHaveLength(0)
    for (const opts of [{ known: ['marcus@example.com'] }, { members: ['marcus@example.com'] }, { settings: { email: false } }]) {
      const s = setup(opts)
      await s.run()
      expect(s.understand, JSON.stringify(opts)).not.toHaveBeenCalled()
      expect(s.tables.lead).toHaveLength(0)
    }
  })

  it('reads nothing while the workspace’s agent is paused', async () => {
    const { run, understand } = setup({ paused: 'paused' })
    expect((await run()).skipped).toBe('paused')
    expect(understand).not.toHaveBeenCalled()
  })

  it('a lead who writes again is your turn, with no model call', async () => {
    const { run, tables, understand } = setup({ tables: { contact: [contact({ email: 'marcus@example.com' })], lead: [mailLead({ turn: 'theirs', waiting_since: null, last_contact_at: later(-60), answered_at: later(-30) })] } })
    await run()
    expect(understand).not.toHaveBeenCalled()
    expect(tables.lead[0]).toMatchObject({ turn: 'yours', waiting_since: T0 })
  })

  it('one whose deal is closed comes back only when they ask for work', async () => {
    const tables = () => ({ contact: [contact({ email: 'marcus@example.com' })], lead: [mailLead({ turn: 'theirs', waiting_since: null, last_contact_at: later(-60), opened_at: later(-60), answered_at: later(-30) })] })
    const thanks = setup({ tables: tables(), status: 'won', read: OTHER })
    await thanks.run()
    expect(thanks.tables.lead[0].turn).toBe('theirs')
    const again = setup({ tables: tables(), status: 'won' })
    await again.run()
    expect(again.tables.lead[0]).toMatchObject({ turn: 'yours', opened_at: T0 })
  })

  it('your own answer on the thread stops the clock', async () => {
    const { run, tables } = setup({
      from: 'ana@example.com',
      arrivals: 0,
      tables: { email_thread_index: [row({ from_email: 'ana@example.com', last_message_at: later(20) })], contact: [contact({ email: 'marcus@example.com' })], lead: [mailLead()] },
    })
    expect((await run()).answered).toBe(1)
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', answered_at: later(20) })
  })
})

describe('calls become leads', () => {
  const from = 'no-reply@calls.example.com'

  it('a caller becomes a contact and a lead, with the call on their timeline and whether they can be texted', async () => {
    const { run, tables } = setup({ from, messages: [alertMail()], read: CALL })
    expect((await run()).leadIds).toHaveLength(1)
    expect(tables.contact[0]).toMatchObject({ full_name: 'Dana Whitlock', relationship_type: 'lead', visibility: 'private' })
    expect(tables.lead[0]).toMatchObject({ source: 'phone', turn: 'yours', can_text: true, can_text_note: 'said yes on the call' })
    expect(tables.lead[0].provider_thread_id ?? null).toBeNull()
    expect(tables.contact_interaction).toHaveLength(1)
  })

  it('finds someone already in the CRM however their number is written', async () => {
    const { run, tables } = setup({ from, messages: [alertMail()], read: CALL, tables: { contact: [contact({ phone: '303.555.0142', relationship_type: 'customer' })] } })
    await run()
    expect(tables.contact).toHaveLength(1)
    expect(tables.contact[0].relationship_type).toBe('customer')
    expect(tables.lead[0].contact_id).toBe('c-dana')
  })

  it('skips spam calls, a call already counted, and calls with the phone service switched off', async () => {
    const spam = setup({ from, messages: [alertMail()], read: { ...CALL, kind: 'spam_call' } })
    await spam.run()
    expect(spam.tables.lead).toHaveLength(0)
    const counted = setup({ from, messages: [alertMail()], read: CALL, tables: { contact: [contact({ phone: '+13035550142' })], lead: [lead()] } })
    await counted.run()
    expect(counted.understand).not.toHaveBeenCalled()
    const off = setup({ from, messages: [alertMail()], read: CALL, settings: { phone: false } })
    await off.run()
    expect(off.tables.lead).toHaveLength(0)
  })

  it('reads each of two calls that landed in one thread', async () => {
    const second = alertMail({ id: 'm-2', messageId: '<m-2@example.com>', bodyText: 'New call from Rob Vance (303) 555-0177. Hallway runner.', date: later(3), dateISO: later(3) })
    const { run, tables } = setup({ from, messages: [alertMail(), second], read: [CALL, { ...CALL, name: 'Rob Vance', phone: '+13035550177', request: 'Hallway runner' }] })
    await run()
    expect(tables.contact.map((c) => c.full_name)).toEqual(['Dana Whitlock', 'Rob Vance'])
    expect(tables.lead).toHaveLength(2)
  })
})

describe('nothing is lost or mixed up', () => {
  const from = 'no-reply@calls.example.com'

  it('a mail that could not be read is named, to be tried again', async () => {
    const { run, understand, tables } = setup({})
    understand.mockRejectedValueOnce(new Error('model timeout'))
    expect(await run()).toMatchObject({ leadIds: [], again: ['th-1'] })
    expect(tables.lead).toHaveLength(0)
    expect(await run()).toMatchObject({ again: [] })
    expect(tables.lead).toHaveLength(1)
  })

  it('an out-of-office after your answer is not them writing back', async () => {
    const tables = { contact: [contact({ email: 'marcus@example.com' })], lead: [mailLead({ turn: 'theirs', waiting_since: null, answered_at: later(-30), last_contact_at: later(-60) })] }
    const auto = setup({ tables, messages: [message({ automatedBy: 'auto_submitted' })] })
    await auto.run()
    expect(auto.tables.lead[0].turn).toBe('theirs')
  })

  it('a caller who is another member’s private contact gets a contact of their own', async () => {
    const { run, tables } = setup({ from, messages: [alertMail()], read: CALL, tables: { contact: [contact({ id: 'c-ben', full_name: 'Dana (Ben’s)', phone: '+13035550142', hidden: true })] } })
    await run()
    expect(tables.contact).toHaveLength(2)
    expect(tables.lead[0].contact_id).not.toBe('c-ben')
  })

  it('an email lead who phones later is answered by phone, not on the old thread', async () => {
    const { run, tables } = setup({ from, messages: [alertMail()], read: CALL, tables: { contact: [contact({ phone: '+13035550142' })], lead: [mailLead({ turn: 'theirs', waiting_since: null, answered_at: later(-30), last_contact_at: later(-60) })] } })
    await run()
    expect(tables.lead[0]).toMatchObject({ turn: 'yours', provider_thread_id: null, account_id: null, request: 'Two wool rugs cleaned' })
  })
})

describe('a website’s own mail', () => {
  // The site sends as the business's own address, to itself.
  const now = new Date().toISOString()
  const mine = { from: 'ana@example.com', participant_emails: ['ana@example.com'], arrivals: 0 }
  const site = (subject: string, bodyText: string, over = {}) => message({ from: 'Ana <ana@example.com>', subject, bodyText, replyTo: null, date: now, dateISO: now, ...over } as never)
  const quote = site('New Quote Request - Marcus Bell', 'Name: Marcus Bell\nPhone: (646) 555-0117\nEmail: marcus@example.com\nNotes: One silk runner')
  const index = (over = {}) => ({ email_thread_index: [row({ from_email: 'ana@example.com', participant_emails: ['ana@example.com'], last_message_at: now, ...over })] })
  const QUOTE = 'New Quote Request - Marcus Bell'

  it('a form is a lead with the customer’s address, read by no model, even from your own address', async () => {
    const { run, tables, understand } = setup({ ...mine, messages: [quote], subject: QUOTE, tables: index() })
    expect((await run()).leadIds).toHaveLength(1)
    expect(understand).not.toHaveBeenCalled()
    expect(tables.contact[0]).toMatchObject({ full_name: 'Marcus Bell', email: 'marcus@example.com', visibility: 'private' })
    expect(tables.lead[0]).toMatchObject({ source: 'form', turn: 'yours', reach_email: 'marcus@example.com', account_id: 'acc-1', provider_thread_id: null, request: 'One silk runner' })
  })

  it('the two mails one form sends are one enquiry, and a second pass changes nothing', async () => {
    const second = { ...quote, id: 'm-2', messageId: '<m-2@example.com>' }
    const { run, tables } = setup({ ...mine, messages: [quote, second as never], subject: QUOTE, tables: index() })
    await run()
    const before = structuredClone(tables.lead)
    await run()
    expect(tables.lead).toHaveLength(1)
    expect(tables.lead).toEqual(before)
  })

  it('a booking is booked: nothing to answer, no clock', async () => {
    const subject = 'New booking: Helen Osei, Sat, Jan 2 at 10:00 AM'
    const { run, tables } = setup({ ...mine, subject, messages: [site(subject, 'Name Helen Osei Phone (917) 555-0142 Email helen@example.com Total $480')], tables: { ...index(), data_table: [], data_column: [], data_row: [] } })
    await run()
    expect(tables.lead[0]).toMatchObject({ source: 'booking', turn: 'theirs', waiting_since: null })
    expect(tables.lead[0].booked_for).toBeTruthy()
  })

  it('a booking its website has put on the calendar here makes no second lead; off or only watching, it is read as before', async () => {
    const subject = 'New booking: Helen Osei, Sat, Jan 2 at 10:00 AM'
    const mail = site(subject, 'Name Helen Osei Phone (917) 555-0142 Email helen@example.com Total $480\nBooking reference: bk_7f3a (fernhill.example)')
    const connection = (over = {}) => ({ id: 'w-1', workspace_id: WS, host: 'www.fernhill.example', enabled: true, disconnected_at: null, site: { mode: 'on' }, ...over })
    const leadsWith = async (over: object | null, m = mail) => {
      const { run, tables } = setup({ ...mine, subject, messages: [m], tables: { ...index(), data_table: [], data_column: [], data_row: [], website_connection: over ? [connection(over)] : [] } })
      await run()
      return tables.lead.length
    }
    expect(await leadsWith({})).toBe(0)
    expect(await leadsWith({}, site(subject, 'Name Helen Osei Phone (917) 555-0142 Email helen@example.com'))).toBe(1)
    // Another company's booking mail, and the customer answering with the alert quoted below.
    expect(await leadsWith({}, site(subject, 'Name Helen Osei Phone (917) 555-0142 Email helen@example.com\nBooking reference: HTL-4417'))).toBe(1)
    expect(await leadsWith({ host: 'other.example' })).toBe(1)
    const quoted = { ...mail, bodyText: `${mail.bodyText}\nFrom: ${mail.from}` }
    expect(await leadsWith({}, quoted)).toBe(1)
    for (const as of [null, { enabled: false }, { site: { mode: 'watch' } }, { site: {} }, { disconnected_at: now }, { workspace_id: 'another' }]) expect(await leadsWith(as), JSON.stringify(as)).toBe(1)
  })

  it('our own email about a booking is nobody getting in touch', async () => {
    vi.stubEnv('EMAIL_FROM', 'Native Intelligence <hello@app.example.com>')
    const { run, tables, understand } = setup({ from: 'hello@app.example.com', messages: [message({ from: 'Native Intelligence <hello@app.example.com>', replyTo: 'helen@example.com', subject: 'Helen Osei booked a rug pickup, Saturday at 2 PM' } as never)] })
    await run()
    expect(understand).not.toHaveBeenCalled()
    expect(tables.lead).toHaveLength(0)
    vi.unstubAllEnvs()
  })

  it('still lands while the workspace is away, paused or out of usage', async () => {
    for (const opts of [{ blocked: 'dormant' as const }, { blocked: 'usage' as const }, { paused: 'paused' }]) {
      const { run, tables } = setup({ ...mine, ...opts, messages: [quote], subject: QUOTE, tables: index() })
      await run()
      expect(tables.lead, JSON.stringify(opts)).toHaveLength(1)
    }
  })

  it('a mailbox that does not answer is tried again, never quietly missed', async () => {
    const { run } = setup({ ...mine, noHeaders: true, messages: [quote], tables: index() })
    expect((await run()).again).toEqual(['th-1'])
  })

  it('mail you wrote to someone is never a website’s', async () => {
    const { run, tables } = setup({ ...mine, messages: [quote], subject: QUOTE, tables: index({ participant_emails: ['ana@example.com', 'marcus@example.com'] }) })
    await run()
    expect(tables.lead).toHaveLength(0)
  })
})

describe('while the workspace is away', () => {
  it('a call alert is a lead by its shape; an email that needs reading waits', async () => {
    const calls = setup({ blocked: 'dormant', from: 'no-reply@calls.example.com', messages: [alertMail()], tables: { email_thread_index: [row({ from_email: 'no-reply@calls.example.com', last_message_at: new Date().toISOString() })] }, subject: 'New call summary' })
    expect(await calls.run()).toMatchObject({ skipped: 'dormant' })
    expect(calls.understand).not.toHaveBeenCalled()
    expect(calls.tables.lead).toHaveLength(1)
    const mail = setup({ blocked: 'dormant' })
    await mail.run()
    expect(mail.understand).not.toHaveBeenCalled()
    expect(mail.tables.lead).toHaveLength(0)
  })
})
