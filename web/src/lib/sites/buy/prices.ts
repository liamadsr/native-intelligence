/** The public price list (app/pricing/addresses): what a plain name costs with each ending we sell. */
import type { Seller } from './seller'
import { seller } from './seller'
import { ENDINGS, type Price } from './types'

const HOUR = 3_600_000
/** A name nobody has: plain names of one ending all cost the same. */
const PLAIN = 'a-plain-name-to-look-up-prices-7f3a'
let kept: { at: number; prices: Price[] } | null = null

/** Null: nothing is sold here. Kept for an hour, so visitors never make us ask the seller. */
export async function publicPrices(now = Date.now(), s: Seller | null = seller()): Promise<{ prices: Price[]; at: number } | null> {
  if (!s) return null
  if (!kept || now - kept.at > HOUR) {
    const found = await s.look(ENDINGS.map((e) => `${PLAIN}.${e}`))
    kept = { at: now, prices: found.filter((f) => f.state === 'free').map(({ name, first, renew }) => ({ name: name.slice(name.indexOf('.')), first, renew })) }
  }
  return kept
}
