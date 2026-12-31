import { readFileSync, readdirSync } from 'node:fs'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Cards } from '../buy/cards'
import { actOnHeld, heldPass, lookAfter, moveCode } from '../buy/held'
import { DomainBody, whatIsMissing } from '../buy/input'
import { inMemory, madeUpSeller, type MadeUpStore } from '../buy/made-up'
import { choose, closeTo, readAsked } from '../buy/names'
import { nameComSeller } from '../buy/name-com'
import { ordersPass, press, PER_BUSINESS, type BuyDeps, type Press } from '../buy/order'
import type { Seller } from '../buy/seller'
import { getHeld, heldOf } from '../buy/store'
import { AGREEMENT, DAY, renewalDay, type Owner } from '../buy/types'
import { findNames, guessOwner, quoteFor, readBuyView, readStreet } from '../buy/view'
import { getDomainOf } from '../own/store'
import { contentHash, getSite } from '../store'
import type { CustomerSite } from '../types'
import { ANA, content, sitesDb, WS } from './fixtures'

vi.mock('@/lib/inngest/client', () => ({ inngest: { send: vi.fn(async () => undefined) } }))
vi.mock('@sentry/nextjs', () => ({ captureMessage: vi.fn() }))

const SITE = 'aaaaaaaa-0000-4000-8000-000000000001'
const NAME = 'fernhillflowershop.com'
const T0 = Date.parse('2026-12-30T10:00:00.000Z')
const owner: Owner = { first: 'Alex', last: 'Rivera', company: 'Fernhill Flowers', street: '118 Elm Street', city: 'Harbor City', state: 'NY', zip: '10999', country: 'US', email: 'alex@mail.example', phone: '+15555550118' }

let db: ReturnType<typeof sitesDb>['db']
let tables: ReturnType<typeof sitesDb>['tables']
let clock: number
let shop: MadeUpStore & { state: ReturnType<MadeUpStore['read']> }
let base: Seller
let over: Partial<Seller>
/** Every hold there ever was, and what became of it. */
let holds: Map<string, { cents: number; state: 'held' | 'taken' | 'gone' }>
let cardSays: 'yes' | 'card' | 'bank' | 'no-card' | 'away' | 'lost'
let deps: BuyDeps
const tell = vi.fn(async (..._: unknown[]) => undefined)
const said = () => tell.mock.calls.map((c) => (c[1] as { text: string }).text)
const taken = () => [...holds.values()].filter((h) => h.state === 'taken').map((h) => h.cents)
const heldNow = () => [...holds.values()].filter((h) => h.state === 'held').length
let n = 0
const ask = (o: Partial<Press> = {}): Press => ({ key: `press-${++n}-aaaa`, name: NAME, first: 1399, renewCents: 2199, owner, renew: true, agreed: AGREEMENT.version, ...o })
const site = async () => (await getSite(db, WS)) as CustomerSite
const buy = async (o: Partial<Press> = {}) => press(db, await site(), ANA, ask(o), deps)
const later = async (ms: number) => { clock += ms; await ordersPass(db, deps); await heldPass(db, deps) }
const own = async () => (await getHeld(db, NAME))!

beforeEach(() => {
  vi.stubEnv('SITES_DOMAIN', 'sites.test')
  vi.stubEnv('SITES_BARE_ADDRESS', '203.0.113.10')
  clock = T0
  tell.mockClear()
  const c = content()
  ;({ db, tables } = sitesDb({ customer_site: [{ id: SITE, workspace_id: WS, owner_user_id: ANA, address: 'fernhill', status: 'online', told: [], draft: c, draft_hash: contentHash(c), making: null, live_version_id: null, publishing_at: null, created_at: '', updated_at: '' }] }))
  shop = inMemory({ names: {}, sold: [], prices: {}, mails: [] })
  base = madeUpSeller(shop, () => clock)
  over = {}
  holds = new Map()
  cardSays = 'yes'
  const cards: Cards = {
    card: async () => (cardSays === 'no-card' ? null : 'Visa ending 4242'),
    hold: async ({ cents, key }) => {
      if (cardSays === 'away') throw new Error('no answer')
      if (cardSays !== 'yes' && cardSays !== 'lost') return { ok: false, why: cardSays }
      // Stripe refuses a key it knows when anything about the request changed, and a later run never asks quite the same.
      if (holds.has(key)) throw new Error('that key was used')
      holds.set(key, { cents, state: 'held' })
      if (cardSays === 'lost') throw new Error('no answer')
      return { ok: true, id: key, card: 'Visa ending 4242' }
    },
    take: async (id) => { const h = holds.get(id)!; if (h.state === 'gone') return null; h.state = 'taken'; return { receipt: 'https://receipts.example/1' } },
    letGo: async (id) => { const h = holds.get(id); if (h?.state === 'held') h.state = 'gone' },
    find: async (_, key) => (holds.has(key) && holds.get(key)!.state !== 'gone' ? key : null),
  }
  deps = { now: () => clock, tell, seller: () => ({ ...base, ...over }), cards: () => cards, unpaid: async () => false, own: { now: () => clock, tell, ready: () => true, send: async () => undefined, certificates: () => null, ask: async () => [], rdap: async () => null } }
})

