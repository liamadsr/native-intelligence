import { describe, it, expect } from 'vitest'
import { isMissingTable, legacyCampaignUser, legacyRecipients, type LegacyUserRow } from '@/lib/legacy-users'

/** Former Dial8 users as the admin campaigns see them (made-up people). */

function row(over: Partial<LegacyUserRow> = {}): LegacyUserRow {
  return {
    id: 'r1',
    legacy_id: 1,
    email: 'ada@example.com',
    name: 'Ada Example',
    signed_up_at: '2024-11-27T16:45:32Z',
    last_login_at: null,
    plan: null,
    subscription_status: null,
    unsubscribed: false,
    ...over,
  }
}

describe('legacyCampaignUser', () => {
  it('is "not_back" with no account here, its signup and last login carried over', () => {
    const u = legacyCampaignUser(row({ last_login_at: '2025-02-08T00:31:40Z', plan: 'basic' }), new Set())
    expect(u).toMatchObject({
      id: 'r1',
      email: 'ada@example.com',
      campaignStatus: 'not_back',
      createdAt: '2024-11-27T16:45:32Z',
      lastSignInAt: '2025-02-08T00:31:40Z',
      avatarUrl: null,
    })
    expect(u.extra).toMatchObject({ name: 'Ada Example', legacyId: 1, plan: 'basic' })
  })

  it('is "has_account" when an account here has the same email, case aside', () => {
    expect(legacyCampaignUser(row({ email: 'ada@example.com' }), new Set(['ada@example.com'])).campaignStatus).toBe('has_account')
  })

  it('is "unsubscribed" above all', () => {
    const u = legacyCampaignUser(row({ unsubscribed: true }), new Set(['ada@example.com']))
    expect(u.campaignStatus).toBe('unsubscribed')
    expect(u.campaignStatusVariant).toBe('destructive')
  })
})

describe('legacyRecipients', () => {
  const rows = [
    row({ id: 'a', email: 'a@example.com' }),
    row({ id: 'b', email: 'b@example.com', unsubscribed: true }),
    row({ id: 'c', email: 'c@example.com' }),
  ]

  it('with no choice: everyone but the unsubscribed', () => {
    const r = legacyRecipients(rows)
    expect(r.send.map((x) => x.id)).toEqual(['a', 'c'])
    expect(r).toMatchObject({ unsubscribed: 1, unknown: 0 })
    expect(legacyRecipients(rows, []).send).toHaveLength(2)
  })

  it('with a choice: only those, each once; unsubscribed and unknown ids counted apart', () => {
    const r = legacyRecipients(rows, ['c', 'b', 'c', 'nope'])
    expect(r.send.map((x) => x.id)).toEqual(['c'])
    expect(r).toMatchObject({ unsubscribed: 1, unknown: 1 })
  })
})

describe('isMissingTable', () => {
  it('knows the data API and Postgres codes for a table that is not there', () => {
    expect(isMissingTable({ code: 'PGRST205' })).toBe(true)
    expect(isMissingTable({ code: '42P01' })).toBe(true)
    expect(isMissingTable({ code: '42501' })).toBe(false)
    expect(isMissingTable(null)).toBe(false)
  })
})
