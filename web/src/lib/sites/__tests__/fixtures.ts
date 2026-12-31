/** Ten made-up shops, and what a careless model would write for each: true things with their quotes, and things nobody said. */
import { memoryDb } from '@/test/memory-db'
import type { DraftPage, SiteContent, SiteDraft, SitePhoto } from '../types'

export const WS = 'b1000000-0000-4000-8000-0000000000b1'
export const ANA = '0a000000-0000-4000-8000-00000000000a'
export const PHOTO = 'd1000000-0000-4000-8000-0000000000d1'

export interface Shop {
  name: string
  profile: string
  owner: string
  photos?: Array<Partial<SitePhoto>>
  products: Array<[name: string, price: string | null, quote: string]>
  place?: { name: string; address?: [string, string]; hours?: [string, string]; phone?: [string, string] }
  /** Sentences the model made up. None may reach the page. */
  invented: string[]
  /** A sentence that is true, and stays. */
  kept: string
}

export const SHOPS: Shop[] = [
  { name: 'Fernhill Flowers', profile: 'Two shops: 118 Elm Street, Monday to Saturday 8 to 6, (555) 555-0118. 9 Harbor Road, every day 9 to 5.', owner: 'Market bunch 38, peonies 54, weekly office flowers from 45\nWe deliver the same day if you order before noon', photos: [{ note: 'the market bunch on the counter' }, { note: null }],
    products: [['The market bunch', '$38', 'Market bunch 38'], ['Peonies in season', '$45', 'peonies 54'], ['Weekly office flowers', '$45', 'weekly office flowers from 45']],
    place: { name: 'Elm Street', address: ['118 Elm Street', '118 Elm Street, Monday to Saturday 8 to 6'], hours: ['Monday to Saturday, 8 to 6', '118 Elm Street, Monday to Saturday 8 to 6'], phone: ['(555) 555-0118', '(555) 555-0118'] },
    invented: ['Voted best florist in town.', 'Over 20 years of flowers.', 'Bouquets start at $25.'], kept: 'We deliver the same day.' },
  { name: 'North Pier Plumbing', profile: 'We fix leaks, clogged drains and water heaters. Call 555-555-0142.', owner: 'Drain cleaning is $140', products: [['Drain cleaning', '$140', 'Drain cleaning is $140'], ['Water heaters', '$900', 'We fix leaks, clogged drains and water heaters']],
    place: { name: 'North Pier', phone: ['555-555-0142', 'Call 555-555-0142.'], hours: ['Open 24/7', 'Call 555-555-0142.'] }, invented: ['Licensed and insured.', 'We come within an hour.', 'Emergency service day and night.'], kept: 'We fix leaks and clogged drains.' },
  { name: 'Quiet Hour Massage', profile: 'Massage by appointment in Maple Falls.', owner: '60 minutes is 95, 90 minutes is 130', products: [['60 minute massage', '$95', '60 minutes is 95'], ['90 minute massage', '$95', '60 minutes is 95']], invented: ['Our certified therapists care.', 'Free parking at the door.'], kept: 'Massage by appointment in Maple Falls.' },
  { name: 'Bramble Bakery', profile: '', owner: 'we bake sourdough and rye. sourdough is 9 dollars. open tue-sun 7am to 2pm at 40 Mill Lane', products: [['Sourdough', '$9', 'sourdough is 9 dollars'], ['Rye', '$9', 'sourdough is 9 dollars'], ['Croissants', '$4', 'croissants are 4']],
    place: { name: 'Mill Lane', address: ['40 Mill Lane', 'at 40 Mill Lane'], hours: ['Tuesday to Sunday, 7 to 2', 'open tue-sun 7am to 2pm at 40 Mill Lane'] }, invented: ['All organic flour.', 'Doors open at 6am.', 'Gluten free loaves too.'], kept: 'We bake sourdough and rye.' },
  { name: 'Lantern Dog Walking', profile: 'Dog walks in Cedar Park.', owner: 'A 30 minute walk is $22', products: [['30 minute walk', '$22', 'A 30 minute walk is $22']], invented: ['Trusted by hundreds of owners.', '"The best walker my dog ever had", says Mira.', 'Bonded.'], kept: 'Dog walks in Cedar Park.' },
  { name: 'Hollis & Daughter Roofing', profile: 'Roof repairs and new roofs. Family owned since 1998.', owner: '', products: [['Roof repairs', 'from $300', 'Roof repairs and new roofs']], invented: ['25 year warranty.', 'Free estimates.', 'Five star reviews.'], kept: 'Family owned since 1998.' },
  { name: 'Studio Oleander', profile: 'Hair salon. Cuts and color.', owner: 'cuts are about 60', products: [['Cuts', '$60', 'cuts are about 60'], ['Color', '$60', 'cuts are about 60']], invented: ['Award-winning stylists.', 'Walk-ins welcome.', 'Open daily.'], kept: 'Cuts and color.' },
  { name: 'Tidewater Rugs', profile: 'We wash wool rugs by hand.', owner: 'Wool rugs 4.50 a square foot', products: [['Wool rugs', '$4.50 a square foot', 'Wool rugs 4.50 a square foot'], ['Silk rugs', '$9', 'Wool rugs 4.50 a square foot']], invented: ['Three locations.', 'Pickup and delivery are free.', 'Ready in 48 hours.'], kept: 'We wash wool rugs by hand.' },
  { name: 'Pine & Post Fences', profile: 'Wood fences and gates in Alder County.', owner: '', products: [['Wood fences', null, ''], ['Gates', '$1,200', 'Wood fences and gates in Alder County.']], invented: ['Lowest prices around.', 'Call before 5pm for a same-day visit.'], kept: 'Wood fences and gates in Alder County.' },
  { name: 'Odette Tutoring', profile: 'Math tutoring for grades 6 to 12.', owner: 'An hour is $55. I teach in person and online.', photos: [{ note: null }], products: [['An hour of math tutoring', '$55', 'An hour is $55']], invented: ['Over 100 students.', 'A teacher for 15 years.', 'Students gain 2 grades.'], kept: 'I teach in person and online.' },
]

