/** The suggestions under the box: checked against the profile, then read back. */
import { describe, expect, it } from 'vitest'
import { cleanKinds, nextSuggestion, pillsOf, placeInProfile, readKinds } from '../kinds-view'

const PROFILE = 'Fernhill Rugs cleans rugs. 12 Main St, New York, NY'
const kind = (label: string, over: Record<string, unknown> = {}) => ({ label, search: `${label} in New York City`, place: 'New York City', who: ['Owners'], ...over })
const clean = (over: Record<string, unknown> = {}) => cleanKinds({ does: null, place: null, kinds: [], partners: null, investors: null, ...over }, PROFILE, 'fp-1')

describe('placeInProfile', () => {
  it('keeps a place the profile names', () => {
    expect(placeInProfile(' New York  City ', PROFILE)).toBe('New York City')
    expect(placeInProfile('New York, NY', PROFILE)).toBe('New York, NY')
  })

  it('refuses one it does not, a part of a word, and nothing', () => {
    for (const place of ['Boston', 'York Haven', 'Main S', 'N', '', null, undefined]) expect(placeInProfile(place, PROFILE), String(place)).toBeNull()
  })

  it('reads a place with signs in it as text', () => {
    expect(placeInProfile('St. (Old) Town', 'Shop in St. (Old) Town')).toBe('St. (Old) Town')
    expect(placeInProfile('.*', PROFILE)).toBeNull()
  })
})

describe('cleanKinds', () => {
  it('takes an invented place out of the search too', () => {
    const { kinds } = clean({ kinds: [kind('hotels', { search: 'hotels in Boston with rugs.', place: 'Boston' })] })
    expect(kinds).toEqual([{ label: 'Hotels', search: 'Hotels with rugs', place: null, who: ['Owners'] }])
  })

  it('keeps four, each once, and drops what it cannot use', () => {
    const { kinds } = clean({ kinds: [null, kind(''), kind('Bars', { search: ' ' }), kind('Hotels'), kind('hotels'), kind('Offices'), kind('Clinics'), kind('Theaters'), kind('Schools')] })
    expect(kinds.map((k) => k.label)).toEqual(['Hotels', 'Offices', 'Clinics', 'Theaters'])
  })

  it('bounds who to reach', () => {
    expect(clean({ kinds: [kind('Hotels', { who: ['A', 2, '', 'B', 'C', 'D'] })] }).kinds[0].who).toEqual(['A', 'B', 'C'])
    expect(clean({ kinds: [kind('Hotels', { who: 'Owners' })] }).kinds[0].who).toEqual([])
  })

  it('writes what the company does to follow its name', () => {
    expect(clean({ does: 'Cleans and repairs rugs.', place: 'New York City' })).toMatchObject({ fingerprint: 'fp-1', does: 'cleans and repairs rugs', place: 'New York City', partners: null, investors: null })
    expect(clean({ does: ' ', place: 'Boston' })).toMatchObject({ does: null, place: null })
  })
})

describe('readKinds', () => {
  it('reads back what cleanKinds wrote', () => {
    const kinds = clean({ does: 'cleans rugs', place: 'New York City', kinds: [kind('Hotels')], partners: kind('Movers'), investors: kind('Funds') })
    expect(readKinds({ prospecting_kinds: JSON.parse(JSON.stringify(kinds)) })).toEqual(kinds)
  })

  it('is null without a fingerprint or a kind it can read', () => {
    const saved = (v: unknown) => readKinds({ prospecting_kinds: v })
    for (const v of [undefined, 'x', {}, { fingerprint: 'a' }, { fingerprint: 'a', kinds: [{ label: 'Hotels' }] }, { kinds: [kind('Hotels')] }]) expect(saved(v)).toBeNull()
    expect(readKinds(null)).toBeNull()
  })

  it('repairs an older shape rather than throwing', () => {
    expect(readKinds({ prospecting_kinds: { fingerprint: 'a', kinds: [{ label: 'Hotels', search: 'Hotels', place: 4, who: ['Owners', 4] }, null], partners: {} } })).toEqual({
      fingerprint: 'a', does: null, place: null, kinds: [{ label: 'Hotels', search: 'Hotels', place: null, who: ['Owners'] }], partners: null, investors: null,
    })
  })
})

describe('the pills', () => {
  const pills = pillsOf(clean({ kinds: [kind('Hotels'), kind('Offices')], partners: kind('Movers'), investors: kind('Funds') }))

  it('are the kinds, then Partners and Investors', () => {
    expect(pills.map((p) => [p.label, p.purpose])).toEqual([['Hotels', 'buyers'], ['Offices', 'buyers'], ['Partners', 'partners'], ['Investors', 'investors']])
    expect(pillsOf(clean({ kinds: [kind('Hotels')] }))).toHaveLength(1)
    expect(pillsOf(null)).toEqual([])
  })

  it('next is the first kind without a list', () => {
    expect(nextSuggestion(pills, [])!.label).toBe('Hotels')
    expect(nextSuggestion(pills, [{ name: 'hotels in Queens' }])!.label).toBe('Offices')
    expect(nextSuggestion(pills, [{ name: 'Mine', description: 'Hotels with rugs' }])!.label).toBe('Offices')
    expect(nextSuggestion(pills, [{ name: 'Hotels' }, { name: 'Offices' }])!.label).toBe('Hotels')
    expect(nextSuggestion([], [])).toBeNull()
  })
})
