/** The public price list (app/pricing/addresses): what a plain name costs with each ending we sell. */
import type { Seller } from './seller'
import { seller } from './seller'
import { ENDINGS, type Price } from './types'

export interface PublicPrice extends Price {
  /** Getting a deleted address back. Null: the seller didn't say, and the page says so. */
  restore: number | null
}

const HOUR = 3_600_000
/** A name nobody has: plain names of one ending all cost the same. */
const PLAIN = 'a-plain-name-to-look-up-prices-7f3a'
let kept: { at: number; prices: PublicPrice[] } | null = null

/** Null: nothing is sold here. Kept for an hour, so visitors never make us ask the seller. */
export async function publicPrices(now = Date.now(), s: Seller | null = seller()): Promise<{ prices: PublicPrice[]; at: number } | null> {
  if (!s) return null
  if (!kept || now - kept.at > HOUR) {
    const [found, restore] = await Promise.all([
      s.look(ENDINGS.map((e) => `${PLAIN}.${e}`)),
      // The prices of a year stand without it.
      s.restorePrices(ENDINGS).catch((e): Record<string, number | null> => (console.error('[domains] the restore fees didn’t load', e), {})),
    ])
    kept = { at: now, prices: found.filter((f) => f.state === 'free').map(({ name, first, renew }) => ({ name: name.slice(name.indexOf('.')), first, renew, restore: restore[name.slice(name.indexOf('.') + 1)] ?? null })) }
  }
  return kept
}
