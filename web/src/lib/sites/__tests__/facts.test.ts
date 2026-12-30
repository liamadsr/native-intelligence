/** Things a careless model slips in beside something true. */
import { describe, expect, it } from 'vitest'
import { checkHours, checkPages, checkPrice, unsourced } from '../check-facts'

const owner = 'Market bunch 38. Our shop on 12 Oak Street is open Mon-Fri 9-5, closed Sunday. We don’t do same day delivery and we are not licensed.'
const known = { profile: '', owner }
const HOURS = 'Our shop on 12 Oak Street is open Mon-Fri 9-5, closed Sunday'

describe('a price', () => {
  const price = (text: string, quote = 'Market bunch 38') => checkPrice('The market bunch', { text, quote }, { profile: '', owner: quote })?.text ?? null
  it('is only the price', () => {
    expect(price('$38')).toBe('$38')
    expect(price('38')).toBe('$38')
    expect(price('from 45', 'Market bunch from 45')).toBe('from $45')
    expect(price('45', 'Market bunch from 45')).toBe('from $45')
    expect(price('38 dollars', 'Market bunch 38 dollars')).toBe('38 dollars')
    expect(price('$38, best price in town, free delivery')).toBeNull()
    expect(price('€38')).toBeNull()
    expect(price('€38', 'Market bunch 38 euros')).toBe('€38')
    expect(price('$38', 'Market bunch 38 euros')).toBeNull()
    expect(price('$38 each', 'Market bunch 38')).toBe('$38 each')
  })
})

describe('hours', () => {
  const hours = (text: string, quote = HOURS) => checkHours('Oak Street', { text, quote }, { profile: '', owner: quote })?.text ?? null
  it('are the times of those days', () => {
    for (const ok of ['Mon–Fri 9–5', 'Monday to Friday, 9 to 5', 'Mon–Fri 9–5, closed Sunday', 'Tuesday to Thursday, 9 to 5']) expect(hours(ok), ok).toBe(ok)
    for (const no of ['Sunday 9–5', 'Mon–Sun 9–5', 'Mon–Fri 9–5, award-winning service', 'Saturday 9–5', 'Closed Monday', 'Every day 9–5']) expect(hours(no), no).toBeNull()
  })
  it('stay with their own day when there are several', () => {
    const q = 'open Mon-Fri 9am-5pm, Sat 10am-2pm, closed Sunday and Monday morning'
    expect(hours('Sat 9am–5pm', 'Mon-Fri 9am-5pm, Sat 10am-2pm')).toBeNull()
    expect(hours('Mon–Fri 9am–5pm, Sat 10am–2pm', 'Mon-Fri 9am-5pm, Sat 10am-2pm')).not.toBeNull()
    expect(hours('Sat 10am–2am', q)).toBeNull()
    expect(hours('Monday, Wednesday and Friday, 8 to 4', 'Mon, Wed and Fri 8-4')).not.toBeNull()
  })
})

describe('a claim they said no to', () => {
  it('is no source for the opposite', () => {
    for (const s of ['We offer same day delivery.', 'We are licensed.']) expect(unsourced(s, known), s).not.toBeNull()
    expect(unsourced('We don’t do same day delivery.', known)).toBeNull()
    const list = { profile: '', owner: 'We are not licensed, bonded or insured. We deliver, no walk-ins.' }
    for (const s of ['Bonded.', 'Insured.', 'Walk-ins welcome.']) expect(unsourced(s, list), s).not.toBeNull()
    for (const s of ['We deliver.', 'No walk-ins.']) expect(unsourced(s, list), s).toBeNull()
  })
})

it('gives a place a plain name when the model boasts in it', () => {
  const at = (name: string) => checkPages([{ slug: '', title: 'Home', description: '', blocks: [{ type: 'places', title: 'Where we are', items: [{ name, address: { text: '12 Oak Street', quote: HOURS }, hours: null, phone: null }] }] }], { known, name: 'Fernhill', photo: () => null, hasPhone: false })
  const place = (n: string) => at(n).pages[0].blocks.flatMap((b) => (b.type === 'places' ? b.items.map((i) => i.name) : []))
  expect(place('Oak Street')).toEqual(['Oak Street'])
  expect(place('Award-winning flagship, voted #1')).toEqual(['12 Oak Street'])
})
