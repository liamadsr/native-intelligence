/**
 * Where an address is, for a job's distance: the US Census Bureau's public
 * geocoder (no key; US addresses only). It gets the address a caller gave and
 * nothing else: no name, no number. Null when it can't place it, which is
 * never "near enough": such a job waits for the owner. Server only.
 */
const URL_BASE = 'https://geocoding.geo.census.gov/geocoder/locations/onelineaddress'

export interface Place {
  lat: number
  lng: number
  /** The address as the geocoder writes it. */
  matched: string
}

export async function locateAddress(address: string, deps: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<Place | null> {
  // An apartment is no part of the street's place, and the geocoder can trip on it.
  // ("Flatbush" is no floor, and "FL 33139" is Florida.)
  const line = address
    .replace(/[,\s]+\d+(?:st|nd|rd|th)\s+fl(?:oor)?\b\.?/gi, '')
    .replace(/[,\s]+(?:(?:apt|apartment|unit|suite|ste|floor)\b\.?\s*#?\s*|#\s*)[\w-]*\d[\w-]*|[,\s]+(?:apt|apartment|unit|suite|ste)\b\.?\s*#?[a-z]\b/gi, '')
    .replace(/[,\s]+fl\b\.?\s*\d{1,3}\b/gi, '').replace(/\s+/g, ' ').trim()
  if (!/\d/.test(line) || line.length < 6) return null
  try {
    const url = `${URL_BASE}?${new URLSearchParams({ address: line.slice(0, 200), benchmark: 'Public_AR_Current', format: 'json' })}`
    const res = await (deps.fetch ?? fetch)(url, { signal: AbortSignal.timeout(deps.timeoutMs ?? 4_000) })
    if (!res.ok) return null
    const json = (await res.json()) as { result?: { addressMatches?: Array<{ matchedAddress?: unknown; coordinates?: { x?: unknown; y?: unknown } }> } }
    const matches = json.result?.addressMatches ?? []
    const first = matches[0]
    const lng = first?.coordinates?.x
    const lat = first?.coordinates?.y
    if (typeof lat !== 'number' || typeof lng !== 'number') return null
    // The same street in two towns: not known which, so not known where.
    const apart = matches.some((m) => typeof m.coordinates?.x === 'number' && typeof m.coordinates?.y === 'number' && (Math.abs(m.coordinates.x - lng) > 0.05 || Math.abs(m.coordinates.y - lat) > 0.05))
    return apart ? null : { lat, lng, matched: typeof first.matchedAddress === 'string' ? first.matchedAddress : line }
  } catch {
    return null
  }
}