describe('the button', () => {
  it('buys once, pays once, in their name, and puts the website on it', async () => {
    const out = await buy()
    expect(out).toMatchObject({ ok: true, order: { state: 'done', cents: 1399 } })
    expect(taken()).toEqual([1399])
    expect(shop.state.sold).toEqual([{ name: NAME, cents: 1399, what: 'register' }])
    expect(shop.state.names[NAME]).toMatchObject({ owner, locked: true, lines: [{ type: 'CNAME', host: 'www', value: 'sites.sites.test' }, { type: 'A', host: '', value: '203.0.113.10' }] })
    expect(await own()).toMatchObject({ renewCents: 2199, renew: true, card: 'Visa ending 4242' })
    expect(await getDomainOf(db, SITE)).toMatchObject({ host: `www.${NAME}`, proofCode: null })
    expect(said().at(-1)).toContain('name.com sent its owner an email. Press the link in it by January 14')
    for (const part of ['At least 18', 'Registration Agreement', 'Whois Privacy Service Agreement']) expect(AGREEMENT.version).toContain(part)
    expect(DomainBody.safeParse({ do: 'buy', ...ask(), key: crypto.randomUUID() }).success).toBe(true)
    expect(tables.customer_domain_order[0]).toMatchObject({ agreement: AGREEMENT.version, agreed_at: new Date(T0).toISOString(), user_id: ANA })
  })
  it('pressed twice, or at once, buys once', async () => {
    const p = ask()
    const s = await site()
    const both = await Promise.all([press(db, s, ANA, p, deps), press(db, s, ANA, p, deps)])
    expect(both.every((b) => b.ok)).toBe(true)
    expect(await press(db, s, ANA, p, deps)).toMatchObject({ ok: true })
    expect(await press(db, s, ANA, ask(), deps)).toMatchObject({ ok: false })
    expect(shop.state.sold).toHaveLength(1)
    expect(taken()).toEqual([1399])
    expect(tables.customer_domain_order).toHaveLength(1)
  })
  it('buys one address at a time, from however many windows', async () => {
    const s = await site()
    const both = await Promise.all([press(db, s, ANA, ask(), deps), press(db, s, ANA, { ...ask(), name: 'fernhill.net', first: 1649, renewCents: 2399 }, deps)])
    expect(both.filter((b) => b.ok)).toHaveLength(1)
    expect(await press(db, s, ANA, { ...ask(), name: 'fernhill.net', first: 1649, renewCents: 2399 }, deps)).toMatchObject({ ok: false, error: expect.stringContaining('already') })
    expect(shop.state.sold).toHaveLength(1)
  })
  it('a window that was a moment late buys nothing', async () => {
    const look = base.look
    over.look = async (names) => { const out = await look(names); delete over.look; await buy(); return out }
    expect(await buy()).toMatchObject({ ok: false, error: expect.stringContaining('already') })
    expect([taken(), heldNow(), shop.state.sold.length]).toEqual([[1399], 0, 1])
  })
  it('buys nothing at a price that isn’t the one on it, for a taken name, or a special one', async () => {
    shop.state.prices[NAME] = [2199, 2199]
    expect(await buy()).toMatchObject({ ok: false, why: 'price', found: { first: 2199 } })
    shop.state.prices[NAME] = [1399, 2999]
    expect(await buy()).toMatchObject({ ok: false, why: 'price', found: { renew: 2999 } })
    expect(await buy({ name: 'taken-x.com' })).toMatchObject({ ok: false, why: 'taken' })
    expect(await buy({ name: 'special-x.com' })).toMatchObject({ ok: false, why: 'special' })
    expect([holds.size, shop.state.sold.length, tables.customer_domain_order?.length ?? 0]).toEqual([0, 0, 0])
  })
  it('needs the agreement, a plan, a website online, an ending we sell, and a seller', async () => {
    for (const o of [{ agreed: '' }, { agreed: 'name.com registration agreement, 2026-12-30' }, { agreed: 'an older one' }, { name: 'fernhill.dev' }, { name: 'a.b.com' }]) expect(await buy(o), JSON.stringify(o)).toMatchObject({ ok: false })
    expect(await press(db, await site(), ANA, ask(), { ...deps, unpaid: async () => true })).toMatchObject({ ok: false })
    expect(await press(db, await site(), ANA, ask(), { ...deps, seller: () => null })).toMatchObject({ ok: false })
    tables.customer_site[0].status = 'offline'
    expect(await buy()).toMatchObject({ ok: false })
    expect(holds.size).toBe(0)
  })
  it('stops a runaway', async () => {
    for (let i = 0; i < PER_BUSINESS; i++) {
      expect(await buy({ name: `fernhill${i}.com` })).toMatchObject({ ok: true })
      tables.customer_domain.forEach((d) => (d.left_at = new Date(T0).toISOString()))
    }
    expect(await buy()).toMatchObject({ ok: false, error: expect.stringContaining('tomorrow') })
  })
  it('a card that says no buys nothing, and another try works', async () => {
    for (const why of ['card', 'bank', 'no-card'] as const) {
      cardSays = why
      expect(await buy()).toMatchObject({ ok: true, order: { state: 'failed', why } })
    }
    expect(shop.state.sold).toEqual([])
    expect((await readBuyView(db, await site(), true, deps)).order).toMatchObject({ state: 'failed', name: NAME })
    cardSays = 'yes'
    expect(await buy()).toMatchObject({ order: { state: 'done' } })
  })
})

