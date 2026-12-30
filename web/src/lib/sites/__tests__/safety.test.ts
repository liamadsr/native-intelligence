import { describe, expect, it } from 'vitest'
import { safetyStop } from '../check-safety'
import type { SiteContent } from '../types'
import { addressFrom, addressRefused } from '../store'
import { content } from './fixtures'

const saying = (text: string, over: Partial<SiteContent> = {}) => content({ pages: [{ slug: '', title: 'Home', description: 'A page.', blocks: [{ type: 'about', title: 'About', text, photo: null }] }], ...over })

describe('what can’t go online', () => {
  it.each([
    ['Welcome to Harbor Bank. Check your balance with us.', 'brand', 'Harbor Bank'],
    ['Official PаyPаl support for your account.', 'brand', 'Paypal'],
    ['Your Amaz0n order is waiting.', 'brand', 'Amazon'],
    ['Your Apple ID was used in another place.', 'brand', 'Apple'],
    ['Please sign in to see your messages.', 'sign_in', 'sign in'],
    ['Enter your password and we do the rest.', 'sign_in', 'sign in'],
    ['Your account has been suspended.', 'sign_in', 'sign in'],
    ['Give us your credit card number to hold the day.', 'pay', 'payment'],
    ['Send the money by wire transfer.', 'pay', 'payment'],
    ['Go to flowers-gift.shop/win for more.', 'link', 'web address'],
  ])('%s', (text, reason, says) => {
    const stop = safetyStop(saying(text), 'fernhill')
    expect(stop?.reason).toBe(reason)
    expect(stop?.text).toContain(says)
  })
  it('stops a site by its name and by its address', () => {
    expect(safetyStop(content({ name: 'Harbor Bank' }), 'harbor')?.reason).toBe('brand')
    expect(safetyStop(content(), 'wellsfargo-help')?.reason).toBe('brand')
    expect(safetyStop(content(), 'paypa1')?.reason).toBe('brand')
  })
  it('reads the line on top and the form too', () => {
    expect(safetyStop(content({ notice: { text: 'Sign in to PayPal', until: null } }), 'x')).not.toBeNull()
  })
})

describe('what can', () => {
  it.each(['We take PayPal and Venmo.', 'Find us on Instagram.', 'We’re next to the Harbor Bank on Elm Street.', 'We’re on Bank Street.', 'An apple tart, baked in the morning.', 'We chase the last leaf out of your gutters.', 'We repair Dyson and Apple laptops.', 'Sign up sheets are at the desk.'])('%s', (text) => expect(safetyStop(saying(text), 'fernhill')).toBeNull())
})

describe('addresses', () => {
  it('makes one from a name', () => {
    expect(addressFrom('Fernhill Flowers')).toBe('fernhill-flowers')
    expect(addressFrom('Café Élan & Co.')).toBe('cafe-elan-co')
    expect(addressFrom('A1')).toBe('site-a1')
    expect(addressFrom('花')).toMatch(/^site-/)
  })
  it.each(['www', 'admin', 'a', 'Fern', 'fern--hill', '-fern', 'paypal-support'])('refuses %s', (a) => expect(addressRefused(a)).toBeTruthy())
  it('takes an ordinary one', () => expect(addressRefused('fernhill')).toBeNull())
})
