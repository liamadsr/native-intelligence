/**
 * What a press asks for: cleaned, and turned into the search the engine reads.
 * Pure and client-safe: All choices opens on the same search the press runs.
 */
import { emptyIcp, normalizeIcp } from './icp'
import { PROSPECT_LIST_PURPOSES, type Icp, type PressRequest } from './types'
import { capital, DEFAULT_NOUN, nounOf } from './words'

const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '')

/** The request as it may be stored: known fields, bounded. Pure. */
export function cleanRequest(raw: unknown): PressRequest {
  const r = (raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}) as Record<string, unknown>
  const who = Array.isArray(r.who) ? r.who.map((w) => str(w, 80)).filter(Boolean).slice(0, 12) : []
  const purpose = PROSPECT_LIST_PURPOSES.find((p) => p === r.purpose) ?? 'buyers'
  const skip = r.exclude_contacted
  return {
    text: str(r.text, 600),
    place: str(r.place, 120) || null,
    who,
    purpose,
    ...(r.icp && typeof r.icp === 'object' ? { icp: normalizeIcp(r.icp) } : {}),
    name: str(r.name, 120) || null,
    exclude_crm: r.exclude_crm !== false,
    exclude_other_lists: r.exclude_other_lists === true,
    exclude_contacted: skip === 'off' || skip === 'active' ? skip : 'ever',
  }
}

/**
 * The search a request means: what the person typed is the description; the
 * place and the titles are the chips under the box, and the kind of business
 * is read off the text so a search by kind and place can be made. Whatever
 * All choices holds stays. Pure.
 */
export function icpForRequest(request: PressRequest, draft: Icp = emptyIcp()): Icp {
  const base = request.icp ? normalizeIcp(request.icp) : fromProfile(draft)
  const text = request.text || base.target.description
  const place = request.place || null
  const noun = nounOf(text)
  // A place the person kept as a chip but didn't type belongs in the search's
  // own words too: three of the four searches read only those.
  const said = place && text && !text.toLowerCase().includes(place.toLowerCase()) ? `${text} in ${place}` : text
  return normalizeIcp({
    ...base,
    target: {
      ...base.target,
      description: said,
      geographies: base.target.geographies.length > 0 ? base.target.geographies : place ? [place] : [],
      industries: base.target.industries.length > 0 || noun === DEFAULT_NOUN ? base.target.industries : [capital(noun.many)],
      buyer_titles: base.target.buyer_titles.length > 0 ? base.target.buyer_titles : (request.who ?? []),
    },
  })
}

/** What the company profile adds to a search typed in the box: who we are, what
 *  we're used for and who we compete with. Its own industry stays out: that is
 *  what we are, not who we look for. Pure. */
function fromProfile(draft: Icp): Icp {
  const empty = emptyIcp()
  return { ...empty, source: draft.source, target: { ...empty.target, use_cases: draft.target.use_cases, competitors: draft.target.competitors, comparables: draft.target.comparables } }
}