describe('when something stops half way', () => {
  it('a refusal takes the hold off, and they are told', async () => {
    over.register = async () => ({ did: 'no', why: 'refused' })
    expect(await buy()).toMatchObject({ order: { state: 'failed', why: 'refused' } })
    expect([heldNow(), taken()]).toEqual([0, []])
    expect(said()[0]).toContain('haven’t paid anything')
  })
  it('no answer isn’t a no: it was registered, and is found', async () => {
    over.register = async (a) => { await base.register(a); return { did: 'unsure' } }
    expect(await buy()).toMatchObject({ order: { state: 'registering' } })
    expect(taken()).toEqual([])
    await later(5 * 60_000)
    expect(tables.customer_domain_order[0]).toMatchObject({ state: 'done' })
    expect([taken(), shop.state.sold.length]).toEqual([[1399], 1])
  })
  it('it never arrived there: the same purchase is asked again', async () => {
    const register = vi.fn(async () => ({ did: 'unsure' as const }))
    over.register = register
    await buy()
    over.register = undefined
    delete over.register
    await later(5 * 60_000)
    await later(5 * 60_000)
    expect(tables.customer_domain_order[0]).toMatchObject({ state: 'done' })
    expect([taken(), shop.state.sold.length]).toEqual([[1399], 1])
  })
  it('nothing for a day: the hold comes off, and somebody here looks', async () => {
    const { captureMessage } = await import('@sentry/nextjs')
    await buy({ name: 'slow-fernhill.com' })
    await later(23 * 3_600_000)
    expect(heldNow()).toBe(1)
    await later(2 * 3_600_000)
    expect(tables.customer_domain_order[0]).toMatchObject({ state: 'failed', why: 'silent' })
    expect(heldNow()).toBe(0)
    expect(captureMessage).toHaveBeenCalled()
  })
  it('a crash after the name was registered ends the same way', async () => {
    const take = deps.cards!().take
    const cards = deps.cards!()
    cards.take = async () => { throw new Error('crash') }
    deps.cards = () => cards
    expect(await buy()).toMatchObject({ order: { state: 'registering' } })
    cards.take = take
    await later(5 * 60_000)
    expect(tables.customer_domain_order[0]).toMatchObject({ state: 'done' })
    expect(tables.customer_domain).toHaveLength(1)
    expect(taken()).toEqual([1399])
  })
  it('a press nobody could answer is not bought behind their back', async () => {
    for (const how of ['away', 'lost'] as const) {
      cardSays = how
      expect(await buy()).toMatchObject({ order: { state: 'holding' } })
      cardSays = 'yes'
      await later(5 * 60_000)
      expect(tables.customer_domain_order.at(-1)).toMatchObject({ state: 'holding' })
      await later(6 * 60_000)
      expect(tables.customer_domain_order.at(-1)).toMatchObject({ state: 'failed', why: 'silent' })
      expect([heldNow(), shop.state.sold.length]).toEqual([0, 0])
    }
    expect(await buy()).toMatchObject({ order: { state: 'done' } })
  })
  it('a name another business has from us is never taken for this purchase', async () => {
    await buy({ name: 'slow-fernhill.com' })
    shop.state.names['slow-fernhill.com'] = { owner, key: 'theirs', lines: [], code: 'x', expiresAt: new Date(T0 + 365 * DAY).toISOString(), locked: true, lockedUntil: null, confirmed: true }
    tables.customer_domain.push({ name: 'slow-fernhill.com', workspace_id: 'another', site_id: null, user_id: null, owner: {}, registered_at: new Date(T0).toISOString(), expires_at: new Date(T0 + 365 * DAY).toISOString(), renew_cents: 2199, renew: true, told: {}, left_at: null, next_check_at: null })
    await later(5 * 60_000)
    expect(tables.customer_domain_order[0]).toMatchObject({ state: 'failed', why: 'taken' })
    expect([taken(), heldNow()]).toEqual([[], 0])
  })
})

