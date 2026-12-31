/**
 * One press of Buy, to its end. The card is held, the name is registered in
 * the customer's name, and only then is the money taken. An order can stop
 * after any step (a crash, a seller that doesn't answer), and the next run
 * goes on from there:
 *
 *   holding      the card is asked, once. When that stops half way the order
 *                ends: the hold is found and comes off, and they press again.
 *   registering  the seller is asked. Without an answer we look whether the
 *                name is ours; after a day the hold comes off, and we are told.
 *   done         the address is theirs and paid.
 *   failed       nothing was bought, and the hold is off.
 *
 * `press` is the only way in, and only the signed-in page's button calls it
 * (app/api/account/my-website/domain). No tool, text or card does.
 */
import * as Sentry from '@sentry/nextjs'
import type { SupabaseClient } from '@supabase/supabase-js'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { sendEmail } from '@/lib/email'
import { escapeHtml } from '@/lib/email/plain-text-to-html'
import { notifyOwner } from '@/lib/website/approval'
import { connectOwn, targets, type OwnDeps } from '../own/address'
import { askedFor, getDomainOf } from '../own/store'
import { getSiteById, withOwner } from '../store'
import { SITE_NOTE_KIND, type CustomerSite } from '../types'
import { madeUpCards, stripeCards, type Cards } from './cards'
import { seller, type AtSeller, type Seller } from './seller'
import { CLAIM_MS, claimRow, countBought, countTried, freeRow, getHeld, getOrder, heldOf, insertHeld, insertOrder, lastBuy, openOrders, orderByKey, updateHeld, updateOrder, type Held, type Order } from './store'
import { AGREEMENT, DAY, dayOf, isSold, type Found, type OrderWhy, type Owner } from './types'

export interface BuyDeps {
  seller?: () => Seller | null
  cards?: () => Cards
  now?: () => number
  tell?: typeof notifyOwner
  mail?: typeof sendEmail
  own?: OwnDeps
  unpaid?: typeof lacksPaidSeat
  connect?: typeof connectOwn
}
export const sellerOf = (deps: BuyDeps) => (deps.seller ?? seller)()
export const cardsOf = (deps: BuyDeps, s: Seller): Cards => deps.cards?.() ?? (s.id === 'made-up' ? madeUpCards : stripeCards())
export const nowOf = (deps: BuyDeps) => (deps.now ?? Date.now)()

/** In a day, for one business and for all of them: what stops a runaway. */
export const PER_BUSINESS = 3
export const PER_DAY = 40
/** Tries, cards that said no included: nobody tests cards here. */
export const TRIES = 10
const CONFIRM_DAYS = 15

/** Something a person here has to look at. Names the address, never its owner. */
export function alarm(what: string, name: string, err?: unknown): void {
  console.error(`[domains] LOOK AT THIS: ${what} (${name})`, err instanceof Error ? err.message : (err ?? ''))
  Sentry.captureMessage(`Domains: ${what}`, { level: 'error', extra: { name } })
}
/** Without an account there is no Website page: an answer to the email does it. */
const byMail = (text: string) => text.replace(/ On the Website page you see [^.]*\./, '').replace(/ on the Website page/g, ' by answering this email')
/**
 * In their chat, by text or by push, as they chose. When their account here is
 * gone, by email: the address is still theirs. The chat's words reach the
 * model, so they never hold the owner's street, phone or email.
 */
export async function tellFor(db: SupabaseClient, at: { name: string; owner: Owner; siteId: string | null; workspaceId: string | null; userId: string | null }, text: string, key: string, deps: BuyDeps): Promise<void> {
  const site = at.siteId ? await getSiteById(db, at.siteId) : null
  const userId = site ? (await withOwner(db, site)).ownerUserId : at.userId
  if (!userId || !at.workspaceId) {
    const sent = at.owner.email ? await (deps.mail ?? sendEmail)({ to: at.owner.email, subject: `About ${at.name}`, html: `<p>${escapeHtml(byMail(text)).replace(/\n/g, '<br>')}</p><p>You don’t have a Native Intelligence account for this address any more. It’s still yours: answer this email, and we do what you need with it.</p>` }).catch((error: unknown) => ({ error })) : { error: 'no email' }
    if (sent.error) alarm('its owner couldn’t be told something', at.name)
    return
  }
  await (deps.tell ?? notifyOwner)(db, { kind: SITE_NOTE_KIND, userId, workspaceId: at.workspaceId, text, key }).catch((err: unknown) => console.warn('[domains] owner not told:', err instanceof Error ? err.message : err))
}

