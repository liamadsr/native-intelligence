/** The search in the box before it is pressed. */
import { describe, expect, it } from 'vitest'
import { draftFromRequest, formOf, nameOf, newDraft, pickSuggestion, placeOf, provenanceOf, requestOf, whoOf, withForm, withText } from '../draft'
import { emptyIcp, type IcpDraft } from '../icp'
import type { PickableSuggestion } from '../kinds-view'
import { cleanRequest } from '../press-request'

const HOTELS: PickableSuggestion = { label: 'Hotels', search: 'Hotels in Queens with rugs', place: 'Queens', who: ['Housekeeping managers'], purpose: 'buyers' }
const FUNDS: PickableSuggestion = { label: 'Investors', search: 'Seed funds', place: null, who: ['Partners'], purpose: 'investors' }
const typed = (text: string, home: string | null = 'Brooklyn') => withText(newDraft(null, home), text)

describe('newDraft and pickSuggestion', () => {
  it('starts empty, skipping the people already in Contacts or written to', () => {
    expect(newDraft()).toMatchObject({ text: '', purpose: 'buyers', from: null, icp: null, name: null, exclude_crm: true, exclude_other_lists: false, exclude_contacted: 'ever', find_people: true })
  })

  it('a suggestion is a new search, with the same people skipped', () => {
    const before = { ...withForm(newDraft(HOTELS), emptyIcp()), name: 'Mine', exclude_crm: false, find_people: false }
    expect(pickSuggestion(before, FUNDS)).toMatchObject({ text: 'Seed funds', purpose: 'investors', from: FUNDS, icp: null, name: null, exclude_crm: false, find_people: false })
  })
})

describe('placeOf', () => {
  it('takes the place typed, then the suggestion’s, then home', () => {
    expect(placeOf(typed('Hotels in Rome'))).toBe('Rome')
    expect(placeOf(typed('Hotels'))).toBe('Brooklyn')
    expect(placeOf(typed('Hotels', null))).toBeNull()
    expect(placeOf(newDraft(HOTELS, 'Brooklyn'))).toBe('Queens')
    expect(placeOf(withText(newDraft(HOTELS, 'Brooklyn'), 'Hotels with pools'))).toBe('Queens')
  })

  it('a suggestion with no place stays without one', () => {
    expect(placeOf(newDraft(FUNDS, 'Brooklyn'))).toBeNull()
  })

  it('adds no place of its own when the text says where, in capitals or not', () => {
    expect(placeOf(typed('hotels in rome'))).toBeNull()
    expect(placeOf(typed('hotels in the bronx'))).not.toBe('Brooklyn')
  })

  it('does not take "in their rooms" for a place', () => {
    expect(placeOf(typed('Hotels with rugs in their rooms'))).toBe('Brooklyn')
  })

  it('reads the form once All choices was used', () => {
    const icp = emptyIcp()
    icp.target.geographies = ['Oslo', 'Bergen']
    expect(placeOf(withForm(newDraft(HOTELS), icp))).toBe('Oslo')
    expect(placeOf(withForm(newDraft(HOTELS), emptyIcp()))).toBeNull()
  })
})

describe('whoOf', () => {
  it('keeps the suggestion’s titles for the same kind only', () => {
    expect(whoOf(newDraft(HOTELS))).toEqual(['Housekeeping managers'])
    expect(whoOf(withText(newDraft(HOTELS), 'Hotels in Rome'))).toEqual(['Housekeeping managers'])
    expect(whoOf(withText(newDraft(HOTELS), 'Law firms in Rome'))).toEqual([])
    expect(whoOf(typed('Hotels'))).toEqual([])
  })
})

describe('the form', () => {
  it('shows the search the press would run', () => {
    const target = formOf(newDraft(HOTELS), null).target
    expect(target).toMatchObject({ description: HOTELS.search, geographies: ['Queens'], industries: ['Hotels'], buyer_titles: ['Housekeeping managers'] })
  })

  it('and the box stay one text, whichever was typed in', () => {
    const icp = emptyIcp()
    icp.target.description = 'Law firms'
    const formed = withForm(newDraft(HOTELS), icp)
    expect(formed.text).toBe('Law firms')
    const again = withText(formed, 'Law firms in Rome')
    expect(again.icp!.target.description).toBe('Law firms in Rome')
    expect(icp.target.description, 'the form passed in is not changed').toBe('Law firms')
    expect(formOf(again, null)).toBe(again.icp)
    expect(typed('Hotels').icp).toBeNull()
  })

  it('says where a field came from only while it still says that', () => {
    const icp = emptyIcp()
    icp.source.what_we_sell = 'Rug cleaning'
    icp.target.competitors = ['Acme Rugs']
    const provenance = {
      'source.what_we_sell': { value: 'Rug cleaning', from: 'company_profile' },
      'target.competitors': { value: 'Acme Rugs', from: 'company_profile' },
    } as unknown as IcpDraft['provenance']
    const seeded: IcpDraft = { icp, provenance }
    const changed = { ...icp, target: { ...icp.target, competitors: ['Someone else'] } }
    expect(Object.keys(provenanceOf(changed, seeded))).toEqual(['source.what_we_sell'])
    expect(provenanceOf(changed, null)).toEqual({})
  })
})

describe('nameOf', () => {
  it('is the kind and the place, until the person types one', () => {
    expect(nameOf(typed('Hotels'))).toBe('Hotels in Brooklyn')
    expect(nameOf(newDraft(HOTELS))).toBe('Hotels in Queens')
    expect(nameOf(newDraft())).toBe('')
    expect(nameOf({ ...newDraft(HOTELS), name: 'Mine' })).toBe('Mine')
    expect(nameOf({ ...newDraft(HOTELS), name: '' }), 'an emptied name stays empty').toBe('')
  })
})

describe('draftFromRequest', () => {
  it('puts a turned-away press back as it was: pressing again asks for the same thing', () => {
    const icp = emptyIcp()
    icp.target.description = 'Hotels in Queens with rugs'
    icp.target.buyer_titles = ['Owners']
    for (const draft of [newDraft(HOTELS), newDraft(FUNDS), { ...newDraft(HOTELS), name: 'Mine', exclude_crm: false, exclude_other_lists: true, exclude_contacted: 'off' as const }, withForm(newDraft(HOTELS), icp)]) {
      const request = cleanRequest(requestOf(draft))
      expect(cleanRequest(requestOf(draftFromRequest(request)))).toEqual(request)
    }
  })

  it('reads an empty request as a new search', () => {
    expect(draftFromRequest({}, 'Brooklyn')).toEqual(newDraft(null, 'Brooklyn'))
  })
})