it('never puts the owner’s street, phone or email in a message: those reach the model', async () => {
  await buy()
  for (let i = 0; i < 17; i++) await later(DAY)
  expect(said().length).toBeGreaterThan(3)
  for (const v of [owner.email, owner.phone, owner.street]) expect(said().join()).not.toContain(v)
})

describe('through its years', () => {
  const RENEWS = () => Date.parse(renewalDay(new Date(T0 + 365 * DAY).toISOString()))
  const to = async (at: number) => { while (clock < at) await later(Math.min(DAY, at - clock)) }
  const confirm = () => void (shop.state.names[NAME].confirmed = true)
  it('reminds them of the email on days 1, 7 and 13, says when it stopped, and is quiet once it’s done', async () => {
    await buy()
    tell.mockClear()
    await to(T0 + 16 * DAY)
    expect(said()).toHaveLength(4)
    expect(said()[3]).toContain('has stopped, because nobody confirmed the email')
    confirm()
    await to(T0 + 18 * DAY)
    expect((await own()).confirmBy).toBeNull()
    expect(said()).toHaveLength(4)
  })
  it('renews a week before it runs out, after two messages, at the price they agreed to', async () => {
    await buy(); confirm(); tell.mockClear()
    await to(RENEWS() - DAY)
    expect(said()).toHaveLength(2)
    expect(said()[0]).toBe(`${NAME} renews on December 23 for $21.99, on your Visa ending 4242. You don’t have to do anything. If you’d rather let it go, write “don’t renew”.`)
    expect(taken()).toEqual([1399])
    await to(RENEWS() + 2 * DAY)
    expect(taken()).toEqual([1399, 2199])
    expect(shop.state.sold.at(-1)).toEqual({ name: NAME, cents: 2199, what: 'renew' })
    expect(Date.parse((await own()).expiresAt)).toBe(T0 + 730 * DAY)
    await to(RENEWS() + 20 * DAY)
    expect(taken()).toHaveLength(2)
  })
  it('a higher price waits for a yes to that price', async () => {
    await buy(); confirm(); tell.mockClear()
    shop.state.prices[NAME] = [1399, 2499]
    await to(RENEWS() + DAY)
    expect(taken()).toEqual([1399])
    expect(said()[0]).toContain('It won’t renew until you say yes')
    expect(await actOnHeld(db, await own(), ANA, { do: 'renew-price', cents: 2399 }, deps)).toMatchObject({ ok: false })
    expect(await actOnHeld(db, await own(), ANA, { do: 'renew-price', cents: 2499 }, deps)).toMatchObject({ ok: true })
    await later(60_000)
    expect(taken()).toEqual([1399, 2499])
  })
  it('a card that fails is tried every day, said once, and the old price is never a problem of theirs', async () => {
    await buy(); confirm()
    await to(RENEWS() - DAY)
    tell.mockClear(); cardSays = 'card'
    await to(RENEWS() + 3 * DAY)
    expect(said()).toEqual([expect.stringContaining('your card didn’t go through')])
    expect((await readBuyView(db, await site(), true, deps)).held).toMatchObject({ renewWhy: 'card' })
    cardSays = 'yes'
    await later(DAY)
    expect(taken()).toEqual([1399, 2199])
    expect((await own()).renewWhy).toBeNull()
  })
  it('a card that works again is tried at once, also on the last day', async () => {
    await buy(); confirm()
    cardSays = 'card'
    await to(RENEWS() + DAY)
    cardSays = 'yes'
    expect(await actOnHeld(db, await own(), ANA, { do: 'card' }, deps)).toMatchObject({ ok: true })
    await later(60_000)
    expect(taken()).toEqual([1399, 2199])
  })
  it('a renewal whose card never answered isn’t paid after they turned it off', async () => {
    await buy(); confirm()
    await to(RENEWS() - DAY)
    cardSays = 'lost'
    await to(RENEWS() + 60_000)
    cardSays = 'yes'
    await actOnHeld(db, await own(), ANA, { do: 'renewal', on: false }, deps)
    await later(DAY)
    expect([taken(), heldNow()]).toEqual([[1399], 0])
  })
  it('getting it back that stops on the way is said, and can be asked again', async () => {
    await buy(); confirm()
    await actOnHeld(db, await own(), ANA, { do: 'renewal', on: false }, deps)
    await to(T0 + 366 * DAY)
    cardSays = 'lost'; tell.mockClear()
    await actOnHeld(db, await own(), ANA, { do: 'get-back', cents: 2199 }, deps)
    cardSays = 'yes'
    await later(11 * 60_000)
    expect(said()).toEqual([expect.stringContaining('wasn’t renewed, and nothing was charged')])
    expect(heldNow()).toBe(0)
    expect(await actOnHeld(db, await own(), ANA, { do: 'get-back', cents: 2199 }, deps)).toMatchObject({ ok: true })
    expect(taken()).toEqual([1399, 2199])
  })
  it('a yes given while it is being looked after isn’t put off', async () => {
    await buy(); confirm()
    const look = base.held
    over.held = async (n) => { await actOnHeld(db, await own(), ANA, { do: 'card' }, { ...deps, now: () => clock + 1 }); return look(n) }
    clock += DAY
    await lookAfter(db, NAME, deps)
    expect((await own()).nextCheckAt).toBe(new Date(clock + 1).toISOString())
  })
  it('without an account here, its owner hears by email, and somebody here when that fails', async () => {
    const { captureMessage } = await import('@sentry/nextjs')
    await buy(); confirm()
    const mail = vi.fn(async (_: { to: string; html: string }) => ({ error: null as unknown }))
    deps.mail = mail as never
    Object.assign(tables.customer_domain[0], { workspace_id: null, site_id: null, user_id: null })
    tell.mockClear()
    await to(RENEWS() + DAY)
    expect(mail.mock.calls.map((c) => c[0].to)).toEqual(Array(mail.mock.calls.length).fill(owner.email))
    expect(mail.mock.calls.at(-1)![0].html).toContain('there’s no card here to renew it with. You can add one by answering this email')
    expect(mail.mock.calls.map((c) => c[0].html).join()).not.toMatch(/Website page|You don’t have to do anything/)
    expect(tell).not.toHaveBeenCalled()
    vi.mocked(captureMessage).mockClear()
    mail.mockResolvedValue({ error: 'no' })
    await to(T0 + 366 * DAY)
    expect(captureMessage).toHaveBeenCalled()
  })
  it('no answer to a renewal never renews twice', async () => {
    await buy(); confirm()
    await to(RENEWS() - DAY)
    over.renew = async (a) => { await base.renew(a); return { did: 'unsure' } }
    await to(RENEWS() + 4 * DAY)
    expect(shop.state.sold.filter((s) => s.what === 'renew')).toHaveLength(1)
    expect(taken()).toEqual([1399, 2199])
  })
  it('turned off, it runs out, and can be had back for a while', async () => {
    await buy(); confirm()
    await actOnHeld(db, await own(), ANA, { do: 'renewal', on: false }, deps)
    tell.mockClear()
    await to(T0 + 367 * DAY)
    expect(taken()).toEqual([1399])
    expect(said()).toEqual([expect.stringContaining('because renewal is off'), expect.stringContaining('You can get it back for $21.99')])
    shop.state.prices[NAME] = [1399, 2499]
    expect(await actOnHeld(db, await own(), ANA, { do: 'get-back', cents: 2199 }, deps)).toMatchObject({ ok: false })
    expect(await own()).toMatchObject({ renewCents: 2199, askedCents: 2499 })
    expect(await actOnHeld(db, await own(), ANA, { do: 'get-back', cents: 2499 }, deps)).toMatchObject({ ok: true })
    expect(taken()).toEqual([1399, 2499])
    expect(await own()).toMatchObject({ renewCents: 2499, askedCents: null })
  })
  it('stopping the plan takes nothing away', async () => {
    await buy(); confirm()
    deps.unpaid = async () => true
    await to(RENEWS() + DAY)
    expect(shop.state.sold.at(-1)).toMatchObject({ what: 'renew' })
  })
})

