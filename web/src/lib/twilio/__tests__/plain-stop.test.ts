import { describe, expect, it } from 'vitest'
import { isPlainStop } from '../keywords'

describe('asking us to stop in ordinary words', () => {
  it.each(['Stop texting me', "please don't text me again", 'don’t text me anymore.', 'No more texts', 'unsubscribe me', 'Take me off your list please'])('%j stops', (t) => expect(isPlainStop(t)).toBe(true))
  it.each(['stop texting me about the florist', 'Tell Dana to stop texting me', 'stop the newsletter', "don't send it", 'no', ''])('%j does not', (t) => expect(isPlainStop(t)).toBe(false))
})
