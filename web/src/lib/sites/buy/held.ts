/**
 * An address we registered, through its years: the email its owner has to
 * confirm, the renewal (they hear of it 30 and 5 days before, it is paid a
 * week before the address runs out, and a higher price waits for their yes),
 * and moving it away. Stopping the plan changes nothing here: the address is
 * theirs.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Did } from '../own/address'
import { getDomainOf } from '../own/store'
import { alarm, nowOf, run, sellerOf, tellFor, putOnSite, type BuyDeps } from './order'
import type { Seller } from './seller'
import { claimRow, getHeld, heldDue, insertOrder, lookedAt, orderByKey, updateHeld, type Held, type HeldPatch } from './store'
import { BACK_DAYS, DAY, dayOf, money, renewalDay, type OrderWhy, type Owner } from './types'

/** Unlocked for a move, it locks again by itself. */
const LEAVING_DAYS = 14
const GONE_DAYS = 45

const once = (held: Held, what: string): boolean => !held.told[what]

export async function lookAfter(db: SupabaseClient, name: string, deps: BuyDeps = {}): Promise<void> {
  const s = sellerOf(deps)
  const now = nowOf(deps)
  if (!s || !(await claimRow(db, 'customer_domain', name, now))) return
  let next = new Date(now + DAY).toISOString()
  let seen: string | null = null
  try {
    seen = (await getHeld(db, name))?.nextCheckAt ?? null
    next = (await step(db, name, s, now, deps)) ?? next
  } catch (err) {
    console.error(`[domains] ${name} not looked after:`, err instanceof Error ? err.message : err)
    next = new Date(now + DAY / 24).toISOString()
  } finally {
    await lookedAt(db, name, seen, next)
  }
}