export interface Press {
  /** Made by the page for this one press. */
  key: string
  name: string
  /** What stood on the button and beside it. */
  first: number
  renewCents: number
  owner: Owner
  renew: boolean
  agreed: string
}
export type Pressed = { ok: true; order: Order } | { ok: false; error: string; why?: OrderWhy; found?: Found }

export async function press(db: SupabaseClient, site: CustomerSite, userId: string, p: Press, deps: BuyDeps = {}): Promise<Pressed> {
  const s = sellerOf(deps)
  if (!s) return { ok: false, error: 'Addresses can’t be bought here yet.' }
  const now = nowOf(deps)
  // The same press again: a second click, or an answer that got lost on the way.
  const again = await orderByKey(db, p.key)
  if (again) return again.workspaceId === site.workspaceId && again.name === p.name ? { ok: true, order: again } : { ok: false, error: 'Load the page again.' }
  if (p.agreed !== AGREEMENT.version) return { ok: false, error: 'Tick that you’re at least 18 and agree to both agreements first.' }
  if (!isSold(p.name)) return { ok: false, error: 'We don’t sell that ending.' }
  if (site.status !== 'online') return { ok: false, error: 'Put your website online first. Then it can get its own address.' }
  if (await (deps.unpaid ?? lacksPaidSeat)(userId)) return { ok: false, error: 'Buying an address comes with every paid plan.' }
  const has = await heldOf(db, site.workspaceId)
  if (has) return { ok: false, error: `You bought ${has.name} already. Load the page again to see it.` }
  const since = new Date(now - DAY).toISOString()
  if ((await countTried(db, since, site.workspaceId)) >= TRIES) return { ok: false, error: 'That’s a lot of tries for one day. Try again tomorrow.' }
  if ((await countBought(db, since, site.workspaceId)) >= PER_BUSINESS) return { ok: false, error: 'That’s enough addresses for today. Try again tomorrow.' }
  if ((await countBought(db, since)) >= PER_DAY) {
    alarm('the daily limit on purchases was reached', p.name)
    return { ok: false, error: 'We can’t register more addresses today. Try again tomorrow.' }
  }

  // Once more, right before: the name and both prices as the seller has them now.
  const [found] = await s.look([p.name])
  if (found.state !== 'free') return { ok: false, why: found.state === 'taken' ? 'taken' : 'special', found, error: found.state === 'taken' ? 'Somebody just registered that name. You haven’t paid anything.' : 'This name has a special price. We don’t sell those.' }
  if (found.first !== p.first || found.renew !== p.renewCents) return { ok: false, why: 'price', found, error: 'The price changed while you looked. Nothing was bought.' }

  const order = await insertOrder(db, { key: p.key, kind: 'buy', workspace_id: site.workspaceId, site_id: site.id, user_id: userId, name: p.name, cents: p.first, renew_cents: p.renewCents, owner: p.owner, renew: p.renew, agreement: p.agreed, agreed_at: new Date(now).toISOString(), asked_at: new Date(now).toISOString() })
  if (order === 'open') {
    const twin = await orderByKey(db, p.key)
    if (twin) return { ok: true, order: twin }
    // Another window of theirs, or another business that was a moment faster.
    const last = await lastBuy(db, site.workspaceId)
    return last && (last.state === 'holding' || last.state === 'registering') ? { ok: false, error: `${last.name} is being registered for you right now. Load the page again to see it.` } : { ok: false, why: 'taken', error: 'That name is being registered right now.' }
  }
  // Another window of theirs may have finished since we looked.
  const meanwhile = await heldOf(db, site.workspaceId)
  if (meanwhile) {
    await updateOrder(db, order, { state: 'failed', why: 'silent', seen_at: new Date(now).toISOString() })
    return { ok: false, error: `You bought ${meanwhile.name} already. Load the page again to see it.` }
  }
  await run(db, order.id, deps, { present: true })
  return { ok: true, order: (await getOrder(db, order.id)) ?? order }
}

