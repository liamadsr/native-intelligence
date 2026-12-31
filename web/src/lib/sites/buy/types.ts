/** Buying an address inside the app (migration 759). Client-safe. */

/** Whose it is, as the registry asks for it. Goes to the seller and nowhere else: never to a model, a log or a public page. */
export interface Owner {
  first: string
  last: string
  company: string
  street: string
  city: string
  state: string
  zip: string
  /** Two letters. */
  country: string
  email: string
  /** +15555550118 */
  phone: string
}

/** Cents, so nothing is ever rounded on the way. */
export interface Price {
  name: string
  first: number
  renew: number
}
export interface Found extends Price {
  /** special: a name with a price of its own, which we don't sell. */
  state: 'free' | 'taken' | 'special'
}
export interface FoundNames {
  /** What was looked for: their words, or the website's own name. */
  text: string
  asked: Found | null
  names: Array<Found & { pick?: true; note?: string; steep?: true }>
  /** When the prices were read. */
  at: string
}

export type OrderWhy = 'card' | 'no-card' | 'bank' | 'taken' | 'price' | 'special' | 'refused' | 'silent'
export interface OrderView {
  id: string
  name: string
  state: 'holding' | 'registering' | 'done' | 'failed'
  why: OrderWhy | null
  cents: number
  renewCents: number
}
export interface HeldView {
  name: string
  expiresAt: string
  /** When the next year is paid: a week before it runs out. */
  renewsAt: string
  renewCents: number
  /** A higher price that waits for their yes. */
  askedCents: number | null
  renew: boolean
  renewWhy: OrderWhy | null
  registeredAt: string
  card: string | null
  owner: Owner
  /** The seller's email that has to be answered, until it is. */
  confirmBy: string | null
  /** The day it can move to another company from, when that is still ahead. */
  lockedUntil: string | null
  leavingUntil: string | null
  /** Their website is on it, or on its way there. */
  used: boolean
  receipt: { url: string | null; cents: number; at: string } | null
  /** What the day is today, said by the server: `fresh` in its first day, `soon` in the month before it renews. */
  ranOut: boolean
  /** After it ran out: until when it can be had back for a year's price. */
  backUntil: string
  canGetBack: boolean
  confirmOver: boolean
  soon: boolean
  fresh: boolean
}
export interface BuyView {
  /** Addresses can be bought here. */
  open: boolean
  order: OrderView | null
  held: HeldView | null
}
/** All that stands beside the Buy button. Read again, whole, when it is pressed. */
export interface Quote {
  found: Found
  card: string | null
  owner: Owner
  agreement: typeof AGREEMENT
  /** The first renewal. */
  renewsAt: string
}

/** The company that registers names. The rest of the app knows nothing else of it. */
export const SELLER = 'name.com'
/**
 * What the one tick on the buying page stands for. `version` is kept with the
 * order as the record of it, so it names all of it: change it whenever the
 * tick's words or an agreement change, and older pages have to be loaded again.
 */
export const AGREEMENT = {
  version: 'At least 18; name.com Registration Agreement, read 2026-12-30; Whois Privacy Service Agreement (name.com/policies/idp), last updated 2018-04-25',
  registration: 'https://www.name.com/policies/registration-agreement',
  privacy: 'https://www.name.com/policies/idp',
} as const
/** ICANN's page that a seller of addresses has to link to. */
export const RIGHTS_URL = 'https://www.icann.org/resources/pages/benefits-2013-09-16-en'
export const DAY = 86_400_000
export const RENEW_DAYS_BEFORE = 7
/** After it ran out it can still be had back at the price of a year, for about this long. */
export const BACK_DAYS = 25
export const renewalDay = (expiresAt: string | number): string => new Date(new Date(expiresAt).getTime() - RENEW_DAYS_BEFORE * DAY).toISOString()
export const money = (cents: number): string => `$${(cents / 100).toFixed(2)}`
/** The registry's own day, whatever the clock here says. */
export const dayOf = (iso: string, year = false): string => new Date(iso).toLocaleDateString('en-US', { month: 'long', day: 'numeric', ...(year ? { year: 'numeric' } : {}), timeZone: 'UTC' })

/** The endings we sell: ones a business uses, whose prices a person can foresee. */
export const ENDINGS = ['com', 'net', 'co', 'org', 'shop', 'store', 'biz', 'info', 'online', 'site'] as const
export const isSold = (name: string): boolean => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.[a-z]+$/.test(name) && (ENDINGS as readonly string[]).includes(name.slice(name.indexOf('.') + 1))