describe('moving it away', () => {
  it('waits 60 days, then unlocks, shows the code, locks again, and stops renewing once it’s gone', async () => {
    await buy()
    expect(await actOnHeld(db, await own(), ANA, { do: 'leave' }, deps)).toMatchObject({ ok: false, error: 'You can move it from February 28.' })
    expect(await moveCode(await own(), deps)).toBeNull()
    clock = T0 + 61 * DAY
    shop.state.names[NAME].confirmed = true
    expect(await actOnHeld(db, await own(), ANA, { do: 'leave' }, deps)).toMatchObject({ ok: true })
    expect(shop.state.names[NAME].locked).toBe(false)
    expect(await moveCode(await own(), deps)).toMatch(/^Made-Up-/)
    await later(DAY)
    await later(14 * DAY)
    expect(shop.state.names[NAME].locked).toBe(true)
    await actOnHeld(db, await own(), ANA, { do: 'leave' }, deps)
    delete shop.state.names[NAME]
    tell.mockClear()
    await later(2 * DAY)
    expect(said()[0]).toContain('has moved to the other company')
    expect(await heldOf(db, WS)).toBeNull()
    clock += 400 * DAY
    await later(DAY)
    expect(taken()).toEqual([1399])
  })
  it('a name that is gone without a move is looked at by us, and kept', async () => {
    await buy()
    delete shop.state.names[NAME]
    await later(DAY)
    expect(await heldOf(db, WS)).not.toBeNull()
  })
  it('a new email has to be confirmed again', async () => {
    await buy()
    shop.state.names[NAME].confirmed = true
    expect(await actOnHeld(db, await own(), ANA, { do: 'confirmed' }, deps)).toMatchObject({ ok: true })
    await actOnHeld(db, await own(), ANA, { do: 'owner', owner: { ...owner, email: 'ana@mail.example' } }, deps)
    expect(await own()).toMatchObject({ owner: { email: 'ana@mail.example' }, confirmedAt: null })
    expect((await own()).confirmBy).not.toBeNull()
  })
})

