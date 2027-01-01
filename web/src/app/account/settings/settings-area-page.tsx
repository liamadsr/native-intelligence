'use client'

/** One of Settings' groups: its picture, name and line, and a card with a row per page (./settings-areas.ts). */
import { useContext, useEffect, useState } from 'react'
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar'
import { yourConnectors } from '@/lib/integrations/connector-directory'
import { useConnections } from '@/lib/integrations/use-connections'
import { SettingsShellContext } from './settings-context'
import type { SettingsArea, SettingsAreaId } from './settings-areas'
import { AREA_VALUES, readOnce, type PageValue } from './settings-values'
import { SettingsAnchor, SettingsLink } from './settings-parts'
import { AreaIcon } from './settings-shell'

function useValues(area: SettingsArea | undefined): Record<string, PageValue> {
  const cache = useContext(SettingsShellContext)?.values
  const id = area?.id
  const [read, setRead] = useState<{ id?: SettingsAreaId; values: Record<string, PageValue> }>({ values: {} })
  useEffect(() => {
    if (!id) return
    let live = true
    const get = readOnce()
    for (const [href, value] of Object.entries(AREA_VALUES[id] ?? {})) {
      value(get)
        .then((v) => {
          cache?.set(href, v)
          if (live) setRead((r) => ({ id, values: { ...(r.id === id ? r.values : {}), [href]: v } }))
        })
        // Not read: the row stays without its value.
        .catch(() => {})
    }
    return () => {
      live = false
    }
  }, [id, cache])
  const out: Record<string, PageValue> = {}
  for (const p of area?.pages ?? []) {
    const v = (read.id === id ? read.values[p.href] : undefined) ?? (cache?.get(p.href) as PageValue | undefined)
    if (v) out[p.href] = v
  }
  return out
}

/** The connectors' row: how many are connected, or how many need the person first. */
function useConnectorsValue(on: boolean): PageValue | undefined {
  const cache = useContext(SettingsShellContext)?.values
  const { groups, loading } = useConnections({ active: on })
  const waiting = groups.attention.length
  const all = yourConnectors(groups).length
  const value: PageValue | undefined = loading ? undefined : waiting ? { text: `${waiting} to connect again`, needsYou: true } : { text: all ? `${all} connected` : '' }
  const text = value?.text
  useEffect(() => {
    if (on && text !== undefined) cache?.set(CONNECTORS, { text, needsYou: waiting > 0 })
  }, [on, text, waiting, cache])
  return on ? (value ?? (cache?.get(CONNECTORS) as PageValue | undefined)) : undefined
}
const CONNECTORS = '/account/settings/connectors'

interface Me {
  name?: string | null
  email?: string | null
  avatar_url?: string | null
}

/** Who is signed in, for the first group's heading. */
function useMe(on: boolean): Me | null {
  const cache = useContext(SettingsShellContext)?.values
  const [me, setMe] = useState<Me | null>(null)
  useEffect(() => {
    if (!on) return
    let live = true
    fetch('/api/account/profile')
      .then(async (res) => {
        if (!res.ok) return
        const data = (await res.json()) as Me
        cache?.set('me', data)
        if (live) setMe(data)
      })
      .catch(() => {})
    return () => {
      live = false
    }
  }, [on, cache])
  return on ? (me ?? (cache?.get('me') as Me | undefined) ?? null) : null
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((w) => w[0])
    .join('')
    .toUpperCase()
    .slice(0, 2)

export function SettingsAreaPage({ id }: { id: SettingsAreaId }) {
  const ctx = useContext(SettingsShellContext)
  const area = ctx?.areas.find((a) => a.id === id)
  const read = useValues(area)
  const connectors = useConnectorsValue(id === 'apps')
  const values = connectors ? { ...read, [CONNECTORS]: connectors } : read
  const me = useMe(id === 'you')
  if (!area) return null
  const title = id === 'you' ? me?.name || me?.email || area.label : area.label
  const line = id === 'you' ? (me?.name ? me.email : '') : area.line

  return (
    <div className="st-col is-hero" data-settings-area-page={id}>
      <div className="st-hero" data-section={area.section}>
        {id === 'you' ? (
          <Avatar className="st-ava is-hero">
            <AvatarImage src={me?.avatar_url ?? undefined} alt="" />
            <AvatarFallback className="bg-transparent">{initials(me?.name || me?.email || '')}</AvatarFallback>
          </Avatar>
        ) : id === 'agent' ? (
          <span className="st-tile is-orb">
            <AreaIcon area={area} size={72} />
          </span>
        ) : (
          <span className="st-tile">
            <AreaIcon area={area} size={34} />
          </span>
        )}
        <h1>{title}</h1>
        {/* Its place is kept while the address loads. */}
        <p>{line || '\u00a0'}</p>
      </div>
      <div className="st-rows" data-section={area.section}>
        {area.pages.map((p) => (
          <SettingsLink key={p.href} href={p.href} label={p.label} icon={<p.icon aria-hidden />} value={values[p.href]?.text} needsYou={values[p.href]?.needsYou} />
        ))}
      </div>
      <p className="st-fb">
        Something missing or not working? <SettingsAnchor href="/account/settings/feedback">Send feedback</SettingsAnchor>
      </p>
    </div>
  )
}
