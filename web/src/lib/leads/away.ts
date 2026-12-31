/**
 * A workspace nobody uses still catches everyone who gets in touch. What
 * stops after 14 days is only what costs something: reading new mail with a
 * model, and writing replies. The person is told once, by text.
 *
 * "Uses" is a little more than the app's own dormancy rule (workspaceDormancy
 * in src/lib/inngest/flow-functions.ts: a capture, an action, a chat message,
 * a reviewed draft), which other jobs share and this leaves alone: for Leads,
 * having the app open and answering one of its texts count too.
 */
import type { SupabaseClient } from '@supabase/supabase-js'
import { textPerson } from '@/lib/chat/text-turn-server'
import { readMemberTimeZone } from '@/lib/agent-events/member-time-zone'
import { readLeadSettings } from './store'
import { withinLeadHours } from './hours'
import type { LeadSource } from './types'

export const AWAY_DAYS = 14
const AWAY_MS = AWAY_DAYS * 86_400_000

export interface AwayDeps {
  dormancy?: (db: SupabaseClient, workspaceId: string) => Promise<'dormant' | 'active' | 'unknown'>
  text?: typeof textPerson
  timeZone?: (db: SupabaseClient, person: { workspaceId: string; userId: string }) => Promise<string>
  now?: Date
}

/** Nobody used the workspace for 14 days. A read that fails counts as in use: nothing is ever stopped on a guess. */
export async function leadsAway(db: SupabaseClient, workspaceId: string, deps: AwayDeps = {}): Promise<boolean> {
  const dormancy = deps.dormancy ?? (async (d: SupabaseClient, ws: string) => (await import('@/lib/inngest/flow-functions')).workspaceDormancy(d as never, ws))
  if ((await dormancy(db, workspaceId)) !== 'dormant') return false
  const since = new Date((deps.now?.getTime() ?? Date.now()) - AWAY_MS).toISOString()
  const { data: used, error } = await db.from('lead_workspace').select('last_used_at').eq('workspace_id', workspaceId).maybeSingle()
  if (error) return false
  const last = (used as { last_used_at: string | null } | null)?.last_used_at
  if (last && Date.parse(last) >= Date.parse(since)) return false
  const { data: members, error: memberError } = await db.from('member').select('user_id').eq('workspace_id', workspaceId)
  if (memberError) return false
  const ids = ((members ?? []) as Array<{ user_id: string | null }>).map((m) => m.user_id).filter((id): id is string => !!id)
  if (!ids.length) return true
  const { data: open, error: openError } = await db.from('user_presence').select('user_id').in('user_id', ids).gte('active_at', since).limit(1)
  if (openError) return false
  return !((open as unknown[] | null) ?? []).length
}

/** Failures of the moment: the text is tried again. Any other (no phone, opted out) is final. */
export const TRY_AGAIN: ReadonlySet<string> = new Set(['lookup_failed', 'network', 'not_configured'])

const COUNTED: ReadonlyArray<[LeadSource, string, string]> = [
  ['form', 'website enquiry', 'website enquiries'],
  ['booking', 'booking', 'bookings'],
  ['text', 'text', 'texts'],
  ['phone', 'call', 'calls'],
  ['email', 'email', 'emails'],
]

/** The one text about being away. Pure. */
export function awayText(since: ReadonlyArray<{ source: LeadSource }>): string {
  const counts = COUNTED.map(([source, one, many]) => [since.filter((l) => l.source === source).length, one, many] as const).filter(([n]) => n > 0)
  const total = counts.reduce((n, [c]) => n + c, 0)
  const said = counts.map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
  const list = said.length > 1 ? `${said.slice(0, -1).join(', ')} and ${said.at(-1)}` : said[0]
  return [
    'You haven’t opened Native Intelligence or answered here in two weeks, so I’ve stopped reading your email and writing replies. I’m still catching everyone who gets in touch.',
    list ? `Since then: ${list}. ${total === 1 ? 'It’s' : 'They’re all'} on Leads.` : null,
    'Text me anything, or open the app, and I’ll write answers again. Reply STOP to opt out.',
  ].filter(Boolean).join(' ')
}

/**
 * Says it once per absence, inside the person's hours, to a workspace that has
 * leads. Claimed before it is sent; a send that fails for now is tried again.
 */
export async function tellAwayOnce(db: SupabaseClient, person: { workspaceId: string; userId: string }, deps: AwayDeps = {}): Promise<boolean> {
  const now = deps.now ?? new Date()
  const settings = await readLeadSettings(db, person.workspaceId)
  if (!settings.text_me) return false
  const { data: leads } = await db.from('lead').select('source, opened_at').eq('workspace_id', person.workspaceId).order('opened_at', { ascending: false }).limit(200)
  const rows = (leads ?? []) as Array<{ source: LeadSource; opened_at: string }>
  if (!rows.length) return false
  const zone = await (deps.timeZone ?? (async (d, who) => (await readMemberTimeZone(d, who)).timeZone))(db, person)
  if (!withinLeadHours(settings, zone, now)) return false

  const stamp = now.toISOString()
  await db.from('lead_workspace').upsert({ workspace_id: person.workspaceId }, { onConflict: 'workspace_id', ignoreDuplicates: true })
  const { data: claimed, error } = await db.from('lead_workspace').update({ away_told_at: stamp, updated_at: stamp }).eq('workspace_id', person.workspaceId).is('away_told_at', null).select('workspace_id')
  if (error) throw new Error(error.message)
  if (!((claimed as unknown[] | null) ?? []).length) return false
  const since = rows.filter((l) => Date.parse(l.opened_at) >= now.getTime() - AWAY_MS)
  const sent = await (deps.text ?? textPerson)(db, { userId: person.userId, workspaceId: person.workspaceId, body: awayText(since), kind: 'away' })
  if (!sent.sent && TRY_AGAIN.has(sent.reason)) {
    await db.from('lead_workspace').update({ away_told_at: null }).eq('workspace_id', person.workspaceId).eq('away_told_at', stamp)
  }
  return sent.sent
}

/** Back in use: the next absence gets its own text. */
export async function backFromAway(db: SupabaseClient, workspaceId: string): Promise<void> {
  const { error } = await db.from('lead_workspace').update({ away_told_at: null }).eq('workspace_id', workspaceId).not('away_told_at', 'is', null)
  if (error) console.error('[leads] away mark not cleared:', error.message)
}
