/** Which businesses were scored already: what a second, paid score may skip. */
import { describe, it, expect } from 'vitest'
import { PROSPECT_ACCOUNT_CARD_KEYS, hasAccountCard } from '../cards'
import { PROSPECT_ACCOUNT_CARD } from '../schemas'

/**
 * THE BUG THIS PINS, observed live on a 45-company list:
 *
 *   > 1 company to research … Find people at 44 companies you have researched
 *
 * The gate asked "is the `research` blob non-empty?". But DISCOVERY writes a
 * research blob too — name, domain, signal, one_liner, why_match,
 * founded_year, employee_range — so that question is true for every company
 * the instant it is discovered. The one company it offered to research was the
 * hand-added entry, the only row with a genuinely empty blob, and the 44 it
 * offered people-search for had never had an account card run at all. Both
 * halves of the gate were pointed at the wrong set.
 *
 * The predicate is now the explicit `candidate.account_card_at` stamp, with
 * the card's own keys as the fallback for rows enriched before the stamp
 * existed.
 */
describe('hasAccountCard', () => {
  /** What discovery actually writes — no account-card key among them. */
  const DISCOVERY_BLOB = {
    name: { value: 'Quoteleaf' },
    domain: { value: 'quoteleaf.com' },
    one_liner: { value: 'Document automation' },
    why_match: { value: 'Sells to sales teams' },
    signal: { value: 'Raised a Series C' },
    founded_year: { value: '2011' },
    employee_range: { value: '700' },
  }

  it('a DISCOVERY-only entry has NOT been carded — the whole bug', () => {
    expect(hasAccountCard({ candidate: { domain: 'quoteleaf.com' }, research: DISCOVERY_BLOB }))
      .toBe(false)
  })

  it('the stamp alone makes an entry carded', () => {
    expect(
      hasAccountCard({
        candidate: { domain: 'quoteleaf.com', account_card_at: '2026-09-04T12:00:00.000Z' },
        research: DISCOVERY_BLOB,
      }),
    ).toBe(true)
  })

  it('a card that yielded NOTHING still counts, on the stamp', () => {
    // The reason the stamp is written unconditionally: an entry the user paid
    // for must leave the queue even when the card came back empty, or the gate
    // re-offers it at full price forever.
    expect(
      hasAccountCard({
        candidate: { account_card_at: '2026-09-04T12:00:00.000Z' },
        research: {},
      }),
    ).toBe(true)
  })

  it('FALLBACK: a pre-stamp row is recognised by the card keys', () => {
    expect(
      hasAccountCard({
        candidate: { domain: 'quoteleaf.com' },
        research: { ...DISCOVERY_BLOB, employee_count: { value: '700+ employees' } },
      }),
    ).toBe(true)
  })

  it('the fallback reads the `{ fields: … }` shape too', () => {
    expect(
      hasAccountCard({
        candidate: {},
        research: { fields: { headquarters: { value: 'San Francisco' } } },
      }),
    ).toBe(true)
  })

  it('every account-card key is on its own sufficient for the fallback', () => {
    for (const key of PROSPECT_ACCOUNT_CARD_KEYS) {
      expect(hasAccountCard({ candidate: {}, research: { [key]: { value: 'x' } } })).toBe(true)
    }
  })

  it('an empty or absent entry is not carded, and does not throw', () => {
    expect(hasAccountCard({})).toBe(false)
    expect(hasAccountCard({ candidate: null, research: null })).toBe(false)
    expect(hasAccountCard({ candidate: 'nonsense', research: [] })).toBe(false)
    expect(hasAccountCard({ candidate: { account_card_at: '   ' }, research: {} })).toBe(false)
  })
})

/**
 * The lockstep `cards.ts` cannot assert for itself.
 *
 * `PROSPECT_ACCOUNT_CARD_KEYS` is a hand-written literal there rather than a
 * derivation of {@link PROSPECT_ACCOUNT_CARD}, because importing `schemas.ts`
 * into a client module would pull its module-load `assertSchemaWithinCapDeep`
 * calls into the browser bundle for the sake of a nine-element array. A TEST
 * has no such constraint, so the agreement is pinned here — and it is worth
 * pinning: a schema property renamed without the literal following it would
 * silently narrow the fallback, and the only symptom would be a handful of
 * pre-stamp rows drifting back into the research queue.
 */
describe('PROSPECT_ACCOUNT_CARD_KEYS matches the schema', () => {
  it('is exactly the card schema properties, snake-cased — minus fitScore, which is a column', () => {
    // `applyCard` strips `fit_score` out of the card before the research
    // merge (it lands in the `fit_score` column, not the blob), so the blob
    // keys the fallback may look for are every schema property BUT that one.
    const expected = Object.keys(PROSPECT_ACCOUNT_CARD.properties)
      .filter((k) => k !== 'fitScore')
      .map((k) => k.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase())
    expect([...PROSPECT_ACCOUNT_CARD_KEYS].sort()).toEqual(expected.sort())
  })
})
