/** Where a record's properties stand: in the page once it has room for them, else behind the header's button. */
import { expect, it } from 'vitest'
import { embeddedPropertiesMinPx } from '../card-body'

it('Full width: a 1440 window keeps the button, a 1920 one shows them inside the middle column', () => {
  // The sections (248px) and the side column (380px) at their usual widths.
  const middle = (window: number) => window - 248 - 380
  expect(middle(1440)).toBeLessThan(embeddedPropertiesMinPx('wide'))
  expect(middle(1920)).toBeGreaterThanOrEqual(embeddedPropertiesMinPx('wide'))
  // The reading width and the column, both whole.
  expect(embeddedPropertiesMinPx('wide')).toBe(736 + 320)
})

it('Floating is as it was', () => {
  expect(embeddedPropertiesMinPx('floating')).toBe(920)
})
