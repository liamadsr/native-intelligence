/**
 * "Weather location": where the sky and the empty chat's conditions line read
 * the weather for. Settings → Preferences → Weather location offers three:
 *
 *  - `auto` (the default): this device's location when the person allowed it
 *    (device-location.ts keeps its ~11 km cell on the device), else the time
 *    zone's principal city;
 *  - `city`: a city picked by hand from the offline list (cities.ts), kept as
 *    its name and its cell (one decimal: never a precise point);
 *  - `timezone`: always the time zone's city, and never ask for the location.
 *
 * Kept on the account (`user_metadata.sky_weather_place`, beside the agent's
 * name and model), so it follows the person to every device. Only the choice
 * and a picked city are stored there; a device's own location never is.
 *
 * chooseWeatherPlace is the one place the order is decided (setting → device
 * → time zone); GET /api/account/sky calls it with what the request carried.
 */

import { nameCell } from './cities'
import { roundCoord, type SkyLocation } from './location'
import { placeFromTimeZone } from './time-zone-place'

export const WEATHER_PLACE_FIELD = 'sky_weather_place'

export type WeatherPlaceMode = 'auto' | 'city' | 'timezone'

export interface PickedCity {
  name: string
  /** ISO 3166-1 alpha-2, or null. */
  country: string | null
  lat: number
  lon: number
}

export type WeatherPlaceSetting = { mode: 'auto' } | { mode: 'timezone' } | { mode: 'city'; city: PickedCity }

export const DEFAULT_WEATHER_PLACE: WeatherPlaceSetting = { mode: 'auto' }

/** Where a reading's place came from: the setting's city, this device, or the time zone. */
export type WeatherPlaceSource = 'city' | 'device' | 'timezone'

const MAX_NAME = 60

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
const finiteIn = (v: unknown, limit: number): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= limit

/** A city as stored or sent, checked and rounded to its cell; null when it isn't one. */
export function parsePickedCity(v: unknown): PickedCity | null {
  if (!isRecord(v)) return null
  const name = typeof v.name === 'string' ? v.name.trim() : ''
  if (!name || name.length > MAX_NAME || /[\u0000-\u001f<>]/.test(name)) return null
  if (!finiteIn(v.lat, 90) || !finiteIn(v.lon, 180)) return null
  let country: string | null = null
  if (v.country !== undefined && v.country !== null) {
    if (typeof v.country !== 'string' || !/^[A-Za-z]{2}$/.test(v.country)) return null
    country = v.country.toUpperCase()
  }
  return { name, country, lat: roundCoord(v.lat), lon: roundCoord(v.lon) }
}

/** A setting as stored or sent; null when it isn't one. */
export function parseWeatherPlaceStrict(v: unknown): WeatherPlaceSetting | null {
  if (!isRecord(v)) return null
  if (v.mode === 'auto') return { mode: 'auto' }
  if (v.mode === 'timezone') return { mode: 'timezone' }
  if (v.mode === 'city') {
    const city = parsePickedCity(v.city)
    return city ? { mode: 'city', city } : null
  }
  return null
}

/** The saved setting, or the default (Automatic) for nothing saved or anything that isn't one. */
export function parseWeatherPlace(v: unknown): WeatherPlaceSetting {
  return parseWeatherPlaceStrict(v) ?? DEFAULT_WEATHER_PLACE
}

export interface ChosenPlace {
  location: SkyLocation | null
  country: string | null
  /** Null when there is no place at all (no known time zone, nothing else). */
  source: WeatherPlaceSource | null
}

/**
 * The place for a reading, in order: the setting's city; in Automatic, the
 * device's cell when the request carried one; then the time zone's city.
 * The device cell is rounded again here, whatever the client sent.
 */
export function chooseWeatherPlace(input: {
  setting: WeatherPlaceSetting
  device: { lat: number; lon: number } | null
  tz: string | null
}): ChosenPlace {
  const { setting, device, tz } = input
  if (setting.mode === 'city') {
    const { city } = setting
    return { location: { lat: city.lat, lon: city.lon, city: city.name }, country: city.country, source: 'city' }
  }
  if (setting.mode === 'auto' && device) {
    const lat = roundCoord(device.lat)
    const lon = roundCoord(device.lon)
    const named = nameCell(lat, lon)
    return {
      location: { lat, lon, ...(named.name ? { city: named.name } : {}) },
      country: named.country,
      source: 'device',
    }
  }
  const place = placeFromTimeZone(tz)
  return place ? { location: place.location, country: place.country, source: 'timezone' } : { location: null, country: null, source: null }
}

/** A cell coordinate as the client sends it: a plain decimal with at most one decimal place. */
const CELL_COORD = /^-?\d{1,3}(\.\d)?$/

/**
 * The device's cell from a sky request's query (`lat`, `lon`), or null. Only
 * a cell is taken: a value with more than one decimal (a precise position) is
 * refused, so a client that ever sent one would get the time zone's weather,
 * not a server that reads it.
 */
export function parseDeviceCell(search: URLSearchParams): { lat: number; lon: number } | null {
  const latRaw = search.get('lat')
  const lonRaw = search.get('lon')
  if (latRaw === null || lonRaw === null || !CELL_COORD.test(latRaw) || !CELL_COORD.test(lonRaw)) return null
  const lat = Number(latRaw)
  const lon = Number(lonRaw)
  if (!finiteIn(lat, 90) || !finiteIn(lon, 180)) return null
  return { lat: roundCoord(lat), lon: roundCoord(lon) }
}
