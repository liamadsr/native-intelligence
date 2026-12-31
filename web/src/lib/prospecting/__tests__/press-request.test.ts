/** What a press asks for: cleaned, then turned into the search. */
import { describe, expect, it } from 'vitest'
import { emptyIcp } from '../icp'
import { cleanRequest, icpForRequest } from '../press-request'

describe('cleanRequest', () => {
  const DEFAULTS = { text: '', place: null, who: [], purpose: 'buyers', name: null, exclude_crm: true, exclude_other_lists: false, exclude_contacted: 'ever' }

  it('is the defaults for anything that is not a request', () => {
    for (const raw of [null, undefined, 'x', 3, [1], {}]) expect(cleanRequest(raw)).toEqual(DEFAULTS)
  })

  it('tidies and bounds every field', () => {
    const r = cleanRequest({
      text: '  Hotels \n in  Queens ',
      place: ' ',
      name: 'n'.repeat(200),
      who: ['', ' Owners ', 4, ...Array.from({ length: 20 }, (_, i) => `Title ${i}`)],
    })
    expect(r.text).toBe('Hotels in Queens')
    expect(r.place).toBeNull()
    expect(r.name).toHaveLength(120)
    expect(r.who).toHaveLength(12)
    expect(r.who![0]).toBe('Owners')
  })

  it('only a real choice changes who is skipped', () => {
    expect(cleanRequest({ exclude_crm: false, exclude_other_lists: true, exclude_contacted: 'active' })).toMatchObject({ exclude_crm: false, exclude_other_lists: true, exclude_contacted: 'active' })
    expect(cleanRequest({ exclude_crm: 0, exclude_other_lists: 'yes', exclude_contacted: 'never' })).toMatchObject({ exclude_crm: true, exclude_other_lists: false, exclude_contacted: 'ever' })
  })

  it('makes a sent form whole', () => {
    expect(cleanRequest({ icp: { target: { description: 'Hotels' } } }).icp).toMatchObject({ target: { description: 'Hotels', geographies: [] }, anti: { notes: '' } })
  })
})

describe('icpForRequest', () => {
  it('says the place in the search’s own words once, and only once', () => {
    expect(icpForRequest({ text: 'Hotels', place: 'Queens' }).target.description).toBe('Hotels in Queens')
    expect(icpForRequest({ text: 'Hotels in queens', place: 'Queens' }).target.description).toBe('Hotels in queens')
    expect(icpForRequest({ text: 'Hotels' }).target).toMatchObject({ description: 'Hotels', geographies: [] })
  })

  it('names no kind it could not read', () => {
    expect(icpForRequest({ text: 'someone who fixes boats' }).target.industries).toEqual([])
  })

  it('takes who we are from the profile, and never who we look for', () => {
    const draft = emptyIcp()
    draft.source.what_we_sell = 'Rug cleaning'
    draft.target = { ...draft.target, description: 'Companies that would buy it', industries: ['Cleaning'], geographies: ['Oslo'], buyer_titles: ['Founder'], competitors: ['Acme Rugs'] }
    const icp = icpForRequest({ text: 'Hotels', who: ['Owners'] }, draft)
    expect(icp.source.what_we_sell).toBe('Rug cleaning')
    expect(icp.target).toMatchObject({ description: 'Hotels', industries: ['Hotels'], geographies: [], buyer_titles: ['Owners'], competitors: ['Acme Rugs'] })
  })

  it('keeps whatever All choices holds', () => {
    const icp = emptyIcp()
    icp.target = { ...icp.target, description: 'Hotels', industries: ['Hospitality'], geographies: ['Oslo'], buyer_titles: ['Chefs'] }
    icp.anti.exclude_keywords = ['hostel']
    const out = icpForRequest({ icp, place: 'Oslo', who: ['Owners'] })
    expect(out.target).toMatchObject({ description: 'Hotels in Oslo', industries: ['Hospitality'], geographies: ['Oslo'], buyer_titles: ['Chefs'] })
    expect(out.anti.exclude_keywords).toEqual(['hostel'])
  })
})
