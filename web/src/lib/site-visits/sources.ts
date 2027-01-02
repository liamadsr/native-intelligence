/**
 * Where a visit came from: what its link says of itself (utm_source), then the
 * website that sent it, then nothing, which is a typed address or a bookmark.
 * A host nobody knows is its own name. Client-safe and pure.
 */

interface Known {
  /** In the list: "Google search". */
  name: string
  /** In a sentence, after "From": "Google". */
  from: string
  hosts?: RegExp
  tags?: RegExp
}
const KNOWN = {
  maps: { name: 'Google Maps', from: 'Google Maps', hosts: /^maps\.(?:google\.[a-z.]+|app\.goo\.gl)$/, tags: /^(?:google[-_ ]?maps|gmb|gbp|google[-_ ]?business(?:[-_ ]?profile)?)$/ },
  assistant: { name: 'ChatGPT and other assistants', from: 'an AI assistant', hosts: /(?:^|\.)(?:chatgpt\.com|chat\.openai\.com|perplexity\.ai|gemini\.google\.com|copilot\.microsoft\.com|claude\.ai)$/, tags: /^(?:chatgpt(?:\.com)?|openai|perplexity(?:\.ai)?|gemini|copilot(?:\.com)?|claude(?:\.ai)?)$/ },
  google: { name: 'Google search', from: 'Google', hosts: /^(?:www\.)?google\.[a-z]{2,3}(?:\.[a-z]{2})?$|^com\.google\.android\.googlequicksearchbox$/, tags: /^google$/ },
  bing: { name: 'Bing search', from: 'Bing', hosts: /(?:^|\.)bing\.com$/, tags: /^bing$/ },
  duckduckgo: { name: 'DuckDuckGo search', from: 'DuckDuckGo', hosts: /(?:^|\.)duckduckgo\.com$/, tags: /^duckduckgo$/ },
  yahoo: { name: 'Yahoo search', from: 'Yahoo', hosts: /(?:^|\.)search\.yahoo\.com$/ },
  instagram: { name: 'Instagram', from: 'Instagram', hosts: /(?:^|\.)instagram\.com$/, tags: /^(?:ig|insta|instagram)$/ },
  facebook: { name: 'Facebook', from: 'Facebook', hosts: /(?:^|\.)(?:facebook\.com|fb\.com|fb\.me)$/, tags: /^(?:fb|facebook|meta)$/ },
  tiktok: { name: 'TikTok', from: 'TikTok', hosts: /(?:^|\.)tiktok\.com$/, tags: /^tiktok$/ },
  youtube: { name: 'YouTube', from: 'YouTube', hosts: /(?:^|\.)(?:youtube\.com|youtu\.be)$/, tags: /^youtube$/ },
  pinterest: { name: 'Pinterest', from: 'Pinterest', hosts: /(?:^|\.)(?:pinterest\.[a-z.]+|pin\.it)$/, tags: /^pinterest$/ },
  linkedin: { name: 'LinkedIn', from: 'LinkedIn', hosts: /(?:^|\.)(?:linkedin\.com|lnkd\.in)$/, tags: /^linkedin$/ },
  x: { name: 'X', from: 'X', hosts: /^(?:t\.co|(?:www\.)?(?:x|twitter)\.com)$/, tags: /^(?:x|twitter)$/ },
  nextdoor: { name: 'Nextdoor', from: 'Nextdoor', hosts: /(?:^|\.)nextdoor\.com$/, tags: /^nextdoor$/ },
  yelp: { name: 'Yelp', from: 'Yelp', hosts: /(?:^|\.)yelp\.[a-z.]+$/, tags: /^yelp$/ },
  email: { name: 'A link in your email', from: 'a link in your email', tags: /^(?:e-?mail|newsletter|native-intelligence)$/ },
  direct: { name: 'Typed your address, or a bookmark', from: '' },
} satisfies Record<string, Known>
export type SourceKey = keyof typeof KNOWN
const ALL = Object.entries(KNOWN) as Array<[SourceKey, Known]>

/** A host as it is shown and kept: lower case, no `www.`, no port. Null when it isn't one. */
export function hostName(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const h = v.trim().toLowerCase().replace(/:\d+$/, '').replace(/^www\./, '')
  return h.length <= 100 && /^(?=.*\.)[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(h) ? h : null
}

/** `own`: the website's own hosts, which send nobody anywhere. */
export function sourceOf(link: { source?: string | null; medium?: string | null; referrer?: string | null }, own: readonly string[]): string {
  const tag = link.source?.trim().toLowerCase()
  if (tag) {
    const known = ALL.find(([, k]) => k.tags?.test(tag)) ?? ALL.find(([, k]) => k.hosts?.test(tag))
    if (known) return known[0]
  }
  if (/^e-?mail$/i.test(link.medium?.trim() ?? '')) return 'email'
  const raw = link.referrer?.trim().toLowerCase().replace(/:\d+$/, '') ?? ''
  const host = hostName(raw)
  if (host && !own.includes(host)) return ALL.find(([, k]) => k.hosts?.test(raw) || k.hosts?.test(host))?.[0] ?? host
  // A tag we don't know still says more than nothing.
  const words = tag?.replace(/[^a-z0-9 ._-]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 60)
  return words && !(words in KNOWN) ? words : 'direct'
}

const known = (key: string): Known | null => (Object.hasOwn(KNOWN, key) ? KNOWN[key as SourceKey] : null)
export const sourceName = (key: string): string => known(key)?.name ?? key
/** "From Google", "Typed your address". */
export const cameFrom = (key: string): string => (key === 'direct' ? 'Typed your address' : `From ${known(key)?.from ?? key}`)
/** In the middle of a sentence: "from Instagram", "by typing your address". */
export const fromWords = (key: string): string => (key === 'direct' ? 'by typing your address' : `from ${known(key)?.from ?? key}`)
export const isSearch = (key: string): boolean => key === 'google' || key === 'bing' || key === 'duckduckgo' || key === 'yahoo'
/** The first line of a visit: "Searched on Google", "Came from Instagram". */
export const arrivedWords = (key: string): string => (key === 'direct' ? 'Typed your address, or used a bookmark' : isSearch(key) ? `Searched on ${known(key)!.from}` : `Came ${fromWords(key)}`)
