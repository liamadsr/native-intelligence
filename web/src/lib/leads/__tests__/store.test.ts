import { describe, expect, it } from 'vitest'
import { followUpFrom, markLeadAnswered, recordLeadContact } from '../store'
import { ANA, contact, lead, later, leadsDb, T0, WS } from './fixtures'

const base = { workspaceId: WS, contactId: 'c-dana', userId: ANA, source: 'phone' as const }

describe('recordLeadContact', () => {
  it('makes a lead whose clock starts when they got in touch, and touches the contact so open screens hear', async () => {
    const { db, tables } = leadsDb({ contact: [contact()] })
    const { outcome } = await recordLeadContact(db, { ...base, at: T0, request: '  Two   wool rugs ', messageId: 'a' })
    expect(outcome).toBe('new')
    expect(tables.lead[0]).toMatchObject({ turn: 'yours', waiting_since: T0, request: 'Two wool rugs', opened_at: T0 })
    expect(tables.contact[0].updated_at).toBeTruthy()
    expect(tables.contact[0].notes).toBe('Two wool rugs')
  })

  it('never writes over a note a person made', async () => {
    const { db, tables } = leadsDb({ contact: [contact({ notes: 'Prefers mornings' })] })
    await recordLeadContact(db, { ...base, at: T0, request: 'Two wool rugs' })
    expect(tables.contact[0].notes).toBe('Prefers mornings')
  })

  it('a second message before an answer keeps the first time', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    expect((await recordLeadContact(db, { ...base, at: later(30), messageId: 'b' })).outcome).toBe('again')
    expect(tables.lead[0]).toMatchObject({ waiting_since: T0, last_contact_at: later(30), request: 'Two wool rugs cleaned' })
  })

  it('the same message, a late one, and one older than the answer change nothing', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead({ last_message_id: 'a', turn: 'theirs', waiting_since: null, answered_at: later(20) })] })
    for (const input of [{ at: later(60), messageId: 'a' }, { at: later(-5), messageId: 'x' }, { at: later(10), messageId: 'y' }]) {
      expect((await recordLeadContact(db, { ...base, ...input })).outcome).toBe('seen')
    }
    expect(tables.lead[0].turn).toBe('theirs')
  })

  it('writing back starts a new wait, drops the old reply, and clears only the follow-up date the answer set', async () => {
    const answered = later(20)
    const row = () => lead({ turn: 'theirs', waiting_since: null, answered_at: answered, nudged_at: T0 })
    const own = leadsDb({ contact: [contact({ next_followup_at: followUpFrom(answered, 2) })], lead: [row()] })
    await recordLeadContact(own.db, { ...base, at: later(60) })
    expect(own.tables.lead[0]).toMatchObject({ turn: 'yours', waiting_since: later(60), nudged_at: null, reply_text: null })
    expect(own.tables.contact[0].next_followup_at).toBeNull()
    const picked = leadsDb({ contact: [contact({ next_followup_at: '2027-01-05T09:30:00.000Z' })], lead: [row()] })
    await recordLeadContact(picked.db, { ...base, at: later(60) })
    expect(picked.tables.contact[0].next_followup_at).toBe('2027-01-05T09:30:00.000Z')
  })

  it('after Won or Lost it opens again, told anew', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead({ notified_at: T0 })] })
    expect((await recordLeadContact(db, { ...base, at: later(90), reopen: true })).outcome).toBe('reopened')
    expect(tables.lead[0]).toMatchObject({ opened_at: later(90), waiting_since: later(90), notified_at: null })
  })
})

describe('markLeadAnswered', () => {
  it('stops the clock and sets the first follow-up', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead()] })
    expect(await markLeadAnswered(db, lead(), later(30), 2)).toBe(true)
    expect(tables.lead[0]).toMatchObject({ turn: 'theirs', waiting_since: null, answered_at: later(30) })
    expect(tables.contact[0].next_followup_at).toBe(followUpFrom(later(30), 2))
  })

  it('keeps a later date a person picked, and sets none when the workspace wants none', async () => {
    const { db, tables } = leadsDb({ contact: [contact({ next_followup_at: '2027-02-01T09:00:00.000Z' })], lead: [lead()] })
    await markLeadAnswered(db, lead(), later(30), 2)
    expect(tables.contact[0].next_followup_at).toBe('2027-02-01T09:00:00.000Z')
    const none = leadsDb({ contact: [contact()], lead: [lead()] })
    await markLeadAnswered(none.db, lead(), later(30), null)
    expect(none.tables.contact[0].next_followup_at).toBeNull()
  })

  it('someone who wrote again meanwhile is still waiting', async () => {
    const { db, tables } = leadsDb({ contact: [contact()], lead: [lead({ last_contact_at: later(10) })] })
    expect(await markLeadAnswered(db, lead(), later(5), 2)).toBe(false)
    expect(await markLeadAnswered(db, lead(), later(-5), 2)).toBe(false)
    expect(tables.lead[0].turn).toBe('yours')
  })
})
