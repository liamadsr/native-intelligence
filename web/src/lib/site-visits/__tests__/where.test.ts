/** Where a visit came from, where it was, and on what: pure words and the two lists on disk. */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { deviceOf, isRobot } from '../browser'
import { lasted } from '../days'
import { addressBytes, Mmdb } from '../mmdb'
import { forgetPlaces, isHosting, placeOf, totalsOnly } from '../places'
import { arrivedWords, cameFrom, hostName, sourceName, sourceOf } from '../sources'
import { IPHONE, MAC } from './fixtures'
import { NETWORKS, TOWNS } from './make-mmdb'

describe('the source', () => {
  const own = ['fernhill.example']
  it.each([
    [{ referrer: 'www.google.com' }, 'google'],
    [{ referrer: 'www.google.co.uk' }, 'google'],
    [{ referrer: 'maps.google.com' }, 'maps'],
    [{ source: 'google', referrer: '' }, 'google'],
    [{ source: 'gmb', referrer: 'www.google.com' }, 'maps'],
    [{ referrer: 'l.instagram.com' }, 'instagram'],
    [{ referrer: 'chatgpt.com' }, 'assistant'],
    [{ referrer: 'gemini.google.com' }, 'assistant'],
    [{ source: 'chatgpt.com' }, 'assistant'],
    [{ source: 'spring', medium: 'email' }, 'email'],
    [{ referrer: 'www.theknot.example:443' }, 'theknot.example'],
    [{ referrer: 'google.evil.example' }, 'google.evil.example'],
    [{ referrer: 'fernhill.example' }, 'direct'],
    [{ source: 'Flyer <b>', referrer: '' }, 'flyer b'],
    [{ source: 'direct' }, 'direct'],
    [{}, 'direct'],
  ])('%j is %s', (link, key) => expect(sourceOf(link, own)).toBe(key))
  it('is said in words, a host nobody knows by its own name', () => {
    expect([sourceName('google'), cameFrom('direct'), arrivedWords('google'), arrivedWords('theknot.example')]).toEqual(['Google search', 'Typed your address', 'Searched on Google', 'Came from theknot.example'])
    expect(sourceName('constructor')).toBe('constructor')
    for (const v of ['localhost', 'a b.example', '<x>.example', 7]) expect(hostName(v)).toBeNull()
  })
})

describe('the browser', () => {
  it('says what it runs on, never more', () => {
    expect([IPHONE, MAC, 'Mozilla/5.0 (Linux; Android 15; Pixel 9) Mobile Safari', 'Mozilla/5.0 (Windows NT 10.0)', 'Mozilla/5.0 (iPad; CPU OS 18)'].map((n) => deviceOf(n).label)).toEqual(['An iPhone', 'A Mac', 'An Android phone', 'A Windows computer', 'An iPad'])
  })
  it('is a robot, or isn’t', () => {
    for (const n of ['', 'curl/8', 'Mozilla/5.0 (compatible; bingbot/2.0)', 'Mozilla/5.0 HeadlessChrome/140', 'facebookexternalhit/1.1']) expect(isRobot(n), n).toBe(true)
    for (const n of [IPHONE, MAC, 'Mozilla/5.0 (Linux; Android 13; CUBOT_X70) Mobile Safari']) expect(isRobot(n), n).toBe(false)
  })
})

describe('the lists on disk', () => {
  let dir = ''
  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), 'places-'))
    writeFileSync(join(dir, 'city.mmdb'), TOWNS)
    writeFileSync(join(dir, 'networks.mmdb'), NETWORKS)
    vi.stubEnv('VISITOR_PLACES_DIR', dir)
    forgetPlaces()
  })
  afterAll(() => {
    forgetPlaces()
    vi.unstubAllEnvs()
    rmSync(dir, { recursive: true })
  })
  it('give a town, without the part of it', () => {
    expect(placeOf('203.0.113.7')).toEqual({ town: 'Hudson', region: 'New York', country: 'US' })
    expect(placeOf('::ffff:203.0.113.7').town).toBe('Hudson')
    expect(placeOf('198.51.100.4').country).toBe('DE')
    for (const ip of ['10.0.0.1', '2001:db8::1', 'unknown', '']) expect(placeOf(ip), ip).toEqual({ town: null, region: null, country: null })
  })
  it('tell a server from a home', () => {
    expect([isHosting('192.0.2.9'), isHosting('203.0.113.7'), isHosting('unknown')]).toEqual([true, false, false])
  })
  it('without them nobody’s country is known, so everybody is counted in the totals only', () => {
    vi.stubEnv('VISITOR_PLACES_DIR', join(dir, 'nowhere'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    expect(totalsOnly(placeOf('203.0.113.7').country)).toBe(true)
    expect(isHosting('192.0.2.9')).toBe(false)
  })
  it('a file that is something else is said so, and breaks nothing', () => {
    writeFileSync(join(dir, 'bad.mmdb'), 'not a list')
    expect(() => Mmdb.open(join(dir, 'bad.mmdb'))).toThrow('not a network list')
    expect(addressBytes('2001:db8::1')).toHaveLength(16)
    expect(addressBytes('203.0.113')).toBeNull()
  })
  it('Europe is the totals only, the rest isn’t', () => {
    expect(['DE', 'FR', 'GB', 'CH', 'NO', null].every(totalsOnly)).toBe(true)
    expect(['US', 'CA', 'MX', 'AU'].some(totalsOnly)).toBe(false)
  })
})

it('a time is exact while it is short', () => {
  expect([0, 40, 100, 120, 14 * 60 + 20, 3900].map(lasted)).toEqual(['0 sec', '40 sec', '1 min 40 sec', '2 min', '14 min', '1 hr 5 min'])
})
