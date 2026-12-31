/**
 * The few links a customer's website may carry: to where people book, to a
 * map, to the business's other pages, to its shop. Each opens a host we know
 * for that, over https; the label is ours. A model never writes one: they
 * come from the owner's old website, ticked by the owner. Client-safe, pure.
 */
import type { SiteLink } from './types'

const BOOKING = ['calendly.com', 'acuityscheduling.com', 'as.me', 'squareup.com', 'book.squareup.com', 'booksy.com', 'vagaro.com', 'fresha.com', 'opentable.com', 'resy.com', 'exploretock.com', 'mindbodyonline.com', 'setmore.com', 'simplybook.me', 'schedulicity.com', 'styleseat.com', 'glossgenius.com', 'housecallpro.com', 'getjobber.com', 'zocdoc.com', 'janeapp.com']
const SOCIAL: Readonly<Record<string, string>> = { 'instagram.com': 'Instagram', 'facebook.com': 'Facebook', 'tiktok.com': 'TikTok', 'youtube.com': 'YouTube', 'x.com': 'X', 'twitter.com': 'X', 'linkedin.com': 'LinkedIn', 'pinterest.com': 'Pinterest', 'yelp.com': 'Yelp', 'nextdoor.com': 'Nextdoor', 'threads.net': 'Threads', 'threads.com': 'Threads', 'tripadvisor.com': 'Tripadvisor' }
const SHOPS = ['etsy.com', 'myshopify.com', 'square.site', 'bigcartel.com', 'toasttab.com', 'doordash.com', 'ubereats.com', 'grubhub.com']
const MAPS = ['maps.google.com', 'maps.app.goo.gl', 'maps.apple.com', 'waze.com', 'openstreetmap.org']

const under = (host: string, names: readonly string[]) => names.find((n) => host === n || host.endsWith(`.${n}`))

function parse(raw: string): URL | null {
  try {
    const url = new URL(raw)
    if (url.protocol === 'http:') url.protocol = 'https:'
    return url.protocol === 'https:' && !url.username && !url.password && !url.port && url.href.length <= 600 ? url : null
  } catch {
    return null
  }
}

/** A link of the old website as one of ours, or null. */
export function linkOf(raw: string, text = ''): SiteLink | null {
  const url = parse(raw)
  if (!url) return null
  const host = url.hostname.toLowerCase().replace(/^www\./, '')
  // A button that shares the page isn't theirs.
  if (/\/(?:sharer|share|intent|dialog)(?:\/|\.php|$|\?)|\/pin\/create/i.test(url.pathname)) return null
  if (under(host, MAPS) || (/^google\.[a-z.]+$/.test(host) && url.pathname.startsWith('/maps')) || (host === 'goo.gl' && url.pathname.startsWith('/maps/'))) return { kind: 'map', label: 'Open the map', url: url.href, ...(text.trim() ? { near: text.trim().slice(0, 120) } : {}) }
  const social = under(host, Object.keys(SOCIAL))
  if (social) return url.pathname.length > 1 ? { kind: 'social', label: SOCIAL[social], url: url.href } : null
  if (under(host, BOOKING)) return url.pathname.length > 1 || host.split('.').length > 2 ? { kind: 'booking', label: 'Book a time', url: url.href } : null
  if (under(host, SHOPS)) return url.pathname.length > 1 || host.split('.').length > 2 ? { kind: 'shop', label: 'Shop online', url: url.href } : null
  return null
}

/** Whether a page may carry this link. `ownHost`: the website the page was made from, for its shop. */
export function linkAllowed(link: SiteLink, ownHost?: string | null): boolean {
  const url = parse(link.url)
  if (!url || url.href !== link.url) return false
  const known = linkOf(link.url)
  if (known) return known.kind === link.kind && known.label === link.label
  const bare = (h: string) => h.toLowerCase().replace(/^www\./, '')
  return link.kind === 'shop' && link.label === 'Shop online' && !!ownHost && bare(url.hostname) === bare(ownHost)
}

/** An address as it reads. Old websites have some that aren't valid ("%E9"): those stay as they are. */
export function readable(url: string): string {
  try {
    return decodeURIComponent(url)
  } catch {
    return url
  }
}