/** Takes an order as far as it goes now. `fresh`: it was made just now, by who calls. `present`: the person is there, so their bank may be asked as for a purchase of theirs. */
export async function run(db: SupabaseClient, id: string, deps: BuyDeps = {}, fresh?: { present: boolean }): Promise<void> {
  const s = sellerOf(deps)
  if (!s || !(await claimRow(db, 'customer_domain_order', id, nowOf(deps)))) return
  try {
    const order = await getOrder(db, id)
    if (order?.state === 'holding') await (fresh ? hold(db, order, s, deps, fresh.present) : stopped(db, order, s, deps))
    else if (order?.state === 'registering') await settle(db, order, s, deps)
  } catch (err) {
    console.error(`[domains] order ${id} stopped for now:`, err instanceof Error ? err.message : err)
  } finally {
    await freeRow(db, 'customer_domain_order', id)
  }
}

/** It stopped while the card was asked. Never on from here: they were told nothing worked, or have changed their mind since. The hold comes off, if there is one. */
async function stopped(db: SupabaseClient, order: Order, s: Seller, deps: BuyDeps): Promise<void> {
  // An answer may still be on its way.
  if (nowOf(deps) - Date.parse(order.askedAt ?? order.createdAt) < CLAIM_MS) return
  const cards = cardsOf(deps, s)
  const id = order.userId ? await cards.find(order.userId, order.id) : null
  await over(db, { ...order, paymentId: id }, s, 'silent', deps)
}

async function hold(db: SupabaseClient, order: Order, s: Seller, deps: BuyDeps, present: boolean): Promise<void> {
  const cards = cardsOf(deps, s)
  if (!order.userId) return void (await updateOrder(db, order, { state: 'failed', why: 'no-card' }))
  const held = await cards.hold({ userId: order.userId, cents: order.cents, key: order.id, what: `${order.name}, one year`, present })
  if (!held.ok) return void (await updateOrder(db, order, { state: 'failed', why: held.why }))
  const next = await updateOrder(db, order, { state: 'registering', payment_id: held.id, card: held.card, asked_at: new Date(nowOf(deps)).toISOString() })
  if (!next) return cards.letGo(held.id)
  const got = next.kind === 'buy' ? await s.register({ name: next.name, owner: next.owner, cents: next.cents, key: next.id }) : await s.renew({ name: next.name, cents: next.cents })
  if (got.did === 'no') return over(db, next, s, got.why, deps)
  if (got.did === 'done') await settle(db, next, s, deps)
}

/** The seller was asked: is it ours now? */
async function settle(db: SupabaseClient, order: Order, s: Seller, deps: BuyDeps): Promise<void> {
  const now = nowOf(deps)
  const at = await s.held(order.name)
  const status = order.kind === 'buy' ? await s.order(order.name, order.askedAt ?? order.createdAt) : null
  const ours = order.kind === 'buy' ? !!at && status !== 'open' && status !== 'failed' : !!at && !!order.before && Date.parse(at.expiresAt) > Date.parse(order.before) + 30 * DAY
  if (at && ours) return finish(db, order, s, at, deps)
  if (status === 'failed' && !at) return over(db, order, s, 'refused', deps)
  const age = now - Date.parse(order.askedAt ?? order.createdAt)
  if (age > DAY) {
    alarm(`no answer for a day about ${order.kind === 'buy' ? 'a purchase' : 'a renewal'}: the hold came off, look at the seller whether it went through`, order.name)
    return over(db, order, s, 'silent', deps)
  }
  // Nothing arrived there: the same purchase once more, while the seller still knows its key.
  if (order.kind === 'buy' && status === 'none' && !at && age > 60_000 && age < 50 * 60_000) {
    const got = await s.register({ name: order.name, owner: order.owner, cents: order.cents, key: order.id })
    if (got.did === 'no') await over(db, order, s, got.why, deps)
  }
}

/** It ended without a purchase: the hold comes off before anyone is told so. */
async function over(db: SupabaseClient, order: Order, s: Seller, why: OrderWhy, deps: BuyDeps): Promise<void> {
  if (order.paymentId) await cardsOf(deps, s).letGo(order.paymentId)
  const done = await updateOrder(db, order, { state: 'failed', why, payment_id: order.paymentId })
  // A renewal before the day is tried again by itself. After it, only they can ask for it back.
  if (done?.kind === 'renew' && done.before && Date.parse(done.before) < nowOf(deps)) return tellFor(db, done, `${done.name} wasn’t renewed, and nothing was charged. Press “Get it back” once more on the Website page.`, `domain-over-${done.id}`, deps)
  if (done?.kind === 'buy') await tellFor(db, done, why === 'taken' ? `Somebody was faster: ${done.name} was registered just before you. You haven’t paid anything.` : `${done.name} couldn’t be registered. The hold is off your card, and you haven’t paid anything.`, `domain-over-${done.id}`, deps)
}

