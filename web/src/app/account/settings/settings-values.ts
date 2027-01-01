/**
 * What each page's row in a group says it is set to now ("3 connected",
 * "Dark"). Read from the same routes the pages themselves read, once per group
 * shown; a read that fails leaves its row without a value. `needsYou`: the
 * person has to do something there.
 */
import type { AiJobsResponse } from '@/lib/ai/jobs/api-types'
import type { CallsPage } from '@/lib/customer-calls/types'
import type { MemoryLine } from '@/lib/packs/memory-types'
import { FEATURE_LIST, DEFAULT_EDITION_ID, isEditionId, type FeatureOverrides } from '@/lib/editions'
import { effectiveFeatureSet } from '@/lib/editions/use-feature-toggle'
import { desktopOS } from '@/lib/platform'
import { noWaysIn, type LeadWays } from '@/lib/leads/types'
import type { SettingsAreaId, SettingsHref } from './settings-areas'
import { mainAgentModelText } from './models/main-agent-model-row'

export interface PageValue {
  text: string
  needsYou?: boolean
}

type Get = <T>(url: string) => Promise<T>
type Value = (get: Get) => Promise<PageValue>

/** One route, read once however many rows ask for it. */
export function readOnce(): Get {
  const reads = new Map<string, Promise<unknown>>()
  return <T,>(url: string) => {
    let read = reads.get(url)
    if (!read) {
      read = fetch(url, { cache: 'no-store' }).then((res) => {
        if (!res.ok) throw new Error(`${url}: ${res.status}`)
        return res.json()
      })
      reads.set(url, read)
    }
    return read as Promise<T>
  }
}

const NONE: PageValue = { text: '' }
const count = (n: number, one: string, many = `${one}s`): PageValue => (n > 0 ? { text: `${n} ${n === 1 ? one : many}` } : NONE)
const number = (n: number): PageValue => (n > 0 ? { text: String(n) } : NONE)
const list = <T,>(v: T[] | undefined | null): T[] => (Array.isArray(v) ? v : [])

/** The theme in use, in words. Pure but for the device's name. */
export function themeText(stored: string | null, os: ReturnType<typeof desktopOS>): string {
  if (stored === 'light') return 'Light'
  if (stored === 'dark') return 'Dark'
  return os === 'macos' ? 'Follows your Mac' : os === 'windows' ? 'Follows your PC' : 'Follows your device'
}

/** How many ways in a lead has. Pure. */
export function leadWaysText(ways: LeadWays): string {
  if (noWaysIn(ways)) return ''
  const n = [ways.mailbox, ways.number, ways.own_form, ways.booking_link].filter(Boolean).length
  return n > 0 ? `${n} ${n === 1 ? 'way' : 'ways'} in` : ''
}

/** Whether the agent answers customers' calls; nothing until it is set up. Pure. */
export function callsText({ settings: s, ready, minutes_used }: Pick<CallsPage, 'settings' | 'ready' | 'minutes_used'>): PageValue {
  if (!s.forwarding) return NONE
  if (!s.on) return { text: 'Off' }
  return ready && minutes_used < s.minutes_per_month ? { text: 'Answering' } : { text: 'Not answering', needsYou: true }
}

interface WorkspaceRead {
  workspace?: { name?: string }
  members?: unknown[]
  invites?: unknown[]
}

export const AREA_VALUES: Partial<Record<SettingsAreaId, Partial<Record<SettingsHref, Value>>>> = {
  you: {
    '/account/settings/profile': async (get) => ({ text: (await get<{ name?: string }>('/api/account/profile')).name ?? '' }),
    '/account/settings/preferences': async () => ({ text: themeText(localStorage.getItem('theme'), desktopOS()) }),
    '/account/settings/snippets': async (get) => number(list((await get<{ snippets?: unknown[] }>('/api/account/snippets')).snippets).length),
  },
  agent: {
    '/account/settings/name-and-model': async (get) => ({ text: mainAgentModelText(await get<AiJobsResponse>('/api/account/ai-jobs')) ?? '' }),
    '/account/settings/memory': async (get) => count(list((await get<{ lines?: MemoryLine[] }>('/api/account/memory')).lines).length, 'thing'),
    '/account/settings/meetings': async (get) => {
      const { attendances } = await get<{ attendances?: { status?: string }[] }>('/api/account/meeting-agent')
      return list(attendances).some((a) => a.status === 'in_meeting') ? { text: 'In one now' } : NONE
    },
  },
  apps: {
    '/account/settings/import': async (get) => {
      const ready = list((await get<{ imports?: { status?: string }[] }>('/api/account/imports')).imports).filter((i) => i.status === 'staged').length
      return ready ? { text: `${ready} ready`, needsYou: true } : NONE
    },
    '/account/settings/mcp': async (get) => {
      const clients = list((await get<{ clients?: { is_expired?: boolean }[] }>('/api/mcp/oauth/clients')).clients)
      const expired = clients.filter((c) => c.is_expired).length
      return expired ? { text: `${expired} to sign in again`, needsYou: true } : clients.length ? { text: `${clients.length} connected` } : NONE
    },
  },
  talking: {
    '/account/settings/vocabulary': async (get) => count(list((await get<{ terms?: unknown[] }>('/api/account/vocabulary')).terms).length, 'word'),
    '/account/settings/phone': async (get) => ({ text: (await get<{ phone?: { masked?: string } | null }>('/api/account/phone')).phone?.masked ?? '' }),
  },
  customers: {
    '/account/settings/leads': async (get) => {
      const { ways } = await get<{ ways?: LeadWays | null }>('/api/account/leads/settings')
      return ways ? { text: leadWaysText(ways) } : NONE
    },
    '/account/settings/calls': async (get) => callsText(await get<CallsPage>('/api/account/calls')),
  },
  computers: {
    '/account/settings/environments': async (get) => {
      const macs = list((await get<{ environments?: { kind?: string; online?: boolean }[] }>('/api/account/environments')).environments).filter((e) => e.kind === 'mac' && e.online).length
      return macs ? { text: `${macs} ${macs === 1 ? 'Mac' : 'Macs'} online` } : NONE
    },
    '/account/settings/devices': async (get) => number(list((await get<{ tokens?: unknown[] }>('/api/account/device-tokens')).tokens).length),
  },
  workspace: {
    '/account/settings/workspace': async (get) => ({ text: (await get<WorkspaceRead>('/api/account/workspace')).workspace?.name ?? '' }),
    '/account/settings/people': async (get) => {
      const { members, invites } = await get<WorkspaceRead>('/api/account/workspace')
      const invited = list(invites).length
      return { text: `${list(members).length}${invited ? `, and ${invited} invited` : ''}` }
    },
    '/account/settings/features': async (get) => {
      const { edition, overrides } = await get<{ edition?: unknown; overrides?: FeatureOverrides }>('/api/account/workspace/features')
      const on = effectiveFeatureSet(isEditionId(edition) ? edition : DEFAULT_EDITION_ID, overrides ?? {})
      return { text: `${FEATURE_LIST.filter((f) => !f.locked && on.has(f.id)).length} on` }
    },
    '/account/settings/labels': async (get) => number(list((await get<{ labels?: unknown[] }>('/api/account/labels')).labels).length),
    '/account/settings/custom-fields': async (get) => number(list((await get<{ fields?: unknown[] }>('/api/account/custom-fields')).fields).length),
    '/account/settings/billing': async (get) => ({ text: (await get<{ plan?: { display_name?: string } }>('/api/billing/status')).plan?.display_name ?? '' }),
  },
}