/** One look. Answers when to look again, when that isn't tomorrow. */
async function step(db: SupabaseClient, name: string, s: Seller, now: number, deps: BuyDeps): Promise<string | undefined> {
  let held = await getHeld(db, name)
  if (!held || held.leftAt) return
  const day = new Date(now).toISOString().slice(0, 10)
  const save = async (patch: HeldPatch) => void (held = (await updateHeld(db, name, patch)) ?? held)
  const say = async (what: string, text: string) => {
    if (!once(held!, what)) return
    await save({ told: { ...held!.told, [what]: day } })
    await tellFor(db, held!, text, `domain-${name}-${what}`, deps)
  }
  const at = await s.held(name)
  if (!at) {
    // It moved to another company, or nobody renewed it.
    if (!held.leavingUntil && Date.parse(held.expiresAt) > now) {
      if (once(held, 'missing')) alarm('an address isn’t in our account any more, and nobody asked to move it', name)
      return save({ told: { ...held.told, missing: day } }).then(() => undefined)
    }
    if (held.leavingUntil) await say('left', `${name} has moved to the other company. It’s renewed there from now on. Your website stays on it.`)
    return save({ left_at: new Date(now).toISOString() }).then(() => undefined)
  }
  await save({ expires_at: at.expiresAt, locked_until: at.lockedUntil, ...(at.confirmed && held.confirmBy ? { confirm_by: null, confirmed_at: new Date(now).toISOString() } : {}) })

  // Its lines are ours to keep: when they went wrong, they are put back.
  const domain = held.siteId ? await getDomainOf(db, held.siteId) : null
  const wrong = domain?.host === `www.${name}` && domain.state === 'broken' && Date.parse(held.expiresAt) > now
  if (held.siteId && (!held.connectedAt || wrong)) await putOnSite(db, held, s, deps).catch((err: unknown) => (wrong ? alarm('its lines are wrong and couldn’t be put back', name, err) : console.warn(`[domains] ${name} not on the website yet:`, err instanceof Error ? err.message : err)))

  if (held.confirmBy) {
    const left = Math.ceil((Date.parse(held.confirmBy) - now) / DAY)
    // Day 1, 7 and 13 of 15, then the day it stopped.
    const what = left <= 0 ? 'confirm-over' : left <= 2 ? 'confirm-13' : left <= 8 ? 'confirm-7' : left <= 14 ? 'confirm-1' : null
    if (what === 'confirm-over') await say(what, `${name} has stopped, because nobody confirmed the email. Press the link in the email name.com sent its owner, and it comes back within a few hours.`)
    else if (what) await say(what, `Press the link in the email name.com sent the owner of ${name} by ${dayOf(held.confirmBy)}, or the address stops. On the Website page you see which email that is, and can have it sent again.`)
  }

  if (held.leavingUntil && Date.parse(held.leavingUntil) < now) {
    await s.setLocked(name, true)
    await save({ leaving_until: null })
  }

  const expires = Date.parse(held.expiresAt)
  const year = held.expiresAt.slice(0, 10)
  const renews = Date.parse(renewalDay(held.expiresAt))
  if (expires < now) {
    if (now > expires + GONE_DAYS * DAY) return save({ left_at: new Date(now).toISOString() }).then(() => undefined)
    // What a year costs now: nobody is shown a price they can't have.
    const back = await s.renewPrice(name).catch(() => held!.askedCents ?? held!.renewCents)
    if (back !== (held.askedCents ?? held.renewCents)) await save({ asked_cents: back === held.renewCents ? null : back })
    await say(`out-${year}`, `${name} ran out on ${dayOf(held.expiresAt)}. Your website is at the free address. You can get it back for ${money(back)} until ${dayOf(new Date(expires + BACK_DAYS * DAY).toISOString())}, on the Website page.`)
    return
  }
  if (!held.renew) {
    if (now > renews) await say(`stops-${year}`, `${name} stops on ${dayOf(held.expiresAt)}, because renewal is off. You can turn it on again until then, on the Website page.`)
    return
  }
  // While it is being moved, the new company renews it.
  if (now < renews - 30 * DAY || held.leavingUntil) return

  if (!held.userId) {
    // Whoever paid for it has no account here any more. The page asks for another card.
    if (held.renewWhy !== 'no-card') await save({ renew_why: 'no-card' })
    await say(`alone-${year}`, `${name} runs out on ${dayOf(held.expiresAt)}, and there’s no card here to renew it with. You can add one on the Website page.`)
    return
  }
  const price = await s.renewPrice(name)
  if (price > held.renewCents) {
    if (held.askedCents !== price) await save({ asked_cents: price })
    await say(`dearer-${year}-${price}`, `${name} costs ${money(price)} for the next year, up from ${money(held.renewCents)}. It won’t renew until you say yes on the Website page. It runs out on ${dayOf(held.expiresAt)}.`)
    if (now > expires - 3 * DAY) await say(`dearer-last-${year}`, `${name} runs out on ${dayOf(held.expiresAt)}. It renews for ${money(price)} once you say yes on the Website page.`)
    return
  }
  if (held.askedCents) await save({ asked_cents: null })
  if (now < renews) {
    const on = `${name} renews on ${dayOf(new Date(renews).toISOString())} for ${money(price)}${held.card ? `, on your ${held.card}` : ''}. You don’t have to do anything.`
    if (now >= renews - 5 * DAY) await say(`renews-5-${year}`, on)
    else await say(`renews-30-${year}`, `${on} If you’d rather let it go, write “don’t renew”.`)
    return
  }
  const why = await renewNow(db, held, price, day, false, deps)
  if (why === 'open') return new Date(now + 10 * 60_000).toISOString()
  if (why) await say(`card-${year}`, `${name} couldn’t be renewed: ${why === 'no-card' ? 'there’s no card on file' : why === 'card' || why === 'bank' ? 'your card didn’t go through' : why === 'silent' ? 'something stopped on the way, and nothing was charged' : 'name.com didn’t take it'}. It works until ${dayOf(held.expiresAt)}.${why === 'refused' || why === 'silent' || why === 'price' ? ' We try again tomorrow.' : ' Change the card on the Website page by then. We try again every day.'}`)
}

/** Pays and renews one more year. Null when that worked; `open` while the seller hasn't answered. */
export async function renewNow(db: SupabaseClient, held: Held, cents: number, day: string, present: boolean, deps: BuyDeps): Promise<OrderWhy | 'open' | null> {
  // One try a day for one year: two runs at once find the same order.
  const key = `renew-${held.name}-${held.expiresAt.slice(0, 10)}-${day}${present ? `-${nowOf(deps)}` : held.retryAt ? `-${Date.parse(held.retryAt)}` : ''}`
  const made = await insertOrder(db, { key, kind: 'renew', workspace_id: held.workspaceId, site_id: held.siteId, user_id: held.userId, name: held.name, cents, renew_cents: cents, owner: held.owner, renew: true, before: held.expiresAt, asked_at: new Date(nowOf(deps)).toISOString() })
  const order = made === 'open' ? await orderByKey(db, key) : made
  if (!order) return 'open'
  if (made !== 'open') await run(db, order.id, deps, { present })
  const now = await orderByKey(db, key)
  if (now?.state === 'done') return null
  if (now?.state !== 'failed') return 'open'
  await updateHeld(db, held.name, { renew_why: now.why ?? 'refused' })
  return now.why ?? 'refused'
}