async function finish(db: SupabaseClient, order: Order, s: Seller, at: AtSeller, deps: BuyDeps): Promise<void> {
  const now = nowOf(deps)
  const cards = cardsOf(deps, s)
  let held: Held | null
  if (order.kind === 'buy') {
    held = await insertHeld(db, {
      name: order.name, workspace_id: order.workspaceId, site_id: order.siteId, user_id: order.userId, seller: s.id, registered_at: new Date(now).toISOString(), expires_at: at.expiresAt,
      renew_cents: order.renewCents, renew: order.renew, card: order.card, owner: order.owner, locked_until: at.lockedUntil,
      confirm_by: at.confirmed ? null : new Date(now + CONFIRM_DAYS * DAY).toISOString(), next_check_at: new Date(now + 10 * 60_000).toISOString(),
    })
    // Our account there holds everybody's: this one was another business's all along.
    if (held.workspaceId !== order.workspaceId) return over(db, order, s, 'taken', deps)
  } else {
    // What they paid is what they agreed to. A cheaper year doesn't lower that.
    const have = await getHeld(db, order.name)
    held = await updateHeld(db, order.name, { expires_at: at.expiresAt, renew_why: null, asked_cents: null, card: order.card, renew_cents: Math.max(order.cents, have?.renewCents ?? 0) })
  }
  let paid = order.paymentId ? await cards.take(order.paymentId) : null
  if (!paid && order.userId) {
    // The hold ran out before we got here. It is theirs, and they agreed to this price.
    const key = `${order.id}-late`
    const late = (await cards.find(order.userId, key)) ?? (await cards.hold({ userId: order.userId, cents: order.cents, key, what: `${order.name}, one year`, present: false }).then((h) => (h.ok ? h.id : null)))
    paid = late ? await cards.take(late) : null
  }
  if (!paid) alarm('registered, and the money wasn’t there', order.name)
  await updateOrder(db, order, { state: 'done', why: null, receipt_url: paid?.receipt ?? null })
  if (!held) return
  if (order.kind === 'renew') return tellFor(db, held, `${order.name} is renewed until ${dayOf(at.expiresAt, true)}.`, `domain-renewed-${order.id}`, deps)
  await putOnSite(db, held, s, deps).catch((err: unknown) => console.warn('[domains] not on the website yet:', err instanceof Error ? err.message : err))
  await tellFor(db, held, `${order.name} is yours.${held.confirmBy ? `\nOne thing is left: name.com sent its owner an email. Press the link in it by ${dayOf(held.confirmBy)}, or the address stops.` : ''}`, `domain-yours-${order.id}`, deps)
}

/** The website goes on the address: our two lines at the seller, and the same way as one they brought. False: another one of theirs is in use. */
export async function putOnSite(db: SupabaseClient, held: Held, s: Seller, deps: BuyDeps): Promise<boolean> {
  const site = held.siteId ? await getSiteById(db, held.siteId) : null
  if (!site || !held.userId) return false
  const to = (deps.own?.targets ?? targets)()
  await s.setLines(held.name, [{ type: 'CNAME', host: 'www', value: to.cname }, ...(to.a ? [{ type: 'A' as const, host: '', value: to.a }] : [])])
  const now = await getDomainOf(db, site.id)
  const mine = now?.host === `www.${held.name}`
  if (now && !mine && now.state !== 'waiting') return false
  // We registered it for them: nobody has to show whose it is.
  const out = await (deps.connect ?? connectOwn)(db, site, { address: held.name, userId: held.userId, ours: true }, deps.own)
  if (!out.ok) throw new Error(out.error)
  await updateHeld(db, held.name, { connected_at: new Date(nowOf(deps)).toISOString() })
  return true
}
/** Whether their website is on it, or on its way there. */
export const isUsed = async (db: SupabaseClient, held: Held): Promise<boolean> => (await askedFor(db, `www.${held.name}`)).some((d) => d.siteId === held.siteId)

/** The cron's part: orders that stopped half way. */
export async function ordersPass(db: SupabaseClient, deps: BuyDeps = {}): Promise<number> {
  if (!sellerOf(deps)) return 0
  const open = await openOrders(db)
  for (const id of open) await run(db, id, deps).catch((err: unknown) => console.error('[domains] order not looked at:', err instanceof Error ? err.message : err))
  return open.length
}
