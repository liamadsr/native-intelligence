/**
 * What we need of a company that registers names. Two of them: name.com
 * (name-com.ts), and a made-up one for our own machines (made-up.ts).
 *
 * Every call that could cost money answers in three ways, and "unsure" is one
 * of them: no answer is never read as a no, or a name is bought twice.
 */
import { madeUpSeller } from './made-up'
import { nameComSeller } from './name-com'
import type { Found, Owner } from './types'

export type Answer = { did: 'done' } | { did: 'no'; why: 'taken' | 'price' | 'refused' } | { did: 'unsure' }
export interface AtSeller {
  expiresAt: string
  locked: boolean
  lockedUntil: string | null
  /** The owner pressed the link in the seller's email. */
  confirmed: boolean
}
export interface SellerLine {
  type: 'CNAME' | 'A'
  /** '' is the name itself. */
  host: string
  value: string
}
export interface Seller {
  id: 'name.com' | 'made-up'
  /** Free, and at which prices, right now. In the order asked. */
  look(names: readonly string[]): Promise<Found[]>
  /** What it costs to restore a deleted name, by ending ("com"). Null: the seller doesn't say. */
  restorePrices(endings: readonly string[]): Promise<Record<string, number | null>>
  /** What a year costs for a name we registered. */
  renewPrice(name: string): Promise<number>
  /** `key`: the same press asked again is the same purchase. */
  register(args: { name: string; owner: Owner; cents: number; key: string }): Promise<Answer>
  /** How the purchase of a name we asked for at `since` stands: open until the registry said yes. */
  order(name: string, since: string): Promise<'open' | 'done' | 'failed' | 'none'>
  renew(args: { name: string; cents: number }): Promise<Answer>
  /** Null: this name isn't in our account (any more). */
  held(name: string): Promise<AtSeller | null>
  setOwner(name: string, owner: Owner): Promise<void>
  setLocked(name: string, locked: boolean): Promise<void>
  /** The code another company asks for. */
  code(name: string): Promise<string>
  /** The confirmation email once more. recent: it was sent just now. no: there is nothing to confirm there. */
  sendAgain(name: string): Promise<'sent' | 'recent' | 'no'>
  setLines(name: string, lines: readonly SellerLine[]): Promise<void>
}

/**
 * SITES_SELLER: 'name.com' sells for real. Empty: nothing is sold in
 * production, and on our own machines a made-up seller answers, which
 * registers nothing and takes no money.
 */
export function seller(): Seller | null {
  const which = process.env.SITES_SELLER?.trim().toLowerCase()
  if (which === 'name.com') {
    const [user, token] = [process.env.NAME_COM_USERNAME?.trim(), process.env.NAME_COM_TOKEN?.trim()]
    return user && token ? nameComSeller({ user, token }) : null
  }
  return process.env.NODE_ENV === 'production' ? null : madeUpSeller()
}
