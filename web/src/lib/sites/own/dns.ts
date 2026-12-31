/**
 * What the public records say of a customer's domain: its lines (DNS), who
 * keeps them, who it was bought from and until when it is paid (RDAP). Reads
 * only. Asked of public resolvers, so what we see is what visitors see.
 */
import { Resolver } from 'node:dns/promises'
import type { DnsLine } from './types'
import type { OwnName } from './names'

export interface Targets {
  /** Where www points: a name of ours, so a change of ours needs none of theirs. */
  cname: string
  /** Where the bare name points: the small server that sends people on to www. Null: not set up. */
  a: string | null
}
export interface SeenLines {
  cname: string[]
  a: string[]
  /** Addresses of the newer kind on www itself that aren't ours. */
  aaaa?: string[]
  bareA: string[]
  bareAaaa: string[]
  /** What our own name answers now: some places can't have a CNAME and copy its numbers. */
  ours: string[]
  mx: string[]
  ns: string[]
  txt: string[]
}
type Ask = 'cname' | 'a' | 'aaaa' | 'mx' | 'ns' | 'txt'
export interface DnsDeps {
  ask?: (type: Ask, name: string) => Promise<string[]>
  rdap?: (domain: string) => Promise<unknown>
}

/** No such line. Anything else is "we don't know", which never counts against a domain. */
const NONE = new Set(['ENODATA', 'ENOTFOUND', 'NXDOMAIN'])
const clean = (s: string) => s.toLowerCase().replace(/\.$/, '')

async function askPublic(type: Ask, name: string): Promise<string[]> {
  const resolver = new Resolver({ timeout: 3000, tries: 2 })
  resolver.setServers(['1.1.1.1', '8.8.8.8'])
  try {
    switch (type) {
      case 'cname': return (await resolver.resolveCname(name)).map(clean)
      case 'a': return await resolver.resolve4(name)
      case 'aaaa': return await resolver.resolve6(name)
      case 'ns': return (await resolver.resolveNs(name)).map(clean)
      case 'mx': return (await resolver.resolveMx(name)).map((m) => `${m.priority} ${clean(m.exchange)}`)
      case 'txt': return (await resolver.resolveTxt(name)).map((parts) => parts.join(''))
    }
  } catch (err) {
    if (NONE.has((err as NodeJS.ErrnoException).code ?? '')) return []
    throw err
  }
}

export const PROOF_NAME = '_native'

export async function readLines(name: OwnName, targets: Targets, deps: DnsDeps = {}): Promise<SeenLines> {
  const ask = deps.ask ?? askPublic
  const [cname, a, aaaa, bareA, bareAaaa, ours, oursAaaa, mx, ns, txt] = await Promise.all([
    ask('cname', name.host), ask('a', name.host), ask('aaaa', name.host), name.bare ? ask('a', name.bare) : [], name.bare ? ask('aaaa', name.bare) : [],
    ask('a', targets.cname).catch(() => null), ask('aaaa', targets.cname).catch(() => null), ask('mx', name.domain), ask('ns', name.domain), ask('txt', `${PROOF_NAME}.${name.domain}`),
  ])
  // Our own name not answering is our trouble: without it, copied numbers can't be told from others.
  if (!cname.length && a.length && !ours) throw new Error('our own name didn’t answer')
  const sorted = (list: string[]) => [...new Set(list)].sort().slice(0, 20)
  return { cname: sorted(cname), a: sorted(a), aaaa: cname.length || !oursAaaa ? [] : sorted(aaaa.filter((x) => !oursAaaa.includes(x))), bareA: sorted(bareA), bareAaaa: sorted(bareAaaa), ours: sorted(ours ?? []), mx: sorted(mx), ns: sorted(ns), txt: sorted(txt) }
}

/** Whether www leads to us: by name, or by the same numbers where a place copies them (never when we have none). */
export const pointsHere = (seen: SeenLines, targets: Targets): boolean => seen.cname.includes(targets.cname) || (!seen.cname.length && seen.a.length > 0 && seen.a.every((x) => seen.ours.includes(x)))

/** The lines to have, in the words such places use, and which are right already. Pure. */
export function linesFor(name: OwnName, targets: Targets, seen: SeenLines | null, proof: string | null): DnsLine[] {
  const label = (host: string) => (host === name.domain ? '@' : host.slice(0, -name.domain.length - 1))
  const out: DnsLine[] = [{ type: 'CNAME', name: label(name.host), value: targets.cname, ok: !!seen && pointsHere(seen, targets) }]
  // An address of the newer kind, left from before, sends half the phones to the old place.
  for (const value of seen?.aaaa ?? []) out.push({ type: 'AAAA', name: label(name.host), value, ok: false, remove: true })
  if (name.bare && targets.a) {
    out.push({ type: 'A', name: label(name.bare), value: targets.a, ok: !!seen && seen.bareA.length > 0 && seen.bareA.every((x) => x === targets.a) })
    for (const value of seen?.bareAaaa ?? []) out.push({ type: 'AAAA', name: label(name.bare), value, ok: false, remove: true })
  }
  if (proof) out.push({ type: 'TXT', name: PROOF_NAME, value: proof, ok: !!seen?.txt.includes(proof) })
  return out
}

