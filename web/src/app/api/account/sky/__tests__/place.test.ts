/**
 * The "Weather location" on the server:
 *  - GET /api/account/sky chooses the place in order: the setting's city,
 *    then (Automatic) the device's cell the request carried, then the time
 *    zone's city; a precise coordinate is refused (the time zone instead),
 *    and nothing about the device is written anywhere;
 *  - /api/account/sky/place reads the setting (Automatic by default) and
 *    saves it through the admin API on the verified user, a city as its
 *    rounded cell; anything else is a 400 and writes nothing.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { CLEAR_SKY } from '@/lib/sky/weather'

const hoisted = vi.hoisted(() => ({
  user: null as null | { id: string; user_metadata: Record<string, unknown> },
  fetched: [] as Array<[number, number]>,
  updateUserById: vi.fn(async (..._args: unknown[]) => ({ error: null as null | { message: string } })),
}))

vi.mock('@/lib/api-auth', () => ({
  requireUser: async () =>
    hoisted.user ? { user: hoisted.user, supabase: {} } : new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }),
}))
vi.mock('@/lib/admin', () => ({ getServiceClient: () => ({ auth: { admin: { updateUserById: hoisted.updateUserById } } }) }))
vi.mock('@/lib/sky/met-norway', () => ({
  fetchSkyWeather: async (lat: number, lon: number) => (hoisted.fetched.push([lat, lon]), { ...CLEAR_SKY, condition: 'Fair', temperatureC: 4 }),
}))

const sky = await import('../route')
const place = await import('../place/route')

const getSky = async (query: string) => (await sky.GET(new Request(`https://nativeintelligence.dev/api/account/sky${query}`))).json()
const put = (body: unknown) =>
  place.PUT(new Request('https://nativeintelligence.dev/api/account/sky/place', { method: 'PUT', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } }))

const LISBON = { name: 'Lisbon', country: 'PT', lat: 38.7, lon: -9.1 }

beforeEach(() => {
  hoisted.user = { id: 'user-1', user_metadata: {} }
  hoisted.fetched.length = 0
  hoisted.updateUserById.mockClear()
  hoisted.updateUserById.mockResolvedValue({ error: null })
})

describe('GET /api/account/sky: setting → device → time zone', () => {
  it("Automatic with the device's cell: New York's weather, said to be the device's, though the time zone is Toronto's", async () => {
    const body = await getSky('?tz=America/Toronto&lat=40.7&lon=-74.0')
    expect(body.location).toEqual({ lat: 40.7, lon: -74, city: 'New York' })
    expect(body.country).toBe('US')
    expect(body.source).toBe('device')
    expect(body.mode).toBe('auto')
    expect(hoisted.fetched).toEqual([[40.7, -74]])
  })

  it("Automatic without one (refused, never asked): the time zone's city", async () => {
    const body = await getSky('?tz=America/Toronto')
    expect(body.location.city).toBe('Toronto')
    expect(body.source).toBe('timezone')
  })

  it('a precise coordinate is refused: the time zone answers, and the position is used nowhere', async () => {
    const body = await getSky('?tz=America/Toronto&lat=40.712776&lon=-74.005974')
    expect(body.source).toBe('timezone')
    expect(hoisted.fetched).toEqual([[43.7, -79.4]])
  })

  it('a picked city wins over the device and the time zone', async () => {
    hoisted.user!.user_metadata = { sky_weather_place: { mode: 'city', city: LISBON } }
    const body = await getSky('?tz=America/Toronto&lat=40.7&lon=-74.0')
    expect(body.location).toEqual({ lat: 38.7, lon: -9.1, city: 'Lisbon' })
    expect(body.source).toBe('city')
    expect(body.mode).toBe('city')
  })

  it('Time zone only ignores the device', async () => {
    hoisted.user!.user_metadata = { sky_weather_place: { mode: 'timezone' } }
    const body = await getSky('?tz=America/Toronto&lat=40.7&lon=-74.0')
    expect(body.location.city).toBe('Toronto')
    expect(body.mode).toBe('timezone')
  })

  it('writes nothing to the account: the device cell is used for the answer only', async () => {
    await getSky('?tz=America/Toronto&lat=40.7&lon=-74.0')
    expect(hoisted.updateUserById).not.toHaveBeenCalled()
  })
})

describe('/api/account/sky/place', () => {
  it('reads Automatic when nothing is saved, and the saved setting otherwise', async () => {
    expect(await (await place.GET()).json()).toEqual({ setting: { mode: 'auto' } })
    hoisted.user!.user_metadata = { sky_weather_place: { mode: 'city', city: LISBON }, assistant_name: 'Mary' }
    expect(await (await place.GET()).json()).toEqual({ setting: { mode: 'city', city: LISBON } })
  })

  it('saves a city on the verified user as its rounded cell, touching only its own field', async () => {
    const res = await put({ setting: { mode: 'city', city: { name: 'Lisbon', country: 'pt', lat: 38.7223, lon: -9.1393 } } })
    expect(res.status).toBe(200)
    expect(hoisted.updateUserById).toHaveBeenCalledWith('user-1', { user_metadata: { sky_weather_place: { mode: 'city', city: LISBON } } })
    expect(await res.json()).toEqual({ setting: { mode: 'city', city: LISBON } })
  })

  it('saves Automatic and Time zone only', async () => {
    for (const mode of ['auto', 'timezone']) {
      expect((await put({ setting: { mode } })).status).toBe(200)
      expect(hoisted.updateUserById).toHaveBeenLastCalledWith('user-1', { user_metadata: { sky_weather_place: { mode } } })
    }
  })

  it('refuses anything else with a 400 and writes nothing', async () => {
    for (const body of [null, {}, { setting: { mode: 'gps' } }, { setting: { mode: 'city' } }, { setting: { mode: 'city', city: { name: 'X', lat: 99, lon: 0 } } }]) {
      expect((await put(body)).status, JSON.stringify(body)).toBe(400)
    }
    expect(hoisted.updateUserById).not.toHaveBeenCalled()
  })

  it('is a 500 when the account does not take it, and a 401 signed out', async () => {
    hoisted.updateUserById.mockResolvedValue({ error: { message: 'down' } })
    expect((await put({ setting: { mode: 'auto' } })).status).toBe(500)
    hoisted.user = null
    expect((await place.GET()).status).toBe(401)
    expect((await put({ setting: { mode: 'auto' } })).status).toBe(401)
  })
})