describe('names and prices', () => {
  it('reads what they type', () => {
    expect(readAsked('Fernhill Flowers')).toEqual({ base: 'fernhillflowers', name: null })
    expect(readAsked('https://www.fernhillflowers.com/x')).toEqual({ base: 'fernhillflowers', name: 'fernhillflowers.com' })
    expect(readAsked('Café Müller & Sons')).toEqual({ base: 'cafemullerandsons', name: null })
    expect(readAsked('!')).toBeNull()
    expect(closeTo('fernhillshop')).not.toContain('fernhillshopshop.com')
  })
  it('never picks a name that is cheap now and dear later', () => {
    const out = choose(null, [{ name: 'a.shop', first: 299, renew: 5999, state: 'free' }, { name: 'a.net', first: 1649, renew: 2399, state: 'free' }, { name: 'a.com', first: 0, renew: 0, state: 'taken' }], '')
    expect(out.names[0]).toMatchObject({ name: 'a.net', pick: true })
    expect(out.names[1]).toMatchObject({ note: 'Cheap now, and 20 times the price next year' })
  })
  it('says a taken name is, with others close to it', async () => {
    const out = await findNames(db, WS, 'taken-fern.com', deps)
    expect(out).toMatchObject({ ok: true, value: { asked: { state: 'taken' } } })
    expect(await findNames(db, WS, null, deps)).toMatchObject({ ok: true, value: { names: [{ name: 'fernhillflowers.com', pick: true }, {}, {}, {}, {}] } })
    expect(await findNames(db, WS, null, { ...deps, seller: () => null })).toMatchObject({ ok: false })
  })
  it('guesses the owner from what the business wrote, and shows the price once more', async () => {
    expect(readStreet('Two shops: 118 Elm Street, Harbor City, NY 10999. Call us.')).toEqual({ street: '118 Elm Street', city: 'Harbor City', state: 'NY', zip: '10999' })
    tables.business_profile.push({ workspace_id: WS, owner_user_id: ANA, business_name: 'Fernhill Flowers', customer_facts: '118 Elm Street, Harbor City, NY 10999, (212) 555-0118' })
    expect(await guessOwner(db, WS, { email: 'alex@mail.example', name: 'Alex Rivera' })).toMatchObject({ first: 'Alex', last: 'Rivera', company: 'Fernhill Flowers', zip: '10999' })
    expect(await quoteFor(db, await site(), { id: ANA, email: 'alex@mail.example', name: null }, NAME, deps)).toMatchObject({ value: { found: { first: 1399 }, card: 'Visa ending 4242' } })
  })
  it('asks for a whole address', () => {
    const body = (o: Partial<Owner>) => DomainBody.safeParse({ do: 'owner', owner: { ...owner, ...o } })
    expect(body({}).success).toBe(true)
    expect(whatIsMissing(body({ zip: '' }).error!)).toBe('Check the state and ZIP code. The registry needs it.')
    expect(whatIsMissing(body({ phone: 'x' }).error!)).toContain('phone number')
    expect(body({ street: '<b>x</b> street' }).success).toBe(false)
    expect(body({ country: 'DE', state: '', zip: '' }).success).toBe(false)
    expect(body({ country: 'DE', state: 'Berlin', zip: '10115' }).success).toBe(true)
  })
  it('shows an address and its owner only to who may change the website', async () => {
    await buy()
    const v = await readBuyView(db, await site(), false, deps)
    expect([v.held, v.order]).toEqual([null, null])
  })
})

