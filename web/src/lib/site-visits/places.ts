/**
 * The town an address is in, and whether it is a computer in a data center,
 * from two lists on our own disk (`VISITOR_PLACES_DIR`: `city.mmdb` and
 * `networks.mmdb`, DB-IP's Lite lists, CC BY 4.0, fetched each month by
 * deploy/app/places.sh). No address is sent to anybody, and none is kept.
 *
 * Without the town list nobody's country is known, and a visitor whose
 * country isn't known is counted like one in Europe: in the totals only.
 * Server only.
 */
import { statSync } from 'node:fs'
import { join } from 'node:path'
import { Mmdb } from './mmdb'

export interface Place {
  town: string | null
  region: string | null
  country: string | null
}
const NOWHERE: Place = { town: null, region: null, country: null }
/** Where a visit is never kept: the EU, the UK, Norway, Iceland, Liechtenstein and Switzerland. */
const TOTALS_ONLY = new Set('AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE GB NO IS LI CH'.split(' '))
// Parts of those countries that the lists give a code of their own.
for (const c of ['GF', 'GP', 'MQ', 'RE', 'YT', 'MF', 'AX', 'GI', 'GG', 'JE', 'IM', 'SJ']) TOTALS_ONLY.add(c)
export const totalsOnly = (country: string | null): boolean => !country || TOTALS_ONLY.has(country)

/** Cloudflare, Akamai and Fastly are not here: an iPhone with Private Relay on comes from them. */
const HOSTING = /\b(?:amazon|aws|google cloud|google llc|microsoft|azure|digitalocean|hetzner|ovh|linode|vultr|choopa|constant company|oracle|alibaba|tencent|scaleway|online s\.a\.s|contabo|leaseweb|rackspace|m247|datacamp|hostinger|godaddy|ionos|upcloud|fly\.io|equinix|data ?cent(?:er|re)|hosting|colocation)\b/i

const AGAIN_MS = 10 * 60_000
const open = new Map<string, { list: Mmdb | null; changed: number; looked: number }>()
/** The list, opened again when a new month's file is in its place. */
function listAt(path: string, now: number): Mmdb | null {
  const have = open.get(path)
  if (have && now - have.looked < AGAIN_MS) return have.list
  let changed = 0
  try {
    changed = statSync(path).mtimeMs
  } catch {
    // Not there.
  }
  if (have && have.changed === changed) {
    have.looked = now
    return have.list
  }
  let list: Mmdb | null = null
  if (changed) {
    try {
      list = Mmdb.open(path)
    } catch (err) {
      console.error(`[site-visits] ${path} can’t be read:`, err instanceof Error ? err.message : err)
    }
  } else console.warn(`[site-visits] no list at ${path}: see deploy/app/places.sh`)
  have?.list?.close()
  open.set(path, { list, changed, looked: now })
  return list
}
const dir = () => process.env.VISITOR_PLACES_DIR?.trim() || '/srv/places'

const words = (v: unknown): string | null => (typeof v === 'string' && v.trim() ? v.replace(/\s*\(.*\)\s*$/, '').trim().slice(0, 80) || null : null)
const named = (v: unknown): string | null => words((v as { names?: { en?: unknown } } | undefined)?.names?.en)

export function placeOf(ip: string, now = Date.now()): Place {
  try {
    const got = listAt(join(dir(), 'city.mmdb'), now)?.get(ip)
    if (!got) return NOWHERE
    const code = (got.country as { iso_code?: unknown } | undefined)?.iso_code
    return { town: named(got.city), region: named((got.subdivisions as unknown[] | undefined)?.[0]), country: typeof code === 'string' && /^[A-Z]{2}$/.test(code) ? code : null }
  } catch (err) {
    console.error('[site-visits] a town was not found:', err instanceof Error ? err.message : err)
    return NOWHERE
  }
}
/** A server somewhere, not somebody at home. */
export function isHosting(ip: string, now = Date.now()): boolean {
  try {
    const org = listAt(join(dir(), 'networks.mmdb'), now)?.get(ip)?.autonomous_system_organization
    return typeof org === 'string' && HOSTING.test(org)
  } catch {
    return false
  }
}
/** For tests: nothing stays open. */
export function forgetPlaces(): void {
  for (const { list } of open.values()) list?.close()
  open.clear()
}
