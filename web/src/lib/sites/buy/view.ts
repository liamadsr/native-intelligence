/** What the Address tab and the page to buy on show. The polled read asks our tables only, never the seller. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { getBusinessProfile } from '@/lib/customers/store'
import { appUrl } from '@/lib/app-url'
import { normalizeE164 } from '@/lib/twilio/phone'
import { businessOf, getSite } from '../store'
import type { CustomerSite } from '../types'
import { choose, closeTo, readAsked } from './names'
import { cardsOf, isUsed, nowOf, sellerOf, type BuyDeps } from './order'
import { heldOf, lastBuy, lastPaid } from './store'
import { AGREEMENT, BACK_DAYS, DAY, isSold, renewalDay, type BuyView, type Found, type FoundNames, type Owner, type Quote } from './types'

export async function readBuyView(db: SupabaseClient, site: CustomerSite, canChange: boolean, deps: BuyDeps = {}): Promise<BuyView> {
  const [held, last] = await Promise.all([heldOf(db, site.workspaceId), lastBuy(db, site.workspaceId)])
  const [paid, used] = held ? await Promise.all([lastPaid(db, held.name), isUsed(db, held)]) : [null, false]
  // An ended order is shown until they close it, or for a day.
  const showing = last && last.state !== 'done' && !last.seenAt && (last.state !== 'failed' || nowOf(deps) - Date.parse(last.updatedAt) < DAY) ? last : null
  const now = nowOf(deps)
  const ends = held ? Date.parse(held.expiresAt) : 0
  const renews = Date.parse(renewalDay(ends))
  return {
    open: !!sellerOf(deps),
    order: canChange && showing ? { id: showing.id, name: showing.name, state: showing.state, why: showing.why, cents: showing.cents, renewCents: showing.renewCents } : null,
    held: canChange && held
      ? {
          name: held.name, expiresAt: held.expiresAt, renewsAt: renewalDay(held.expiresAt), renewCents: held.renewCents, askedCents: held.askedCents, renew: held.renew, renewWhy: held.renewWhy, registeredAt: held.registeredAt,
          card: held.card, owner: held.owner, confirmBy: held.confirmBy, lockedUntil: held.lockedUntil && Date.parse(held.lockedUntil) > nowOf(deps) ? held.lockedUntil : null, leavingUntil: held.leavingUntil, used,
          receipt: paid ? { url: paid.receiptUrl, cents: paid.cents, at: paid.updatedAt } : null,
          ranOut: ends < now, backUntil: new Date(ends + BACK_DAYS * DAY).toISOString(), canGetBack: ends < now && now < ends + BACK_DAYS * DAY,
          confirmOver: !!held.confirmBy && Date.parse(held.confirmBy) < now, soon: now < renews && now > renews - 30 * DAY, fresh: now - Date.parse(held.registeredAt) < DAY,
        }
      : null,
  }
}

/** The page with the button, for a text. It needs their sign-in, and buys nothing by being opened. */
export const buyLink = (workspaceId: string, name: string): string => `${appUrl()}/website-address?name=${encodeURIComponent(name)}&switch_to=${workspaceId}`

const NOT_HERE = 'Addresses can’t be bought here yet.'
export type Asked<T> = { ok: true; value: T } | { ok: false; error: string }

/** Names to choose from, with both prices. `text` empty: from the name on the website. */
export async function findNames(db: SupabaseClient, workspaceId: string, text: string | null, deps: BuyDeps = {}): Promise<Asked<FoundNames>> {
  const s = sellerOf(deps)
  if (!s) return { ok: false, error: NOT_HERE }
  const words = text?.trim() || (await getSite(db, workspaceId))?.draft?.name || (await businessOf(db, workspaceId, [])).name
  const asked = readAsked(words)
  if (!asked) return { ok: false, error: 'Type a name, such as yourshop.com.' }
  if (asked.name && !isSold(asked.name)) {
    if (!closeTo(asked.base).length) return { ok: false, error: 'We don’t sell that ending. Try the name with .com.' }
  }
  const sold = asked.name && isSold(asked.name) ? asked.name : null
  const names = [...new Set([...(sold ? [sold] : []), ...closeTo(asked.base)])]
  return { ok: true, value: { text: words, ...choose(sold, await s.look(names), new Date(nowOf(deps)).toISOString()) } }
}

/** Their address as they wrote it for customers: "118 Elm Street, Harbor City, NY 10999". A guess they look at before they buy. */
export function readStreet(text: string): Pick<Owner, 'street' | 'city' | 'state' | 'zip'> | null {
  const m = /(\d+[A-Za-z]? [^,\n;:.]{3,60}),\s*([A-Z][A-Za-z .'-]{1,40}),\s*([A-Z]{2})\s+(\d{5}(?:-\d{4})?)\b/.exec(text)
  return m && { street: m[1].trim(), city: m[2].trim(), state: m[3], zip: m[4] }
}
/** Who will own it, as far as we know: they see it, and can change it, before they press Buy. */
export async function guessOwner(db: SupabaseClient, workspaceId: string, user: { email: string | null; name: string | null }): Promise<Owner> {
  const [profile, business] = await Promise.all([getBusinessProfile(db, workspaceId), businessOf(db, workspaceId, [])])
  const facts = profile?.customerFacts ?? ''
  const [first = '', ...rest] = (user.name ?? '').trim().split(/\s+/)
  const phone = /\(?\d{3}\)?[ .-]?\d{3}[ .-]\d{4}/.exec(facts)?.[0]
  return { first, last: rest.join(' '), company: business.nameKnown ? business.name : '', ...(readStreet(facts) ?? { street: '', city: '', state: '', zip: '' }), country: 'US', email: user.email ?? '', phone: (phone && normalizeE164(phone)) || '' }
}

export async function quoteFor(db: SupabaseClient, site: CustomerSite, user: { id: string; email: string | null; name: string | null }, name: string, deps: BuyDeps = {}): Promise<Asked<Quote>> {
  const s = sellerOf(deps)
  if (!s) return { ok: false, error: NOT_HERE }
  if (!isSold(name)) return { ok: false, error: 'We don’t sell that ending.' }
  const last = await lastBuy(db, site.workspaceId)
  const [[found], card, owner] = await Promise.all([s.look([name]) as Promise<Found[]>, cardsOf(deps, s).card(user.id), last?.userId === user.id ? last.owner : guessOwner(db, site.workspaceId, user)])
  // About a year from now, less a week. The registry's own day follows once it is theirs.
  return { ok: true, value: { found, card, owner, agreement: AGREEMENT, renewsAt: renewalDay(nowOf(deps) + 365 * DAY) } }
}
