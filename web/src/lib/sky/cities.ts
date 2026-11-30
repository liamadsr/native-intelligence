/**
 * An offline city list for the sky's "Weather location": every time zone's
 * principal city (time-zone-places.ts, from tzdata) and the major cities that
 * aren't one (major-cities.ts). No geocoder, nothing fetched.
 *
 * Two uses:
 *  - the setting's search (searchCities): a person picks a city by name;
 *  - naming a device's ~11 km cell (nameCell): "New York" for 40.7,-74.0, so
 *    the conditions line can say where its weather is for.
 *
 * Every coordinate is to one decimal already: a picked city is a cell, never
 * a precise point.
 */

import { roundCoord } from './location'
import { MAJOR_CITIES } from './major-cities'
import { TIME_ZONE_PLACES } from './time-zone-places'

export interface City {
  name: string
  /** ISO 3166-1 alpha-2. */
  country: string
  lat: number
  lon: number
}

let all: City[] | null = null

/** The whole list: the major cities, then each time zone's city not already named. */
export function allCities(): readonly City[] {
  if (all) return all
  const out: City[] = []
  const seen = new Set<string>()
  const add = (name: string, country: string, lat: number, lon: number) => {
    const key = `${foldName(name)}|${country}`
    if (seen.has(key)) return
    seen.add(key)
    out.push({ name, country, lat: roundCoord(lat), lon: roundCoord(lon) })
  }
  for (const [name, country, lat, lon] of MAJOR_CITIES) add(name, country, lat, lon)
  for (const [zone, [lat, lon, country]] of Object.entries(TIME_ZONE_PLACES)) {
    add(zone.slice(zone.lastIndexOf('/') + 1).replace(/_/g, ' '), country, lat, lon)
  }
  all = out
  return out
}

/** Lower case, accents off, punctuation as spaces: "São Paulo" and "sao paulo" match. */
export function foldName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()
}

/**
 * Cities whose name starts with the query (best), then those with a word that
 * does, then those containing it; alphabetical within each. Empty for a query
 * under two characters.
 */
export function searchCities(query: string, limit = 8): City[] {
  const q = foldName(query)
  if (q.length < 2) return []
  const ranked: Array<{ city: City; rank: number }> = []
  for (const city of allCities()) {
    const name = foldName(city.name)
    const rank = name.startsWith(q) ? 0 : name.split(' ').some((w) => w.startsWith(q)) ? 1 : name.includes(q) ? 2 : -1
    if (rank >= 0) ranked.push({ city, rank })
  }
  ranked.sort((a, b) => a.rank - b.rank || a.city.name.localeCompare(b.city.name))
  return ranked.slice(0, limit).map((r) => r.city)
}

/** Great-circle distance in km. */
export function distanceKm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const rad = Math.PI / 180
  const dLat = (bLat - aLat) * rad
  const dLon = (bLon - aLon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(aLat * rad) * Math.cos(bLat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

/** A cell this close to a listed city is that city. */
export const CITY_RADIUS_KM = 40
/** Further than that but within this, it's "near" the city. */
export const NEAR_RADIUS_KM = 150

/** The nearest listed city to a point, with its distance; null for an empty list. */
export function nearestCity(lat: number, lon: number): { city: City; km: number } | null {
  let best: { city: City; km: number } | null = null
  for (const city of allCities()) {
    const km = distanceKm(lat, lon, city.lat, city.lon)
    if (!best || km < best.km) best = { city, km }
  }
  return best
}

/**
 * What to call a device's cell: the city it's in ("New York"), "Near Albany"
 * when it's out of town, or null in the middle of nowhere. The country comes
 * along for the temperature unit, while within NEAR_RADIUS_KM.
 */
export function nameCell(lat: number, lon: number): { name: string | null; country: string | null } {
  const near = nearestCity(lat, lon)
  if (!near || near.km > NEAR_RADIUS_KM) return { name: null, country: null }
  return { name: near.km <= CITY_RADIUS_KM ? near.city.name : `Near ${near.city.name}`, country: near.city.country }
}
