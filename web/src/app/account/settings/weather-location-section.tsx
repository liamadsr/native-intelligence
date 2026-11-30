'use client'

/**
 * Settings → Preferences → Weather location: where the sky and the empty
 * chat's conditions line read the weather for (lib/sky/weather-place.ts).
 *
 *  - Automatic (the default): this device's location when allowed, else the
 *    time zone's city. Shows which one is in use, with "Use my location" when
 *    this device was never asked.
 *  - A city: picked from an offline list (lib/sky/cities.ts), saved as its
 *    name and its ~11 km cell.
 *  - Time zone only: never asks for the location.
 *
 * Read and saved through /api/account/sky/place, on the account, so it
 * follows the person to every device (in line with the other account
 * settings: one save at a time). A save tells the sky store at once
 * (skyPlaceChanged), which drops the old place's reading and fetches anew.
 * The section runs the sky feed while it's open, so what it says in use is
 * the live answer.
 */
import { useCallback, useEffect, useState } from 'react'
import { Check, ChevronDown, MapPin, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { oneAtATime } from '@/lib/account-setting'
import { searchCities, type City } from '@/lib/sky/cities'
import { askForDeviceLocation, skyPlaceChanged, startSkyFeed, useSkyState } from '@/lib/sky/sky-state'
import { parseWeatherPlace, type WeatherPlaceMode, type WeatherPlaceSetting } from '@/lib/sky/weather-place'

export const WEATHER_PLACE_URL = '/api/account/sky/place'

const MODES: Array<{ id: WeatherPlaceMode; label: string; description: string }> = [
  { id: 'auto', label: 'Automatic', description: 'This device’s location when you allow it, otherwise your time zone’s city' },
  { id: 'city', label: 'A city', description: 'Always the weather in a city you pick' },
  { id: 'timezone', label: 'Time zone only', description: 'Your time zone’s main city; never asks for your location' },
]

const modeLabel = (mode: WeatherPlaceMode) => MODES.find((m) => m.id === mode)?.label ?? 'Automatic'

const cityLabel = (c: { name: string; country: string | null }) => (c.country ? `${c.name}, ${c.country}` : c.name)

export function WeatherLocationSection() {
  const sky = useSkyState()
  const [setting, setSetting] = useState<WeatherPlaceSetting | null>(null)
  const [loadFailed, setLoadFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // "A city" chosen but no city picked yet: the search shows, nothing is saved.
  const [picking, setPicking] = useState(false)
  const [query, setQuery] = useState('')
  const [asking, setAsking] = useState(false)

  // The live answer, while this page is open (ref-counted with the app's own feed).
  useEffect(() => startSkyFeed(), [])

  useEffect(() => {
    let live = true
    fetch(WEATHER_PLACE_URL, { cache: 'no-store' })
      .then(async (res) => {
        if (!res.ok) throw new Error(String(res.status))
        const body = (await res.json()) as { setting?: unknown }
        if (live) setSetting(parseWeatherPlace(body.setting))
      })
      .catch(() => {
        if (live) setLoadFailed(true)
      })
    return () => {
      live = false
    }
  }, [])

  const save = useCallback(
    async (next: WeatherPlaceSetting) => {
      const before = setting
      setSetting(next)
      setPicking(false)
      setQuery('')
      setSaving(true)
      setError(null)
      try {
        const res = await oneAtATime(() =>
          fetch(WEATHER_PLACE_URL, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ setting: next }),
          }),
        )
        if (!res.ok) throw new Error(String(res.status))
        skyPlaceChanged(next.mode)
      } catch {
        setSetting(before)
        setError('Couldn’t save the weather location. The sky keeps the one it had.')
      } finally {
        setSaving(false)
      }
    },
    [setting],
  )

  const chooseMode = useCallback(
    (mode: WeatherPlaceMode) => {
      setOpen(false)
      if (!setting) return
      if (mode === 'city') {
        // Saved once a city is picked.
        setPicking(true)
        return
      }
      setPicking(false)
      if (mode !== setting.mode) void save({ mode } as WeatherPlaceSetting)
    },
    [setting, save],
  )

  const pickCity = useCallback(
    (city: City) => void save({ mode: 'city', city: { name: city.name, country: city.country, lat: city.lat, lon: city.lon } }),
    [save],
  )

  const askLocation = useCallback(async () => {
    setAsking(true)
    try {
      await askForDeviceLocation()
    } finally {
      setAsking(false)
    }
  }, [])

  const shownMode: WeatherPlaceMode | null = picking ? 'city' : (setting?.mode ?? null)
  const results = picking || shownMode === 'city' ? searchCities(query) : []
  const live = sky.fetchedAt !== null && sky.mode === setting?.mode

  let status: React.ReactNode = null
  if (setting?.mode === 'city' && !picking) {
    status = <>Weather for {cityLabel(setting.city)}.</>
  } else if (setting?.mode === 'timezone') {
    status = live && sky.city ? <>Weather for {sky.city}, your time zone’s city.</> : null
  } else if (setting?.mode === 'auto' && live) {
    if (sky.source === 'device') {
      status = <>Using this device’s location{sky.city ? <> ({sky.city})</> : null}, to about 11 km.</>
    } else if (sky.city) {
      status = (
        <>
          Using your time zone’s city ({sky.city}).
          {sky.deviceStatus === 'prompt' && (
            <>
              {' '}
              <button
                type="button"
                onClick={askLocation}
                disabled={asking}
                className="font-medium text-foreground underline decoration-foreground/30 underline-offset-2 hover:decoration-foreground/60 disabled:opacity-60"
              >
                {asking ? 'Finding you…' : 'Use my location'}
              </button>
            </>
          )}
          {sky.deviceStatus === 'denied' && <> Location access is off for this app.</>}
        </>
      )
    }
  }

  return (
    <div id="weather-location" data-testid="weather-location-section" className="scroll-mt-6">
      <h3 className="mb-3 text-sm font-medium text-muted-foreground">Weather</h3>
      <div className="rounded-xl border border-border bg-card">
        <div className="flex items-center justify-between gap-6 px-5 py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-muted">
              <MapPin className="h-4.5 w-4.5 text-muted-foreground" />
            </div>
            <div className="min-w-0">
              <p id="weather-location-label" className="text-sm font-medium">
                Weather location
              </p>
              <p className="text-[13px] text-muted-foreground">
                Where the sky and the chat’s weather line are for. Only an area of about 11 km is used; your exact
                position stays on this device.
              </p>
            </div>
          </div>
          <Popover open={open} onOpenChange={setOpen}>
            <div className="relative shrink-0">
              <PopoverTrigger asChild>
                <button
                  type="button"
                  aria-haspopup="listbox"
                  aria-expanded={open}
                  aria-labelledby="weather-location-label weather-location-value"
                  disabled={!setting || saving}
                  className="flex w-48 items-center justify-between gap-2 rounded-lg border border-border bg-background px-3 py-2 text-sm transition-colors hover:bg-muted/50 disabled:cursor-not-allowed disabled:opacity-60"
                >
                  <span id="weather-location-value" className="truncate">
                    {shownMode ? modeLabel(shownMode) : loadFailed ? 'Unavailable' : 'Loading…'}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                </button>
              </PopoverTrigger>
              <PopoverContent
                role="listbox"
                aria-labelledby="weather-location-label"
                align="end"
                className="w-80 rounded-3xl border border-border bg-popover p-2 shadow-md"
              >
                {MODES.map((m) => {
                  const selected = m.id === shownMode
                  return (
                    <button
                      key={m.id}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      onClick={() => chooseMode(m.id)}
                      className={cn(
                        'flex w-full items-start gap-2 rounded-2xl px-2.5 py-2 text-left transition-colors',
                        selected ? 'bg-accent text-accent-foreground' : 'hover:bg-muted/50',
                      )}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-medium">{m.label}</span>
                        <span className="block text-xs text-muted-foreground">{m.description}</span>
                      </span>
                      {selected ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" /> : <span className="h-3.5 w-3.5 shrink-0" />}
                    </button>
                  )
                })}
              </PopoverContent>
            </div>
          </Popover>
        </div>

        {shownMode === 'city' && (
          <div className="-mt-1 px-5 pb-4">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={setting?.mode === 'city' && !picking ? `Change city (now ${setting.city.name})` : 'Search for a city'}
                aria-label="Search for a city"
                autoFocus={picking}
                disabled={saving}
                className="w-full rounded-lg border border-border bg-background py-2 pl-8 pr-3 text-sm outline-none placeholder:text-muted-foreground focus-visible:ring-1 focus-visible:ring-ring"
              />
            </div>
            {results.length > 0 && (
              <ul role="listbox" aria-label="Cities" className="mt-2 max-h-64 overflow-y-auto rounded-lg border border-border">
                {results.map((c) => (
                  <li key={`${c.name}|${c.country}|${c.lat}|${c.lon}`}>
                    <button
                      type="button"
                      role="option"
                      aria-selected={false}
                      onClick={() => pickCity(c)}
                      className="flex w-full items-center justify-between px-3 py-2 text-left text-sm hover:bg-muted/50"
                    >
                      <span>{c.name}</span>
                      <span className="text-xs text-muted-foreground">{c.country}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
            {query.trim().length >= 2 && results.length === 0 && (
              <p className="mt-2 text-xs text-muted-foreground">No city by that name in the list. Try a larger city nearby.</p>
            )}
          </div>
        )}

        {error ? (
          <p role="alert" className="-mt-2 px-5 pb-4 text-xs text-destructive">
            {error}
          </p>
        ) : status ? (
          <p data-testid="weather-location-status" className="-mt-2 px-5 pb-4 text-xs text-muted-foreground">
            {status}
          </p>
        ) : null}
      </div>
    </div>
  )
}