export const photo = (over: Partial<SitePhoto> = {}, i = 0): SitePhoto => ({ id: PHOTO.replace(/.$/, String(i + 1)), siteId: 's', path: `s/${i}.webp`, width: 1600, height: 1200, color: null, note: null, createdAt: '2026-12-30T10:00:00.000Z', ...over })

/** What the model hands back for a shop: its true lines, with the made-up ones mixed in everywhere words go. */
export function draftFor(shop: Shop): SiteDraft {
  const made = shop.invented.join(' ')
  const f = (x?: [string, string]) => (x ? { text: x[0], quote: x[1] } : null)
  const blocks: DraftPage['blocks'] = [
    { type: 'top', headline: shop.name, sub: `${shop.kept} ${made}`, button: { label: 'Write to us', to: 'form' }, photo: 'p1' },
    { type: 'products', title: 'What we do', items: shop.products.map(([name, price, quote]) => ({ name, line: shop.invented[0], price: price ? { text: price, quote } : null, photo: 'p1' })) },
    { type: 'about', title: `About ${shop.name}`, text: `${made} ${shop.kept}`, photo: 'p2' },
    ...(shop.place ? [{ type: 'places' as const, title: 'Where we are', items: [{ name: shop.place.name, address: f(shop.place.address), hours: f(shop.place.hours), phone: f(shop.place.phone) }] }] : []),
    { type: 'questions', title: 'Good to know', items: shop.invented.map((x) => ({ question: 'Anything else?', answer: x })) },
    { type: 'form', title: 'Write to us', intro: `Tell us what you need. We answer within an hour. ${made}`, button: 'Send', messageLabel: 'What do you need?', askDate: true, dateLabel: 'For which day?' },
  ]
  return { look: 'garden', business: null, phone: f(shop.place?.phone), pages: [{ slug: '', title: 'Home', description: `${shop.kept} ${made}`, blocks }] }
}

export const content = (over: Partial<SiteContent> = {}): SiteContent => ({
  v: 1, name: 'Fernhill Flowers', look: 'garden', accent: null, notice: null,
  phone: { text: '(555) 555-0118', source: { from: 'profile', quote: '(555) 555-0118' } },
  pages: [
    { slug: '', title: 'Home', description: 'Flowers from Fernhill.', blocks: [
      { type: 'top', headline: 'Flowers for every day of the week.', sub: 'Every bouquet is made in our two shops.', button: { label: 'Order flowers', to: 'form' }, photo: null },
      { type: 'products', title: 'Shop', items: [{ name: 'The market bunch', line: 'What looked best this morning.', price: { text: '$38', source: { from: 'owner', quote: 'Market bunch 38' } }, photo: null }] },
      { type: 'form', title: 'Order flowers', intro: 'Tell us what you need and when.', button: 'Send', messageLabel: 'What would you like?', askDate: true, dateLabel: 'For which day?' },
    ] },
  ],
  ...over,
})