describe('name.com', () => {
  const asked: Array<{ method: string; url: string; body: unknown; headers: Record<string, string> }> = []
  const answers = new Map<string, () => Response>()
  const api = (user = 'us-test') => nameComSeller({ user, token: 'secret', fetch: (async (url: string, init: RequestInit) => {
    asked.push({ method: init.method!, url, body: init.body ? JSON.parse(String(init.body)) : null, headers: init.headers as Record<string, string> })
    return (answers.get(`${init.method} ${url.split('/core/v1/')[1]}`) ?? (() => Response.json({}, { status: 404 })))()
  }) as typeof fetch })
  beforeEach(() => { asked.length = 0; answers.clear() })
  it('sends the owner, the agreed price and the key, with privacy on and its own renewal off', async () => {
    answers.set('POST domains', () => Response.json({ order: 1 }))
    expect(await api().register({ name: NAME, owner, cents: 1399, key: 'k1' })).toEqual({ did: 'done' })
    expect(asked[0]).toMatchObject({ url: 'https://api.dev.name.com/core/v1/domains', headers: { 'X-Idempotency-Key': 'k1' }, body: { purchasePrice: 13.99, years: 1, domain: { domainName: NAME, privacyEnabled: true, autorenewEnabled: false, locked: true, contacts: { registrant: { firstName: 'Alex', phone: '+15555550118' } } } } })
    await api('us').held(NAME)
    expect(asked[1].url).toContain('https://api.name.com/')
  })
  it('reads a no as a no, and everything else as unsure', async () => {
    for (const [status, message, out] of [[400, 'Domain is not available', { did: 'no', why: 'taken' }], [400, 'purchasePrice mismatch', { did: 'no', why: 'price' }], [402, 'x', { did: 'no', why: 'refused' }], [409, 'x', { did: 'unsure' }], [429, 'x', { did: 'unsure' }], [502, 'x', { did: 'unsure' }]] as const) {
      answers.set('POST domains', () => Response.json({ message }, { status }))
      expect(await api().register({ name: NAME, owner, cents: 1399, key: 'k' }), String(status)).toEqual(out)
    }
    answers.set('POST domains', () => { throw new Error('gone') })
    expect(await api().register({ name: NAME, owner, cents: 1399, key: 'k' })).toEqual({ did: 'unsure' })
  })
  it('offers only names with both prices, and marks special ones', async () => {
    answers.set('POST domains:checkAvailability', () => Response.json({ results: [{ domainName: 'a.com', purchasable: true, purchasePrice: 13.99, renewalPrice: 21.99, purchaseType: 'registration' }, { domainName: 'b.com', purchasable: true, purchasePrice: 900, renewalPrice: 900, premium: true }, { domainName: 'c.com', purchasable: true, purchasePrice: 5 }] }))
    expect(await api().look(['a.com', 'b.com', 'c.com', 'd.com'])).toEqual([{ name: 'a.com', first: 1399, renew: 2199, state: 'free' }, expect.objectContaining({ state: 'special' }), expect.objectContaining({ state: 'taken' }), expect.objectContaining({ state: 'taken' })])
  })
  it('reads the restore fee of each ending, and makes up none', async () => {
    answers.set('GET tldpricing?duration=1&perPage=25&tlds=com&tlds=shop&tlds=site&tlds=org', () => Response.json({ pricing: [{ tld: 'com', domainRestorationPrice: 120, domainRestorationRetailPrice: 130 }, { tld: 'shop', domainRestorationPrice: null }, { tld: 'site', domainRestorationPrice: 0 }] }))
    expect(await api().restorePrices(['com', 'shop', 'site', 'org'])).toEqual({ com: 12000, shop: null, site: null, org: null })
  })
  it('changes only the lines in the way', async () => {
    answers.set(`GET domains/${NAME}/records`, () => Response.json({ records: [{ id: 1, type: 'A', host: '', answer: '192.0.2.4' }, { id: 2, type: 'MX', host: '', answer: 'mail.example.' }, { id: 3, type: 'CNAME', host: 'www', answer: 'sites.sites.test.' }] }))
    for (const p of [`DELETE domains/${NAME}/records/1`, `POST domains/${NAME}/records`]) answers.set(p, () => Response.json({}))
    await api().setLines(NAME, [{ type: 'CNAME', host: 'www', value: 'sites.sites.test' }, { type: 'A', host: '', value: '203.0.113.10' }])
    expect(asked.map((a) => a.method)).toEqual(['GET', 'DELETE', 'POST'])
  })
  it('reads the order of this purchase, not one of the same name from before', async () => {
    answers.set(`GET orders?domainName=${NAME}`, () => Response.json({ orders: [{ id: 1, status: 'failed', createDate: '2026-01-01T00:00:00Z' }] }))
    expect(await api().order(NAME, new Date(T0).toISOString())).toBe('none')
    expect(await api().order(NAME, '2026-01-01T00:01:00Z')).toBe('failed')
  })
  it('says why an email isn’t sent again', async () => {
    const at = (reg: object) => answers.set(`GET domains/${NAME}`, () => Response.json({ contacts: { registrant: reg } }))
    at({}); expect(await api().sendAgain(NAME)).toBe('no')
    at({ verificationId: 7 })
    for (const [status, out] of [[429, 'recent'], [200, 'sent']] as const) { answers.set('POST contacts/verify/7:resend', () => Response.json({}, { status })); expect(await api().sendAgain(NAME)).toBe(out) }
  })
  it('never says what was sent when it fails', async () => {
    await expect(api().setOwner(NAME, owner)).rejects.toThrow(/^name\.com answered 404 to POST domains\/…:setContacts$/)
  })
})

it('only the page’s route can buy', () => {
  const src = path.join(process.cwd(), 'src')
  const all = readdirSync(src, { recursive: true, encoding: 'utf8' }).filter((f) => /\.tsx?$/.test(f) && !f.includes('__tests__'))
  const calls = all.filter((f) => /\bpress\b[^\n]*from '(?:@\/lib\/sites\/buy|\.)\/order'/.test(readFileSync(path.join(src, f), 'utf8')))
  expect(calls).toEqual(['app/api/account/my-website/domain/route.ts'])
  // What the agent can use reaches the search, the page's link and turning renewal off, and no more.
  const tools = readFileSync(path.join(src, 'lib/ai/tools/my-website.ts'), 'utf8')
  expect(tools).not.toMatch(/sites\/buy\/(?:order|cards|seller|name-com|made-up)'/)
  expect(tools).not.toMatch(/renew-price|get-back|'renewal', on: (?!false)/)
  expect(tools.match(/actOnHeld\(/g)).toHaveLength(1)
})
