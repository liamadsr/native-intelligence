/** The words a search uses about itself, worked out from what the person typed. */
import { describe, expect, it } from 'vitest'
import { PROSPECT_DISMISSED_REASONS } from '../types'
import { capital, countOf, DEFAULT_NOUN, DISMISS_REASON_TEXT, dollars, listNameFor, nounOf, peopleOf, placeIn, resetDay, singularOf, wholeDollars, whoPhrase } from '../words'

describe('nounOf', () => {
  it.each([
    ['Hotels in New York City with rugs in their rooms', 'hotel', 'hotels'],
    ['Property management companies', 'property management company', 'property management companies'],
    ['IT companies in Austin', 'IT company', 'IT companies'],
    ['B2B software companies, 50 to 200 people', 'B2B software company', 'B2B software companies'],
    ['  Churches   near Queens ', 'church', 'churches'],
  ])('%s', (text, one, many) => {
    expect(nounOf(text)).toEqual({ one, many })
  })

  it.each([null, undefined, '', '   ', 'Find me some really good hotels in Rome', 'Law firm in Boston', 'Companies2 in Boston', 'fitness'])(
    'falls back to businesses for %j',
    (text) => {
      expect(nounOf(text)).toBe(DEFAULT_NOUN)
    },
  )
})

describe('counting', () => {
  it('singularOf changes the last word only', () => {
    expect(singularOf('agencies')).toBe('agency')
    expect(singularOf('businesses')).toBe('business')
    expect(singularOf('glass boxes')).toBe('glass box')
    expect(singularOf('warehouses')).toBe('warehouse')
    expect(singularOf('glass')).toBe('glass')
  })

  it('agrees with the number', () => {
    const hotels = { one: 'hotel', many: 'hotels' }
    expect([0, 1, 24].map((n) => countOf(n, hotels))).toEqual(['0 hotels', '1 hotel', '24 hotels'])
    expect([0, 1, 12].map(peopleOf)).toEqual(['0 people', '1 person', '12 people'])
  })

  it('capital leaves the rest alone', () => {
    expect(capital('iT companies')).toBe('IT companies')
    expect(capital('')).toBe('')
  })
})

describe('placeIn', () => {
  it.each([
    ['Hotels in New York City with rugs', 'New York City'],
    ['Hotels in New York, NY, with pools', 'New York, NY'],
    ['Cafes near the Bronx', 'the Bronx'],
    ['Cafes in Queens and Brooklyn', 'Queens and Brooklyn'],
    ['Cafes in Queens and other areas', 'Queens'],
    ['Cafés in São Paulo.', 'São Paulo'],
  ])('%s', (text, place) => {
    expect(placeIn(text)).toBe(place)
  })

  it('is null when no capitalized place is named', () => {
    for (const text of [null, '', 'Hotels', 'Hotels with rugs in their rooms', 'hotels in brooklyn']) expect(placeIn(text)).toBeNull()
  })
})

describe('listNameFor', () => {
  it('is the kind and the place', () => {
    expect(listNameFor('Hotels in New York City with rugs in their rooms')).toBe('Hotels in New York City')
    expect(listNameFor('IT companies that sell to schools.')).toBe('IT companies')
  })

  it('is the text itself when it names no kind, cut to fit the sidebar', () => {
    expect(listNameFor('anyone who fixes boats;')).toBe('Anyone who fixes boats')
    const long = listNameFor(`somebody who ${'really '.repeat(20)}cleans`)
    expect(long.length).toBeLessThanOrEqual(58)
    expect(long.endsWith('…')).toBe(true)
  })

  it('is never empty', () => {
    expect(listNameFor('  ')).toBe('New list')
    expect(listNameFor('...')).toBe('New list')
  })
})

describe('whoPhrase', () => {
  it('reads as one phrase, with the rest counted', () => {
    expect(whoPhrase([])).toBe('Anyone who decides')
    expect(whoPhrase([' ', ''])).toBe('Anyone who decides')
    expect(whoPhrase(['owners'])).toBe('Owners')
    expect(whoPhrase(['Housekeeping managers', 'General managers'])).toBe('Housekeeping managers and general managers')
    expect(whoPhrase(['Owners', 'Buyers', 'Chefs', 'Cooks', 'Clerks'])).toBe('Owners, Buyers and chefs, and 2 more')
  })
})

describe('whoPhrase with titles in the singular', () => {
  it('makes them plural, and says a shared last word once', () => {
    expect(whoPhrase(['Owner'])).toBe('Owners')
    expect(whoPhrase(['Housekeeping manager', 'General manager'])).toBe('Housekeeping and general managers')
    expect(whoPhrase(['Owner', 'General manager'])).toBe('Owners and general managers')
  })

  it('leaves titles alone when one of them takes no s', () => {
    expect(whoPhrase(['VP Sales', 'Owner'])).toBe('VP Sales and owner')
  })
})

describe('money and days', () => {
  it('always shows cents, and never a negative or broken amount', () => {
    expect(dollars(0.75)).toBe('$0.75')
    expect(dollars('0.420000')).toBe('$0.42')
    for (const bad of [null, undefined, NaN, -1, 'x']) expect(dollars(bad)).toBe('$0.00')
  })

  it('wholeDollars drops the cents when there are none', () => {
    expect(wholeDollars(20)).toBe('$20')
    expect(wholeDollars(20.5)).toBe('$20.50')
  })

  it('names the reset day in UTC, whatever the clock here says', () => {
    expect(resetDay('2027-01-01T00:00:00.000Z')).toBe('January 1')
    for (const bad of [null, undefined, '', 'soon']) expect(resetDay(bad)).toBe('the 1st')
  })
})

it('has words for every reason to dismiss', () => {
  expect(Object.keys(DISMISS_REASON_TEXT).sort()).toEqual([...PROSPECT_DISMISSED_REASONS].sort())
})
