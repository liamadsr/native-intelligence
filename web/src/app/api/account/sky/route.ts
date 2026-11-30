/**
 * GET /api/account/sky — where the person's weather is for, its country (for
 * the temperature unit) and the weather there, for the Sky background and the
 * empty chat's conditions line. Not a model call. Weather failures degrade to
 * the clear-sky default, never an error.
 *
 * The place, in order (weather-place.ts chooseWeatherPlace):
 *  1. the city picked in Settings → Preferences → Weather location
 *     (`user_metadata.sky_weather_place`);
 *  2. in Automatic, this device's ~11 km cell (`?lat=40.7&lon=-74.0`), which
 *     the client sends only rounded, and which is refused here when it isn't
 *     (more than one decimal): it is used for this answer and never stored;
 *  3. the principal city of the client's IANA time zone (`?tz=America/Toronto`),
 *     marked `approximate`.
 * Without any of them, location is null and the client places the sun from
 * its own UTC offset.
 *
 * `source` says which one answered and `mode` what the setting is, so the
 * client can say where the weather is for and offer "Use my location".
 */

import { NextResponse } from 'next/server'
import { requireUser } from '@/lib/api-auth'
import { fetchSkyWeather } from '@/lib/sky/met-norway'
import { CLEAR_SKY } from '@/lib/sky/weather'
import { WEATHER_PLACE_FIELD, chooseWeatherPlace, parseDeviceCell, parseWeatherPlace } from '@/lib/sky/weather-place'

export const dynamic = 'force-dynamic'

export async function GET(request: Request) {
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { user } = auth

  const search = new URL(request.url).searchParams
  const setting = parseWeatherPlace((user.user_metadata as Record<string, unknown> | undefined)?.[WEATHER_PLACE_FIELD])
  const { location, country, source } = chooseWeatherPlace({ setting, device: parseDeviceCell(search), tz: search.get('tz') })
  const weather = location ? await fetchSkyWeather(location.lat, location.lon) : CLEAR_SKY

  return NextResponse.json(
    { location, country, weather, fetchedAt: new Date().toISOString(), source, mode: setting.mode },
    { headers: { 'Cache-Control': 'private, max-age=900' } },
  )
}