export async function heldPass(db: SupabaseClient, deps: BuyDeps = {}): Promise<number> {
  if (!sellerOf(deps)) return 0
  const due = await heldDue(db, new Date(nowOf(deps)).toISOString())
  for (const name of due) await lookAfter(db, name, deps).catch((err: unknown) => console.error('[domains] address not looked after:', err instanceof Error ? err.message : err))
  return due.length
}

// ── What a person does ───────────────────────────────────────────────────────

export type HeldAction =
  | { do: 'renewal'; on: boolean }
  /** Their yes to exactly this price. */
  | { do: 'renew-price'; cents: number }
  | { do: 'get-back'; cents: number }
  | { do: 'send-again' | 'confirmed' | 'leave' | 'stay' | 'use' | 'card' }
  | { do: 'owner'; owner: Owner }

const no = (error: string): Did => ({ ok: false, error })
const YES: Did = { ok: true, domain: null }

export async function actOnHeld(db: SupabaseClient, held: Held, userId: string, a: HeldAction, deps: BuyDeps = {}): Promise<Did> {
  const s = sellerOf(deps)
  if (!s) return no('That isn’t possible here right now.')
  const now = nowOf(deps)
  const soon = new Date(now).toISOString()
  switch (a.do) {
    case 'renewal':
      await updateHeld(db, held.name, { renew: a.on, ...(a.on ? { user_id: userId, retry_at: soon, next_check_at: soon } : { renew_why: null }) })
      return YES
    case 'renew-price': {
      if (held.askedCents !== a.cents) return no('The price changed. Look at it again.')
      await updateHeld(db, held.name, { renew_cents: a.cents, asked_cents: null, renew: true, user_id: userId, retry_at: soon, next_check_at: soon })
      return YES
    }
    case 'get-back': {
      if (Date.parse(held.expiresAt) > now) return no('It hasn’t run out.')
      const price = await s.renewPrice(held.name)
      if (price !== a.cents) {
        await updateHeld(db, held.name, { asked_cents: price })
        return no(`It costs ${money(price)} now. Nothing was charged.`)
      }
      const mine = (await updateHeld(db, held.name, { user_id: userId, renew: true })) ?? held
      const why = await renewNow(db, mine, price, soon.slice(0, 10), true, deps)
      return why === null || why === 'open' ? YES : no(why === 'card' || why === 'bank' ? 'Your card didn’t go through. Nothing was charged.' : why === 'no-card' ? 'There’s no card on file. Add one first.' : 'name.com couldn’t renew it. Nothing was charged.')
    }
    case 'send-again':
      switch (await s.sendAgain(held.name)) {
        case 'sent': return YES
        case 'recent': return no('It was sent a few minutes ago. Look in your spam folder too.')
        default: return no('name.com has no email to send for it right now. If you pressed the link already, press “I pressed it”.')
      }
    case 'confirmed': {
      const at = await s.held(held.name)
      if (!at?.confirmed) return no('name.com hasn’t seen it yet. That can take a few minutes.')
      await updateHeld(db, held.name, { confirm_by: null, confirmed_at: soon })
      return YES
    }
    case 'owner': {
      await s.setOwner(held.name, a.owner)
      const at = await s.held(held.name)
      const told = Object.fromEntries(Object.entries(held.told).filter(([k]) => !k.startsWith('confirm-')))
      await updateHeld(db, held.name, { owner: a.owner, locked_until: at?.lockedUntil ?? held.lockedUntil, ...(at && !at.confirmed ? { confirm_by: held.confirmBy ?? new Date(now + 15 * DAY).toISOString(), confirmed_at: null, told } : {}) })
      return YES
    }
    case 'leave': {
      const at = await s.held(held.name)
      if (at?.lockedUntil && Date.parse(at.lockedUntil) > now) return no(`You can move it from ${dayOf(at.lockedUntil)}.`)
      await s.setLocked(held.name, false)
      await updateHeld(db, held.name, { leaving_until: new Date(now + LEAVING_DAYS * DAY).toISOString() })
      return YES
    }
    case 'stay':
      await s.setLocked(held.name, true)
      await updateHeld(db, held.name, { leaving_until: null })
      return YES
    case 'use':
      return (await putOnSite(db, held, s, deps)) ? YES : no('Your website uses another address. Stop using that one first.')
    case 'card':
      // They changed it at Stripe: try again now, not tomorrow.
      await updateHeld(db, held.name, { user_id: userId, renew_why: null, retry_at: soon, next_check_at: soon })
      return YES
  }
}
/** Shown on the page for a minute, and kept nowhere of ours. */
export async function moveCode(held: Held, deps: BuyDeps = {}): Promise<string | null> {
  const s = sellerOf(deps)
  return s && held.leavingUntil && Date.parse(held.leavingUntil) > nowOf(deps) ? s.code(held.name) : null
}