/** Places people buy domains from, as their public records and name servers call them, and where to sign in. */
const PLACES: Array<[name: string, url: string, record: RegExp, servers: RegExp]> = [
  ['GoDaddy', 'https://dcc.godaddy.com/control/portfolio', /godaddy/i, /domaincontrol\.com$/],
  ['Namecheap', 'https://ap.www.namecheap.com/domains/list', /namecheap/i, /registrar-servers\.com$/],
  ['Squarespace', 'https://account.squarespace.com/domains', /squarespace/i, /(?:squarespacedns|googledomains)\.com$/],
  ['Cloudflare', 'https://dash.cloudflare.com', /cloudflare/i, /ns\.cloudflare\.com$/],
  ['name.com', 'https://www.name.com/account/domain', /^name\.com/i, /\bname\.com$/],
  ['Network Solutions', 'https://www.networksolutions.com/my-account', /network solutions/i, /worldnic\.com$/],
  ['IONOS', 'https://my.ionos.com/domains', /ionos|1&1/i, /ui-dns\.(?:com|org|de|biz)$/],
  ['Wix', 'https://manage.wix.com/account/domains', /^wix/i, /wixdns\.net$/],
  ['Shopify', 'https://admin.shopify.com', /shopify/i, /shopify\.com$/],
  ['WordPress.com', 'https://wordpress.com/domains/manage', /automattic/i, /wordpress\.com$/],
  ['Bluehost', 'https://my.bluehost.com', /bluehost|fastdomain/i, /bluehost\.com$/],
  ['HostGator', 'https://portal.hostgator.com', /hostgator/i, /hostgator\.com$/],
  ['Hostinger', 'https://hpanel.hostinger.com/domains', /hostinger/i, /(?:dns-parking|hostinger)\.com$/],
  ['Porkbun', 'https://porkbun.com/account/domainsSpeedy', /porkbun/i, /porkbun\.com$/],
  ['Dynadot', 'https://www.dynadot.com/account/domain/name/list.html', /dynadot/i, /dynadot\.com$/],
  ['Hover', 'https://hover.com/control_panel', /hover/i, /hover\.com$/],
  ['Gandi', 'https://admin.gandi.net/domain', /gandi/i, /gandi\.net$/],
  ['Vercel', 'https://vercel.com/dashboard/domains', /vercel/i, /vercel-dns\.com$/],
]
export const placeUrl = (name: string | null): string | null => PLACES.find(([n]) => n === name)?.[1] ?? null
/** Who keeps the lines, by the name servers; null when we don't know them. */
export const keeperOf = (ns: readonly string[]): string | null => PLACES.find(([, , , servers]) => ns.some((n) => servers.test(n)))?.[0] ?? null

const RDAP_BYTES = 200_000
async function askRdap(domain: string): Promise<unknown> {
  const { fetchPublicPage } = await import('@/lib/link-preview/safe-fetch')
  const got = await fetchPublicPage(`https://rdap.org/domain/${encodeURIComponent(domain)}`, { maxBytes: RDAP_BYTES, timeoutMs: 8000, accept: 'application/rdap+json, application/json' })
  return got.status === 200 && !got.truncated ? JSON.parse(new TextDecoder().decode(got.body)) : null
}

/** The seller and the last paid day, from the public registration record. Null where there is none to read. */
export async function readRecord(domain: string, deps: DnsDeps = {}): Promise<{ registrar: string | null; expiresAt: string | null } | null> {
  try {
    const got = (await (deps.rdap ?? askRdap)(domain)) as { entities?: Array<{ roles?: string[]; vcardArray?: [string, unknown[][]] }>; events?: Array<{ eventAction?: string; eventDate?: string }> } | null
    if (!got || typeof got !== 'object') return null
    const seller = Array.isArray(got.entities) ? got.entities.find((e) => e?.roles?.includes('registrar')) : undefined
    const card = Array.isArray(seller?.vcardArray?.[1]) ? seller.vcardArray[1] : []
    const raw = card.find((f) => Array.isArray(f) && f[0] === 'fn')?.[3]
    const name = typeof raw === 'string' ? raw.replace(/\p{Cc}+/gu, ' ').trim().slice(0, 80) : null
    const until = Array.isArray(got.events) ? Date.parse(got.events.find((e) => e?.eventAction === 'expiration')?.eventDate ?? '') : NaN
    return { registrar: name ? (PLACES.find(([, , record]) => record.test(name))?.[0] ?? name) : null, expiresAt: Number.isNaN(until) ? null : new Date(until).toISOString() }
  } catch {
    return null
  }
}
