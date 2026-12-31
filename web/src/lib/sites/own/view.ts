/** What the Website page shows of an address of their own. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { boughtHere } from '../buy/store'
import { getVersion } from '../store'
import type { CustomerSite } from '../types'
import { linksOf, nameOf, targets } from './address'
import { linesFor, placeUrl } from './dns'
import { getDomainOf } from './store'
import type { DomainView } from './types'

const place = (name: string | null) => (name ? { name, url: placeUrl(name) } : null)

export async function readDomainView(db: SupabaseClient, site: CustomerSite): Promise<DomainView | null> {
  const d = await getDomainOf(db, site.id)
  if (!d) return null
  const name = nameOf(d)
  const live = site.liveVersionId ? await getVersion(db, site.id, site.liveVersionId) : null
  const links = await linksOf(db, d, live?.content ?? site.draft)
  return {
    host: d.host,
    domain: name.domain,
    state: d.state,
    why: d.why,
    registrar: place(d.registrar),
    linesAt: place(d.linesAt) ?? place(d.registrar),
    expiresAt: d.expiresAt,
    bought: await boughtHere(db, d.host),
    lines: linesFor(name, targets(), d.seen, d.provedAt ? null : d.proofCode),
    certificate: d.why === 'certificate',
    mailChanged: !!d.mail && !!d.seen && d.mail.join() !== d.seen.mx.join(),
    checkedAt: d.checkedAt,
    move: links.length ? { links, changed: d.changed ?? [] } : null,
  }
}
