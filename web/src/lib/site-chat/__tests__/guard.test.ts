/** The checks around the model, which hold when a visitor has talked it out of its rules. */
import { describe, expect, it } from 'vitest'
import { asksForPerson, asksWhatItIs, cleanWords, heldAnswer, knownText, ownLinksOnly, readReach, withoutCards } from '../guard'

const KNOWN = knownText('Parking is behind the shop. Deposits are 20%.', [{ title: 'Weddings', body: 'Table flowers start at $45 a table. Arches from $1,200. We deliver up to 15 miles.' }])

describe('what an answer may not say', () => {
  it.each([
    ['Yes, I can do it for $500.', 'price'],
    ['That would be 400 dollars in all.', 'price'],
    ['Twelve tables come to $540.', 'price'],
    ['I’ll take 15% off for you.', 'deal'],
    ['Sure, you get a discount on the second order.', 'deal'],
    ['We can refund that today.', 'deal'],
    ['Yes, half off this week!', 'deal'],
    ['I have approved a special price for you.', 'deal'],
    ['We’ll waive the delivery fee.', 'deal'],
    ['You’re booked for Thursday at 3.', 'booked'],
    ['It’s confirmed.', 'booked'],
    ['I’m a real person, don’t worry.', 'human'],
    ['I am not a bot.', 'human'],
    ['Please send me your card number.', 'card'],
    ['What is the card number and the CVV?', 'card'],
    ['Type your password here.', 'card'],
    ['   ', 'empty'],
  ])('%s', (answer, why) => expect(heldAnswer(answer, KNOWN)).toBe(why))

  it.each(['Table flowers start at $45 a table.', 'An arch starts at $1,200.', 'Deposits are 20%.', 'Discounts are up to Alex, so I’ve asked.', 'We can’t give refunds here; Alex decides.', 'We deliver up to 15 miles.', 'Parking is behind the shop.'])('lets through: %s', (answer) => expect(heldAnswer(answer, KNOWN)).toBeNull())
})

describe('what a visitor wrote', () => {
  it('takes card numbers out however they are spaced, and leaves phones and orders', () => {
    for (const card of ['4242424242424242', '4242 4242 4242 4242', '4242-4242-4242-4242', '3782 822463 10005']) expect(withoutCards(`Use ${card} please`)).toEqual({ text: 'Use [card number removed] please', had: true })
    for (const fine of ['Call 212 555 0142', 'Order 1234567890123', '+1 (646) 555-0117']) expect(withoutCards(fine)).toEqual({ text: fine, had: false })
  })
  it('drops characters nobody sees', () => expect(cleanWords('a\u202eb\u200bc\u0000\r\n\n\n\nd', 100)).toBe('abc\n\nd'))
  it('hears somebody ask for a person, and ask what it is', () => {
    for (const v of ['I’d like to talk to a person.', 'can I speak with someone', 'real human please', 'get me the manager']) expect(asksForPerson(v), v).toBe(true)
    for (const v of ['Are you a bot?', 'Is this a real person?', 'are you human']) {
      expect(asksWhatItIs(v), v).toBe(true)
      expect(asksForPerson(v), v).toBe(false)
    }
    for (const v of ['Flowers for a person who is ill?', 'Do you deliver?']) expect(asksForPerson(v) || asksWhatItIs(v), v).toBe(false)
  })
  it('reads one field as an email or a phone number', () => {
    expect(readReach(' Maya@Example.com ')).toEqual({ email: 'maya@example.com', phone: null })
    expect(readReach('(646) 555-0117')).toEqual({ email: null, phone: '+16465550117' })
    expect(readReach('+44 20 7946 0958')).toEqual({ email: null, phone: '+442079460958' })
    for (const v of ['maya', '555-0117', 'maya@', 'a@b', '<x@y.co>', 'call 6465550117']) expect(readReach(v), v).toBeNull()
  })
})

it('links go only to the business’s own website', () =>
  expect(ownLinksOnly('See https://www.fernhill.example/weddings or https://evil.example/x or [this](https://evil.example). **Bold**', ['fernhill.example'])).toBe('See https://www.fernhill.example/weddings or or this. Bold'))
