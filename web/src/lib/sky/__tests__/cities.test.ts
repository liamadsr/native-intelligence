/**
 * The offline city list (../cities): the "Weather location" search, and the
 * name a device's cell gets on the conditions line.
 */
import { describe, expect, it } from 'vitest'
import { CITY_RADIUS_KM, allCities, distanceKm, foldName, nameCell, nearestCity, searchCities } from '../cities'
import { MAJOR_CITIES } from '../major-cities'

describe('the list', () => {
  it('every row is a real cell with a two-letter country', () => {
    for (const [name, country, lat, lon] of MAJOR_CITIES) {
      expect(name.trim(), name).toBe(name)
      expect(country, name).toMatch(/^[A-Z]{2}$/)
      expect(Math.abs(lat) <= 90 && Math.abs(lon) <= 180, name).toBe(true)
      expect(Math.round(lat * 10) / 10, name).toBe(lat)
      expect(Math.round(lon * 10) / 10, name).toBe(lon)
    }
  })

  it("holds the time zones' cities and the major ones, each once", () => {
    const keys = allCities().map((c) => `${foldName(c.name)}|${c.country}`)
    expect(new Set(keys).size).toBe(keys.length)
    for (const name of ['New York', 'Toronto', 'London', 'Tokyo', 'Boston', 'San Francisco', 'Mumbai']) {
      expect(allCities().some((c) => c.name === name), name).toBe(true)
    }
  })
})

describe('searchCities', () => {
  it('puts a name that starts with the query first', () => {
    expect(searchCities('new y')[0]).toMatchObject({ name: 'New York', country: 'US' })
    expect(searchCities('Tor')[0].name).toBe('Toronto')
  })

  it('matches without accents or case, and on a later word', () => {
    expect(searchCities('sao paulo').map((c) => c.name)).toContain('Sao Paulo')
    expect(searchCities('MONTREAL')[0].name).toBe('Montreal')
    expect(searchCities('francisco').map((c) => c.name)).toContain('San Francisco')
    expect(searchCities('zurich').map((c) => c.name)).toContain('Zurich')
  })

  it('needs two characters and returns at most the limit', () => {
    expect(searchCities('n')).toEqual([])
    expect(searchCities('  ')).toEqual([])
    expect(searchCities('an', 5)).toHaveLength(5)
  })
})

describe('naming a device cell', () => {
  it('is the city it is in', () => {
    expect(nameCell(40.7, -74.0)).toEqual({ name: 'New York', country: 'US' })
    expect(nameCell(43.7, -79.4)).toEqual({ name: 'Toronto', country: 'CA' })
  })

  it('is "Near" a city out of town, and nothing far from any', () => {
    const near = nearestCity(41.3, -74.0)!
    expect(near.km).toBeGreaterThan(CITY_RADIUS_KM)
    expect(nameCell(41.3, -74.0).name).toBe(`Near ${near.city.name}`)
    expect(nameCell(35.0, -40.0)).toEqual({ name: null, country: null })
  })

  it('measures great-circle distance', () => {
    // New York to Toronto: about 550 km.
    expect(distanceKm(40.7, -74.0, 43.7, -79.4)).toBeGreaterThan(500)
    expect(distanceKm(40.7, -74.0, 43.7, -79.4)).toBeLessThan(600)
    expect(distanceKm(1, 1, 1, 1)).toBe(0)
  })
})