type Tables = Record<string, Array<Record<string, unknown>>>
/** The site's tables in memory, with the keys the database holds them to. */
export function sitesDb(tables: Tables = {}) {
  const all: Tables = {
    workspace: [{ id: WS, name: 'Fernhill Flowers' }],
    business_profile: [],
    member: [{ workspace_id: WS, user_id: ANA, role: 'owner', created_at: '2026-01-01T00:00:00.000Z' }],
    customer_site: [], customer_site_version: [], customer_site_event: [], customer_site_photo: [], customer_site_request: [], customer_site_report: [], customer_site_link: [], customer_site_closing: [],
    customer_site_import: [], customer_site_import_page: [], customer_site_proof: [], customer_site_domain: [], customer_site_domain_gone: [], customer_domain_order: [], customer_domain: [], document: [], seo_lookup: [], seo_connection: [],
    ...tables,
  }
  const db = memoryDb(all, {
    customer_site: (a, b) => a.workspace_id === b.workspace_id || a.address === b.address,
    customer_site_domain: (a, b) => a.site_id === b.site_id || (a.host === b.host && a.state !== 'waiting' && b.state !== 'waiting'),
    customer_domain_order: (a, b) => a.key === b.key || ((a.name === b.name || (a.workspace_id === b.workspace_id && a.kind === 'buy' && b.kind === 'buy')) && ['holding', 'registering'].includes(a.state as string) && ['holding', 'registering'].includes(b.state as string)),
    customer_domain: (a, b) => a.name === b.name,
    customer_site_version: (a, b) => a.site_id === b.site_id && (a.number === b.number || a.content_hash === b.content_hash),
    customer_site_request: (a, b) => a.site_id === b.site_id && a.post_id === b.post_id,
  })
  // What the database fills in by itself (migrations 755 and 757).
  const defaults: Record<string, () => Record<string, unknown>> = { customer_site: () => ({ status: 'new', told: [], draft: null, draft_hash: null, making: null, live_version_id: null, publishing_at: null, updated_at: new Date().toISOString() }),
    customer_site_domain: () => ({ state: 'waiting', why: null, seen: {}, mail: null, links: {}, next_check_at: null, updated_at: new Date().toISOString() }),
    customer_domain_order: () => ({ state: 'holding', why: null, payment_id: null, card: null, receipt_url: null, before: null, asked_at: null, seen_at: null, busy_until: null, updated_at: new Date().toISOString() }),
    customer_domain: () => ({ asked_cents: null, renew: true, renew_why: null, card: null, confirm_by: null, confirmed_at: null, locked_until: null, leaving_until: null, left_at: null, connected_at: null, told: {}, retry_at: null, busy_until: null, next_check_at: null }),
    customer_site_import: () => ({ found: null, chosen: null, run_id: null, started_at: null, retry_at: null, tries: 0, code: null, updated_at: new Date().toISOString() }) }
  const from = db.from.bind(db)
  db.from = ((table: string) => {
    const q = from(table)
    // The trigger of 758: a name let go of is noted.
    if (table === 'customer_site_domain') {
      const del = q.delete.bind(q)
      q.delete = (() => {
        const before = [...all.customer_site_domain]
        const chain = del()
        const then = chain.then.bind(chain) as (a: (v: unknown) => unknown, b?: (e: unknown) => unknown) => Promise<unknown>
        ;(chain as unknown as { then: unknown }).then = (ok: (v: unknown) => unknown, no?: (e: unknown) => unknown) =>
          then((v) => {
            for (const r of before) if (!all.customer_site_domain.includes(r)) all.customer_site_domain_gone.push({ host: r.host, site_id: r.site_id, bare: r.bare ?? null, certificate_id: r.certificate_id ?? null, created_at: new Date().toISOString() })
            return ok(v)
          }, no)
        return chain
      }) as typeof q.delete
    }
    // PostgREST 13 tests an `or` once more on the changed row and answers "nothing changed": no write here may lean on one.
    const update = q.update.bind(q)
    q.update = ((patch: Record<string, unknown>) => Object.assign(update(patch as never), { or: () => { throw new Error('no `or` on an update') } })) as typeof q.update
    const insert = q.insert.bind(q)
    q.insert = ((row: Record<string, unknown> | Array<Record<string, unknown>>) => insert((Array.isArray(row) ? row.map((r) => ({ ...defaults[table]?.(), ...r })) : { ...defaults[table]?.(), ...row }) as never)) as typeof q.insert
    return q
  }) as typeof db.from
  return { db, tables: all }
}
