/**
 * /api/account/sky/place — the person's "Weather location" (weather-place.ts):
 * Automatic, a city picked by hand, or the time zone only. Behind Settings →
 * Preferences → Weather location. Kept on the account
 * (`user_metadata.sky_weather_place`), so it follows them to every device;
 * GET /api/account/sky reads it from there on each reading.
 *
 *  • GET: `{ setting }`, Automatic when nothing (or not a setting) is saved.
 *  • PUT `{ setting }`: saved through the admin API keyed on the verified
 *    user, touching only that field (GoTrue merges `user_metadata` key by
 *    key). A picked city is stored as its name, country and ~11 km cell,
 *    rounded here whatever was sent. A device's own location is never sent
 *    here and never stored.
 */

import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { badRequest, serverError } from '@/lib/api-errors'
import { WEATHER_PLACE_FIELD, parseWeatherPlace, parseWeatherPlaceStrict } from '@/lib/sky/weather-place'

export const dynamic = 'force-dynamic'

export async function GET() {
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const metadata = (auth.user.user_metadata ?? {}) as Record<string, unknown>
  return NextResponse.json(
    { setting: parseWeatherPlace(metadata[WEATHER_PLACE_FIELD]) },
    { headers: { 'Cache-Control': 'private, no-store' } },
  )
}

export async function PUT(request: Request) {
  const auth = await requireUser()
  if (auth instanceof Response) return auth

  const body = (await request.json().catch(() => null)) as { setting?: unknown } | null
  const setting = parseWeatherPlaceStrict(body?.setting)
  if (!setting) return badRequest('setting must be { mode: "auto" }, { mode: "timezone" } or { mode: "city", city: { name, country, lat, lon } }')

  const { error } = await getServiceClient().auth.admin.updateUserById(auth.user.id, {
    user_metadata: { [WEATHER_PLACE_FIELD]: setting },
  })
  if (error) return serverError('Could not save the weather location', error.message)
  return NextResponse.json({ setting })
}
