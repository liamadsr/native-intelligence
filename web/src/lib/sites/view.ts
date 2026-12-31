/** The Website page's reads. Service role: the routes checked the person and their workspace first. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { lacksPaidSeat } from '@/lib/billing/free-account.server'
import { getBusinessProfile } from '@/lib/customers/store'
import { bookingStart } from './booking/start'
import { bookPreview } from './booking/preview'
import { hostingReady, siteHostName, siteUrl } from './hosting'
import { lookOf } from './looks'
import { readFrom, readOldView } from './old/view'
import { readBuyView } from './buy/view'
import { readDomainView } from './own/view'
import { renderPage } from './render'
import { businessOf, getSite, isMaking, listPhotos, listVersions } from './store'
import { BOOK_SLUG, type CustomerSite, type SiteContent } from './types'
import type { SiteVersionView, SiteView } from './view-types'

async function lateRequests(db: SupabaseClient, siteId: string): Promise<{ count: number; from: string; to: string } | null> {
  const { data, error } = await db.from('customer_site_request').select('sent_at').eq('site_id', siteId).eq('late', true).not('quote_id', 'is', null).gte('received_at', new Date(Date.now() - 86_400_000).toISOString()).order('sent_at').limit(200)
  if (error) throw new Error(`late requests read failed: ${error.message}`)
  const rows = (data ?? []) as Array<{ sent_at: string }>
  return rows.length ? { count: rows.length, from: rows[0].sent_at, to: rows[rows.length - 1].sent_at } : null
}

export async function readSiteView(db: SupabaseClient, args: { workspaceId: string; userId: string; role: string | null }): Promise<SiteView> {
  const site = await getSite(db, args.workspaceId)
  const [business, profile, photos, needsPlan, late] = await Promise.all([
    businessOf(db, args.workspaceId, []),
    getBusinessProfile(db, args.workspaceId),
    site ? listPhotos(db, site.id) : [],
    lacksPaidSeat(site?.ownerUserId || args.userId),
    site ? lateRequests(db, site.id) : null,
  ])
  // Only the page before there is a website shows it.
  const booking = site?.draft ? null : await bookingStart(db, { workspaceId: args.workspaceId, ownerUserId: site?.ownerUserId || profile?.ownerUserId || args.userId }, profile)
  const canChange = args.role === 'owner' || args.role === 'admin'
  const [old, from, domain, buy] = site ? await Promise.all([readOldView(db, site), readFrom(db, site), readDomainView(db, site), readBuyView(db, site, canChange)]) : [null, null, null, { open: false, order: null, held: null }]
  const changed = new Set(site?.change?.pages ?? [])
  return {
    start: { name: business.name, facts: profile?.customerFacts?.trim() || null, told: site?.told.map((t) => t.text) ?? [], photos: photos.length, booking },
    canChange,
    needsPlan,
    canGoOnline: hostingReady(),
    old,
    from,
    domain,
    buy,
    site: site && {
      id: site.id,
      status: site.status,
      name: site.draft?.name ?? null,
      host: siteHostName(site.address),
      url: domain?.state === 'on' ? `https://${domain.host}` : siteUrl(site.address),
      address: site.address,
      look: site.draft?.look ?? null,
      draftHash: site.draftHash,
      pages: (site.draft ? pagesOf(site.draft) : []).map((p) => ({ ...p, changed: !!site.liveVersionId && changed.has(p.slug) })),
      booking: !!site.draft?.booking,
      change: site.liveVersionId && site.change ? { title: site.change.title, explain: site.change.explain, now: site.change.now, next: site.change.next } : null,
      making: isMaking(site) ? { step: site.making!.step } : null,
      said: site.making && !isMaking(site) ? (site.making.error ?? 'Your website didn’t get finished. Nothing was lost. Try again.') : null,
      stop: site.stop,
      retrying: !!site.retry,
      late,
    },
  }
}

export async function readVersions(db: SupabaseClient, site: CustomerSite): Promise<SiteVersionView[]> {
  return (await listVersions(db, site.id))
    .filter((v) => v.onlineAt)
    .map((v) => {
      const look = lookOf(v.content.look, v.content.accent)
      const top = v.content.pages[0]?.blocks[0]
      return { id: v.id, number: v.number, title: v.title, saidYes: v.saidYes, onlineAt: v.onlineAt, live: v.id === site.liveVersionId && site.status === 'online', colors: { bg: look.bg, main: look.main, panel: look.panel, photo: top?.type === 'top' && !!top.photo } }
    })
}

/** One page as visitors get it, for the app's own frame: the same function, its pictures read through the app. */
export async function previewPage(db: SupabaseClient, site: CustomerSite, content: SiteContent, slug: string, photo: (id: string) => string): Promise<string | null> {
  const place = { page: (s: string) => `#page:${s}`, photo, font: (name: string) => `/api/site-font/${name}`, form: '#', report: '#', preview: true }
  return slug === BOOK_SLUG ? bookPreview(db, site, content, place) : renderPage(content, slug, place)
}
/** The pages to pick from, the Book page last. */
export const pagesOf = (content: SiteContent): Array<{ slug: string; title: string }> => [...content.pages.map((p) => ({ slug: p.slug, title: p.slug ? p.title : 'Home' })), ...(content.booking ? [{ slug: BOOK_SLUG, title: 'Book' }] : [])]
