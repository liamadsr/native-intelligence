/**
 * A seller that isn't there: for our own machines and the tests. It keeps what
 * it "registered" in one file, takes no money and reaches nobody. Names that
 * start with taken-, special-, slow- or refused- act that out, and
 * nocard- is turned down by the made-up card (cards.ts).
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import type { AtSeller, Seller, SellerLine } from './seller'
import { DAY, type Found, type Owner } from './types'

export const MADE_UP: Record<string, [first: number, renew: number]> = { com: [1399, 2199], net: [1649, 2399], co: [2999, 4499], org: [1199, 1999], shop: [299, 5999], store: [499, 6999], biz: [1599, 2499], info: [399, 3199], online: [299, 4499], site: [299, 4499] }
const RESTORE: Record<string, number> = { co: 15000, shop: 25000, store: 20000 }
export interface MadeUpName extends AtSeller {
  owner: Owner
  key: string
  lines: SellerLine[]
  code: string
}
export interface MadeUpState {
  names: Record<string, MadeUpName>
  /** Money it would have asked of us, in the order it did. */
  sold: Array<{ name: string; cents: number; what: 'register' | 'renew' }>
  /** Prices that changed while somebody looked. */
  prices: Record<string, [first: number, renew: number]>
  mails: string[]
}
export interface MadeUpStore {
  read(): MadeUpState
  write(s: MadeUpState): void
}
const EMPTY = (): MadeUpState => ({ names: {}, sold: [], prices: {}, mails: [] })
export function inMemory(state = EMPTY()): MadeUpStore & { state: MadeUpState } {
  return { state, read: () => state, write: () => undefined }
}
function inFile(): MadeUpStore {
  const file = path.join(process.env.SITES_LOCAL_DIR?.trim() || path.join(process.cwd(), '.sites'), 'made-up-seller.json')
  return {
    read() {
      try {
        return { ...EMPTY(), ...(JSON.parse(readFileSync(file, 'utf8')) as Partial<MadeUpState>) }
      } catch {
        return EMPTY()
      }
    },
    write(s) {
      mkdirSync(path.dirname(file), { recursive: true })
      writeFileSync(file, JSON.stringify(s, null, 2))
    },
  }
}

export function madeUpSeller(store: MadeUpStore = inFile(), now: () => number = Date.now): Seller {
  const change = <T>(fn: (s: MadeUpState) => T): T => {
    const s = store.read()
    const out = fn(s)
    store.write(s)
    return out
  }
  const priceOf = (s: MadeUpState, name: string) => s.prices[name] ?? MADE_UP[name.slice(name.lastIndexOf('.') + 1)] ?? [0, 0]
  const found = (s: MadeUpState, name: string): Found => {
    const [first, renew] = priceOf(s, name)
    return { name, first, renew, state: s.names[name] || name.startsWith('taken-') || !first ? 'taken' : name.startsWith('special-') ? 'special' : 'free' }
  }
  const mine = (s: MadeUpState, name: string): MadeUpName => {
    if (!s.names[name]) throw new Error('not a name we have')
    return s.names[name]
  }
  return {
    id: 'made-up',
    look: async (names) => names.map((n) => found(store.read(), n)),
    restorePrices: async (endings) => Object.fromEntries(endings.map((e) => [e, RESTORE[e] ?? 12000])),
    renewPrice: async (name) => priceOf(store.read(), name)[1],
    register: async ({ name, owner, cents, key }) =>
      change((s) => {
        if (s.names[name]?.key === key) return { did: 'done' }
        const f = found(s, name)
        if (f.state !== 'free') return { did: 'no', why: 'taken' }
        if (f.first !== cents) return { did: 'no', why: 'price' }
        if (name.startsWith('refused-')) return { did: 'no', why: 'refused' }
        if (name.startsWith('slow-')) return { did: 'unsure' }
        s.names[name] = { owner, key, lines: [], code: `Made-Up-${key.slice(0, 6)}`, expiresAt: new Date(now() + 365 * DAY).toISOString(), locked: true, lockedUntil: new Date(now() + 60 * DAY).toISOString(), confirmed: false }
        s.sold.push({ name, cents, what: 'register' })
        s.mails.push(owner.email)
        return { did: 'done' }
      }),
    order: async (name) => (store.read().names[name] ? 'done' : name.startsWith('slow-') ? 'open' : 'none'),
    renew: async ({ name, cents }) =>
      change((s) => {
        const n = mine(s, name)
        if (priceOf(s, name)[1] !== cents) return { did: 'no', why: 'price' }
        n.expiresAt = new Date(Date.parse(n.expiresAt) + 365 * DAY).toISOString()
        s.sold.push({ name, cents, what: 'renew' })
        return { did: 'done' }
      }),
    held: async (name) => {
      const n = store.read().names[name]
      return n ? { expiresAt: n.expiresAt, locked: n.locked, lockedUntil: n.lockedUntil, confirmed: n.confirmed } : null
    },
    setOwner: async (name, owner) =>
      change((s) => {
        const n = mine(s, name)
        if (n.owner.email !== owner.email) {
          n.confirmed = false
          s.mails.push(owner.email)
        }
        n.owner = owner
      }),
    setLocked: async (name, locked) => change((s) => void (mine(s, name).locked = locked)),
    code: async (name) => mine(store.read(), name).code,
    sendAgain: async (name) => change((s) => (s.mails.push(mine(s, name).owner.email), 'sent' as const)),
    setLines: async (name, lines) => change((s) => void (mine(s, name).lines = [...lines])),
  }
}
