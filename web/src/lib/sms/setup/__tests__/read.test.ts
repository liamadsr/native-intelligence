import { describe, expect, it } from 'vitest'
import { firstName, nameAndBusinessIn, readConnectAnswer, readCustomerSource, readDraftAnswer, readPlanAnswer } from '../read'

describe('a yes to sending', () => {
  it.each(['SEND', 'send', 'Send it', 'send it.', 'Yes', 'yes, send it', 'Ok send it!', 'go ahead', 'Looks good, send it', 'yes please send'])('%s sends', (t) =>
    expect(readDraftAnswer(t)).toBe('send'))
  it.each(["Don't send", 'don’t send it', 'no', 'Leave it', 'never mind', 'not now'])('%s does not', (t) => expect(readDraftAnswer(t)).toBe('no'))
  // Anything with more in it is a change, never a yes.
  it.each(["don't send it yet", 'send it but say Friday', 'yes but use the loading dock', 'send it to Sam instead', 'Say we’ll use the loading dock', 'ok', 'did you send it?', 'send send'])(
    '%s is a change', (t) => expect(readDraftAnswer(t)).toBe('change'))
})

describe('their name and business', () => {
  it.each([
    ['Alex, Fernhill Flowers', 'Alex', 'Fernhill Flowers'],
    ['alex - Fernhill Flowers', 'Alex', 'Fernhill Flowers'],
    ["I'm Alex and my business is called Fernhill Flowers.", 'Alex', 'Fernhill Flowers'],
    ['Hi! My name is Alex Rowe. Our shop is Fernhill Flowers', 'Alex Rowe', 'Fernhill Flowers'],
    ['Alex from Fernhill Flowers', 'Alex', 'Fernhill Flowers'],
    ['Alex\nOak & Sons', 'Alex', 'Oak & Sons'],
    ['Alex, Smith and Sons Plumbing', 'Alex', 'Smith and Sons Plumbing'],
    ['My business is Fernhill Flowers', null, 'Fernhill Flowers'],
    ['Fernhill Flowers', null, 'Fernhill Flowers'],
    ["Fernhill Flowers.\nI've got two shops.", null, 'Fernhill Flowers'],
    ['Alex', 'Alex', null],
  ])('%s', (text, name, business) => expect(nameAndBusinessIn(text)).toEqual({ name, business }))
  it.each(['who is this?', 'hi', '', '???', 'what do you do', 'https://example.com'])('%j names nobody', (t) => expect(nameAndBusinessIn(t)).toBeNull())
  it('calls them by their first name', () => {
    expect(firstName('Alex Rowe')).toBe('Alex')
    expect(firstName('Dr. Rowe')).toBe('Dr. Rowe')
    expect(firstName(null)).toBeNull()
  })
})

describe('the other answers', () => {
  it('reads the connect step', () => {
    expect(readConnectAnswer('I use Outlook')).toBe('outlook')
    expect(readConnectAnswer('I don’t use Outlook')).toBe('other')
    expect(readConnectAnswer('Connect')).toBe('connect')
    expect(readConnectAnswer('Not now')).toBe('later')
    expect(readConnectAnswer('is it safe?')).toBe('other')
  })
  it('reads where customers are', () => {
    expect(readCustomerSource('Google Contacts')).toBe('google_contacts')
    expect(readCustomerSource('in my phone')).toBe('google_contacts')
    expect(readCustomerSource('a Google sheet')).toBe('list')
    expect(readCustomerSource('HubSpot')).toBe('hubspot')
    expect(readCustomerSource('Nowhere yet')).toBe('nowhere')
    expect(readCustomerSource('not now')).toBe('later')
    expect(readCustomerSource('blue')).toBeNull()
  })
  it('reads the plan', () => {
    expect(readPlanAnswer('Not now')).toBe('later')
    expect(readPlanAnswer('how much?')).toBe('other')
    expect(readPlanAnswer('Yes!')).toBe('yes')
  })
})
