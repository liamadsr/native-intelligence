import { beforeEach, describe, expect, it, vi } from 'vitest'

const m = vi.hoisted(() => ({ lead: null as Record<string, unknown> | null, answered: vi.fn() }))
vi.mock('@/lib/leads/store', () => ({ leadOfContact: async () => m.lead, markLeadAnswered: m.answered }))

import { clashOffLeads, offerSentAt } from '../clash-lead'

const db = {} as never
const AT = '2026-12-31T13:41:00Z'
const LATER = '2026-12-31T14:00:00Z'
const row = { contact_id: 'joel', clash: { text: 'Hi Joel', at: AT } }

describe('a clash and its line on Leads', () => {
  beforeEach(() => {
    m.lead = { id: 'l1', turn: 'yours', reply_text: 'Hi Joel', answered_at: null }
    m.answered.mockReset().mockResolvedValue(true)
  })

  it('settled: the offer there is no longer waiting to be sent', async () => {
    await clashOffLeads(db, row, LATER)
    expect(m.answered).toHaveBeenCalledWith(db, m.lead, LATER, null)
  })

  it('stays when they have written since, when the reply is the owner’s own, or when there was no clash', async () => {
    for (const reply_text of [null, 'My own words']) {
      m.lead = { ...m.lead, reply_text }
      await clashOffLeads(db, row, LATER)
    }
    await clashOffLeads(db, { ...row, clash: null }, LATER)
    m.lead = null
    await clashOffLeads(db, row, LATER)
    expect(m.answered).not.toHaveBeenCalled()
  })

  it('a booking never fails for its lead', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    m.answered.mockRejectedValue(new Error('down'))
    await expect(clashOffLeads(db, row, LATER)).resolves.toBeUndefined()
  })

  it('an offer sent from Leads counts as sent, so it is not offered twice', async () => {
    expect(await offerSentAt(db, row)).toBeNull()
    m.lead = { ...m.lead, turn: 'theirs', answered_at: LATER }
    expect(await offerSentAt(db, row)).toBe(LATER)
    m.lead = { ...m.lead, answered_at: '2026-12-30T09:00:00Z' }
    expect(await offerSentAt(db, row)).toBeNull()
    expect(await offerSentAt(db, { ...row, clash: { ...row.clash, sent_at: AT } })).toBe(AT)
  })
})
