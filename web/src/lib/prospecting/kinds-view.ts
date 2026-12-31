/**
 * The saved suggestions, read and checked. Pure and client-safe: the page reads
 * them too. Written by kinds.ts.
 */
import type { ProspectListPurpose } from './types'
import { capital } from './words'

export interface ProspectSuggestion {
  label: string
  /** The search in one line: goes in the box as it is. */
  search: string
  place: string | null
  who: string[]
}

export interface ProspectKinds {
  fingerprint: string
  /** "cleans and repairs rugs", after the company's name. */
  does: string | null
  place: string | null
  kinds: ProspectSuggestion[]
  partners: ProspectSuggestion | null
  investors: ProspectSuggestion | null
}

const line = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** A place counts only when the profile names it: its words, or its first part ("New York City" in "New York City, NY"). */
export function placeInProfile(place: string | null | undefined, profile: string): string | null {
  const clean = line(place, 80)
  if (!clean) return null
  const text = profile.toLowerCase()
  const first = clean.split(',')[0].trim().toLowerCase()
  if (first.length < 2) return null
  // "New York City" for an address that says "New York, NY".
  const bare = first.replace(/\s+city$/, '')
  return new RegExp(`(?:^|[^\\p{L}])${escape(bare)}(?:$|[^\\p{L}])`, 'u').test(text) ? clean : null
}

/** A search without a place it had no reason to name. */
function withoutPlace(search: string, place: string): string {
  return search.replace(new RegExp(`\\s+(?:in|near|around|across)\\s+${escape(place)}`, 'i'), '').replace(/\s+/g, ' ').trim()
}

function cleanSuggestion(raw: unknown, profile: string): ProspectSuggestion | null {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>
  const label = capital(line(r.label, 40))
  let search = capital(line(r.search, 200).replace(/[.\s]+$/, ''))
  if (!label || !search) return null
  const said = line(r.place, 80) || null
  const place = placeInProfile(said, profile)
  if (said && !place) search = withoutPlace(search, said)
  const who = Array.isArray(r.who) ? r.who.map((w) => line(w, 60)).filter(Boolean).slice(0, 3) : []
  return { label, search, place, who }
}

/** The model's answer, checked against the profile it was given. */
export function cleanKinds(raw: { does: string | null; place: string | null; kinds: unknown[]; partners: unknown; investors: unknown }, profile: string, fingerprint: string): ProspectKinds {
  const seen = new Set<string>()
  const kinds: ProspectSuggestion[] = []
  for (const item of raw.kinds) {
    const s = cleanSuggestion(item, profile)
    if (!s || seen.has(s.label.toLowerCase())) continue
    seen.add(s.label.toLowerCase())
    kinds.push(s)
    if (kinds.length === 4) break
  }
  const does = line(raw.does, 80).replace(/[.\s]+$/, '')
  return {
    fingerprint,
    does: does ? does[0].toLowerCase() + does.slice(1) : null,
    place: placeInProfile(raw.place, profile),
    kinds,
    partners: cleanSuggestion(raw.partners, profile),
    investors: cleanSuggestion(raw.investors, profile),
  }
}

/** The suggestions kept on a company, or null. */
export function readKinds(metadata: unknown): ProspectKinds | null {
  const saved = metadata && typeof metadata === 'object' ? (metadata as Record<string, unknown>).prospecting_kinds : null
  if (!saved || typeof saved !== 'object') return null
  const s = saved as Partial<ProspectKinds>
  const ok = (x: unknown): x is ProspectSuggestion => !!x && typeof x === 'object' && typeof (x as ProspectSuggestion).label === 'string' && typeof (x as ProspectSuggestion).search === 'string'
  const tidy = (x: ProspectSuggestion): ProspectSuggestion => ({
    label: x.label,
    search: x.search,
    place: typeof x.place === 'string' ? x.place : null,
    who: Array.isArray(x.who) ? x.who.filter((w): w is string => typeof w === 'string') : [],
  })
  const kinds = Array.isArray(s.kinds) ? s.kinds.filter(ok).map(tidy) : []
  if (typeof s.fingerprint !== 'string' || kinds.length === 0) return null
  return {
    fingerprint: s.fingerprint,
    does: typeof s.does === 'string' ? s.does : null,
    place: typeof s.place === 'string' ? s.place : null,
    kinds,
    partners: ok(s.partners) ? tidy(s.partners) : null,
    investors: ok(s.investors) ? tidy(s.investors) : null,
  }
}

/** One pill under the box. */
export interface PickableSuggestion extends ProspectSuggestion {
  purpose: Extract<ProspectListPurpose, 'buyers' | 'partners' | 'investors'>
}

/** The pills, in order: the four kinds, then Partners and Investors. */
export function pillsOf(kinds: ProspectKinds | null): PickableSuggestion[] {
  if (!kinds) return []
  return [
    ...kinds.kinds.map((k) => ({ ...k, purpose: 'buyers' as const })),
    ...(kinds.partners ? [{ ...kinds.partners, label: 'Partners', purpose: 'partners' as const }] : []),
    ...(kinds.investors ? [{ ...kinds.investors, label: 'Investors', purpose: 'investors' as const }] : []),
  ]
}

/** The first kind no list is for yet; the first one when every kind has a list. */
export function nextSuggestion(pills: readonly PickableSuggestion[], lists: ReadonlyArray<{ name: string; description?: string | null }>): PickableSuggestion | null {
  const taken = lists.map((l) => `${l.name} ${l.description ?? ''}`.toLowerCase())
  const buyers = pills.filter((p) => p.purpose === 'buyers')
  const free = buyers.find((p) => !taken.some((t) => t.includes(p.label.toLowerCase())))
  return free ?? buyers[0] ?? pills[0] ?? null
}
