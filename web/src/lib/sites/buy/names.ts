/** Which names to look for: the one they asked for, and others close to it. Pure, and no model: the seller says which are free. */
import { domainOf } from '../old/proof'
import { ownName } from '../own/names'
import { isSold, type Found, type FoundNames } from './types'

const label = (s: string) => s.normalize('NFKD').replace(/\p{M}+/gu, '').toLowerCase().replace(/&/g, 'and').replace(/['’]/g, '').replace(/[^a-z0-9-]+/g, '').replace(/^-+|-+$/g, '').slice(0, 50)

/** "Fernhill Flowers" and "www.fernhillflowers.com/shop" → fernhillflowers, with the ending they wrote, if any. */
export function readAsked(text: string): { base: string; name: string | null } | null {
  const t = text.trim().toLowerCase()
  if (/^[^\s@]+\.[^\s@]+$/.test(t)) {
    const own = ownName(t)
    if ('error' in own) return null
    const name = domainOf(own.host) ?? own.domain
    return { base: name.slice(0, name.indexOf('.')), name }
  }
  const base = label(t)
  return base.length >= 2 ? { base, name: null } : null
}
const SAME = ['com', 'net', 'co', 'shop'] as const

/** In the order to look at them: the same name with another ending, then a word more. */
export function closeTo(base: string): string[] {
  const more = [/shop$/.test(base) ? null : `${base}shop.com`, `visit${base}.com`, `my${base}.com`, `${base}online.com`]
  return [...new Set([`${base}.com`, more[0], ...SAME.slice(1).map((e) => `${base}.${e}`), ...more.slice(1)])].filter((n): n is string => !!n && isSold(n))
}

/** At most five to choose from, the .com that costs a normal price first. */
export function choose(asked: string | null, found: readonly Found[], at: string): Omit<FoundNames, 'text'> {
  const free = found.filter((f) => f.state === 'free')
  // A .com is what people try first. Never one that is cheap now and dear later.
  const steep = (f: Found) => f.renew >= f.first * 5
  const pick = free.find((f) => f.name === asked && !steep(f)) ?? free.find((f) => f.name.endsWith('.com')) ?? free.find((f) => !steep(f))
  const base = asked?.slice(0, asked.indexOf('.'))
  const taken = found.some((f) => f.name === asked && f.state !== 'free')
  const list = [...(pick ? [pick] : []), ...free.filter((f) => f !== pick)].slice(0, 5)
  return {
    asked: asked ? (found.find((f) => f.name === asked) ?? null) : null,
    names: list.map((f) => ({ ...f, ...(f === pick ? { pick: true as const } : {}), ...(steep(f) ? { steep: true as const, note: `Cheap now, and ${Math.floor(f.renew / f.first)} times the price next year` } : taken ? { note: f.name.startsWith(`${base}.`) ? 'The same name, with another ending' : 'One word more' } : {}) })),
    at,
  }
}
