/**
 * The search in the box before it is pressed: the text, what goes with it, and
 * what All choices changed. Pure and client-safe.
 */
import type { IcpDraft, IcpProvenanceMap } from './icp'
import { emptyIcp, normalizeIcp } from './icp'
import type { PickableSuggestion } from './kinds-view'
import { icpForRequest } from './press-request'
import type { Icp, PressRequest, ProspectExcludeContacted, ProspectListPurpose } from './types'
import { listNameFor, nounOf, placeIn } from './words'

export interface SearchDraft {
  text: string
  purpose: ProspectListPurpose
  /** The suggestion it started from. */
  from: PickableSuggestion | null
  /** The person chose it themselves, so nothing else may take its place. */
  picked?: boolean
  /** Where the company works, when a typed search names no place. */
  home: string | null
  /** The whole form, once All choices changed something in it. */
  icp: Icp | null
  /** The list's name, when the person typed one. */
  name: string | null
  exclude_crm: boolean
  exclude_other_lists: boolean
  exclude_contacted: ProspectExcludeContacted
  find_people: boolean
}

export function newDraft(from: PickableSuggestion | null = null, home: string | null = null): SearchDraft {
  return {
    text: from?.search ?? '',
    purpose: from?.purpose ?? 'buyers',
    from,
    home,
    icp: null,
    name: null,
    exclude_crm: true,
    exclude_other_lists: false,
    exclude_contacted: 'ever',
    find_people: true,
  }
}

/** Another suggestion: a new search, with the same people skipped. */
export function pickSuggestion(draft: SearchDraft, from: PickableSuggestion): SearchDraft {
  return { ...draft, text: from.search, purpose: from.purpose, from, picked: true, icp: null, name: null }
}

/** A place the text names, in capitals or not: "in brooklyn", "in the bronx", never "in their rooms" or "in the lobby". */
const SAYS_WHERE = /\b(?:in|near|around|across)\s+(?:(?!the\b|their\b|its\b|need\b|rooms\b)\p{L}|the\s+(?:bronx|hamptons|city|area|suburbs|(?:upper|lower|east|west|north|south|bay|uk|us|usa|united|netherlands|midwest|northeast|northwest|southeast|southwest)\b))/iu

export function placeOf(draft: SearchDraft): string | null {
  if (draft.icp) return draft.icp.target.geographies[0] ?? null
  if (draft.from && draft.text === draft.from.search) return draft.from.place
  return placeIn(draft.text) ?? (SAYS_WHERE.test(draft.text) ? null : (draft.from?.place ?? draft.home))
}

/** Who to reach. A typed search for another kind of business starts over. */
export function whoOf(draft: SearchDraft): string[] {
  if (draft.icp) return draft.icp.target.buyer_titles
  if (!draft.from) return []
  return nounOf(draft.text).many === nounOf(draft.from.search).many ? draft.from.who : []
}

export function requestOf(draft: SearchDraft): PressRequest {
  return {
    text: draft.text.trim(),
    place: placeOf(draft),
    who: whoOf(draft),
    purpose: draft.purpose,
    ...(draft.icp ? { icp: draft.icp } : {}),
    name: draft.name,
    exclude_crm: draft.exclude_crm,
    exclude_other_lists: draft.exclude_other_lists,
    exclude_contacted: draft.exclude_contacted,
  }
}

/** The search as All choices shows it, and as the press would run it. */
export function formOf(draft: SearchDraft, seeded: IcpDraft | null): Icp {
  return draft.icp ?? icpForRequest(requestOf(draft), seeded?.icp ?? emptyIcp())
}

/** The box was typed in. */
export function withText(draft: SearchDraft, text: string): SearchDraft {
  return { ...draft, text, icp: draft.icp && { ...draft.icp, target: { ...draft.icp.target, description: text } } }
}

/** All choices changed the form. */
export function withForm(draft: SearchDraft, icp: Icp): SearchDraft {
  return { ...draft, icp, text: icp.target.description }
}

/** Where a field came from, for the ones that still say what the profile said. */
export function provenanceOf(icp: Icp, seeded: IcpDraft | null): IcpProvenanceMap {
  if (!seeded) return {}
  const at = (from: Icp, path: string) => path.split('.').reduce<unknown>((v, key) => (v as Record<string, unknown> | undefined)?.[key], from)
  return Object.fromEntries(Object.entries(seeded.provenance).filter(([path]) => JSON.stringify(at(icp, path)) === JSON.stringify(at(seeded.icp, path)))) as IcpProvenanceMap
}

export function nameOf(draft: SearchDraft): string {
  if (draft.name !== null) return draft.name
  const text = draft.text.trim()
  if (!text) return ''
  const place = placeOf(draft)
  return listNameFor(place && !placeIn(text) ? `${text} in ${place}` : text)
}

/** A press that was turned away, back in the box as it was typed. */
export function draftFromRequest(request: PressRequest, home: string | null = null, findPeople = true): SearchDraft {
  const purpose = request.purpose ?? 'buyers'
  return {
    ...newDraft(null, home),
    text: request.text ?? '',
    purpose,
    from: request.text
      ? { label: '', search: request.text, place: request.place ?? null, who: request.who ?? [], purpose: purpose === 'partners' || purpose === 'investors' ? purpose : 'buyers' }
      : null,
    icp: request.icp ? normalizeIcp(request.icp) : null,
    name: request.name ?? null,
    exclude_crm: request.exclude_crm !== false,
    exclude_other_lists: request.exclude_other_lists === true,
    exclude_contacted: request.exclude_contacted ?? 'ever',
    find_people: findPeople,
  }
}
