/**
 * "Weather location" (../weather-place): the order the sky's place is chosen
 * in (the setting's city → this device's cell in Automatic → the time zone's
 * city), the cell rounding, and what a stored or sent setting may be.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_WEATHER_PLACE,
  chooseWeatherPlace,
  parseDeviceCell,
  parsePickedCity,
  parseWeatherPlace,
  parseWeatherPlaceStrict,
  type WeatherPlaceSetting,
} from '../weather-place'

const NYC = { lat: 40.7, lon: -74.0 }
const LISBON: WeatherPlaceSetting = { mode: 'city', city: { name: 'Lisbon', country: 'PT', lat: 38.7, lon: -9.1 } }

describe('chooseWeatherPlace: setting → device → time zone', () => {
  it('a picked city wins over the device and the time zone', () => {
    const r = chooseWeatherPlace({ setting: LISBON, device: NYC, tz: 'America/Toronto' })
    expect(r).toEqual({ location: { lat: 38.7, lon: -9.1, city: 'Lisbon' }, country: 'PT', source: 'city' })
  })

  it("Automatic: the device's cell wins over the time zone, named for its city", () => {
    const r = chooseWeatherPlace({ setting: { mode: 'auto' }, device: NYC, tz: 'America/Toronto' })
    expect(r.source).toBe('device')
    expect(r.location).toEqual({ lat: 40.7, lon: -74.0, city: 'New York' })
    expect(r.country).toBe('US')
  })

  it("Automatic without a device cell (refused, never asked): the time zone's city", () => {
    const r = chooseWeatherPlace({ setting: { mode: 'auto' }, device: null, tz: 'America/Toronto' })
    expect(r).toEqual({ location: { lat: 43.7, lon: -79.4, city: 'Toronto', approximate: true }, country: 'CA', source: 'timezone' })
  })

  it('Time zone only ignores a device cell even when one is sent', () => {
    const r = chooseWeatherPlace({ setting: { mode: 'timezone' }, device: NYC, tz: 'America/Toronto' })
    expect(r.source).toBe('timezone')
    expect(r.location?.city).toBe('Toronto')
  })

  it('nothing known: no place at all', () => {
    expect(chooseWeatherPlace({ setting: { mode: 'auto' }, device: null, tz: 'Mars/Base' })).toEqual({ location: null, country: null, source: null })
    expect(chooseWeatherPlace({ setting: { mode: 'timezone' }, device: null, tz: null })).toEqual({ location: null, country: null, source: null })
  })

  it('rounds the device cell again, whatever it was given', () => {
    const r = chooseWeatherPlace({ setting: { mode: 'auto' }, device: { lat: 40.712776, lon: -74.005974 }, tz: null })
    expect(r.location).toMatchObject({ lat: 40.7, lon: -74 })
  })

  it('a cell out of town is "Near" its city; in the middle of the ocean, unnamed', () => {
    // ~70 km north of New York: no listed city within 40 km.
    const near = chooseWeatherPlace({ setting: { mode: 'auto' }, device: { lat: 41.3, lon: -74.0 }, tz: null })
    expect(near.location?.city).toMatch(/^Near /)
    const ocean = chooseWeatherPlace({ setting: { mode: 'auto' }, device: { lat: 35.0, lon: -40.0 }, tz: null })
    expect(ocean.location).toEqual({ lat: 35, lon: -40 })
    expect(ocean.country).toBeNull()
  })
})

describe('parseDeviceCell: only a cell is taken from a request', () => {
  const q = (s: string) => new URLSearchParams(s)

  it('takes one-decimal coordinates', () => {
    expect(parseDeviceCell(q('lat=40.7&lon=-74.0'))).toEqual({ lat: 40.7, lon: -74 })
    expect(parseDeviceCell(q('lat=40&lon=-74'))).toEqual({ lat: 40, lon: -74 })
  })

  it('refuses a precise position (more than one decimal): no device place, the time zone instead', () => {
    expect(parseDeviceCell(q('lat=40.7128&lon=-74.0060'))).toBeNull()
    expect(parseDeviceCell(q('lat=40.71&lon=-74.0'))).toBeNull()
  })

  it('refuses anything else that is not a coordinate', () => {
    for (const s of ['', 'lat=40.7', 'lon=-74.0', 'lat=91.0&lon=0.0', 'lat=0.0&lon=181.0', 'lat=1e1&lon=0', 'lat=abc&lon=0', 'lat= 40.7&lon=1']) {
      expect(parseDeviceCell(q(s)), s).toBeNull()
    }
  })
})

describe('the setting as stored and sent', () => {
  it('reads Automatic for nothing saved or anything that is not a setting', () => {
    for (const v of [undefined, null, 'city', {}, { mode: 'gps' }, { mode: 'city' }, { mode: 'city', city: { name: 'X' } }]) {
      expect(parseWeatherPlace(v), JSON.stringify(v)).toEqual(DEFAULT_WEATHER_PLACE)
      expect(parseWeatherPlaceStrict(v)).toBeNull()
    }
  })

  it('reads each mode back as saved', () => {
    expect(parseWeatherPlace({ mode: 'auto' })).toEqual({ mode: 'auto' })
    expect(parseWeatherPlace({ mode: 'timezone' })).toEqual({ mode: 'timezone' })
    expect(parseWeatherPlace(LISBON)).toEqual(LISBON)
  })

  it('keeps a picked city as its rounded cell, never a precise point', () => {
    expect(parsePickedCity({ name: ' Lisbon ', country: 'pt', lat: 38.7223, lon: -9.1393 })).toEqual({ name: 'Lisbon', country: 'PT', lat: 38.7, lon: -9.1 })
    expect(parsePickedCity({ name: 'Somewhere', lat: 1.25, lon: 2 })).toEqual({ name: 'Somewhere', country: null, lat: 1.3, lon: 2 })
  })

  it('refuses a city with a bad name, country or coordinates', () => {
    for (const c of [
      { name: '', lat: 1, lon: 1 },
      { name: 'x'.repeat(61), lat: 1, lon: 1 },
      { name: '<script>', lat: 1, lon: 1 },
      { name: 'A', country: 'USA', lat: 1, lon: 1 },
      { name: 'A', lat: 91, lon: 1 },
      { name: 'A', lat: 1, lon: Number.NaN },
      { name: 'A', lat: '1', lon: 1 },
    ]) {
      expect(parsePickedCity(c), JSON.stringify(c)).toBeNull()
    }
  })
})
