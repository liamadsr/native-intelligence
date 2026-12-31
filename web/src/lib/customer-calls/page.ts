/** Settings › Calls as it is shown: the rules, the numbers, and the week so far. Server only; the caller was checked. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { isProductionEnvironment } from '@/lib/app-env'
import { callerDisplayName } from '@/lib/calls/caller'
import { liveApiKey } from '@/lib/calls/live-api'
import { firstName } from '@/lib/calls/live-session'
import { activeBusinessNumber } from '@/lib/customers/numbers'
import { bookingSetup } from '@/lib/customers/slots'
import { businessName, businessOwnerUserId } from '@/lib/customers/store'
import { getCalendarProvider } from '@/lib/integrations/calendar'
import { agentNumberForUser } from '@/lib/sms/agent-number'
import { linkedPhoneForUser } from '@/lib/sms/store'
import { twilioConfig, twilioPhoneNumber } from '@/lib/twilio/config'
import { customerGreeting } from './session'
import { minutesUsed, monthStart, readCallSettings } from './store'
import { DEFAULT_CALL_HOURS, prettyPhone, type CallDetails, type CallsPage, type LiveCall } from './types'
import { voiceRoute } from './voice'

const WEEK_MS = 7 * 86_400_000
/** A code read out longer ago than this is old news. */
const CODE_MS = 15 * 60_000

export async function readCallsPage(db: SupabaseClient, input: { workspaceId: string; userId: string; canEdit: boolean }, now = Date.now()): Promise<CallsPage> {
  const { workspaceId } = input
  const owner = (await businessOwnerUserId(db, workspaceId)) ?? input.userId
  const [settings, name, setup, number, agent, phone, ownerName, provider] = await Promise.all([
    readCallSettings(db, workspaceId),
    businessName(db, workspaceId),
    bookingSetup(db, { workspaceId, ownerUserId: owner }),
    activeBusinessNumber(db, workspaceId),
    agentNumberForUser(db, input.userId).catch(() => null),
    linkedPhoneForUser(db, input.userId).catch(() => null),
    callerDisplayName(db, { userId: owner, workspaceId }),
    getCalendarProvider(owner).catch(() => null),
  ])
  const since = new Date(now - WEEK_MS).toISOString()
  const [week, used, last, code] = await Promise.all([
    db.from('customer_call').select('outcome').eq('workspace_id', workspaceId).eq('kind', 'customer').gte('started_at', since).limit(1000),
    minutesUsed(db, workspaceId, monthStart(now, setup.timeZone)),
    db.from('customer_call').select('started_at').eq('workspace_id', workspaceId).eq('kind', 'customer').order('started_at', { ascending: false }).limit(1).maybeSingle<{ started_at: string }>(),
    db.from('customer_call').select('ended_at, details').eq('workspace_id', workspaceId).eq('kind', 'code').eq('state', 'ended').gte('ended_at', new Date(now - CODE_MS).toISOString()).order('ended_at', { ascending: false }).limit(1).maybeSingle<{ ended_at: string; details: CallDetails }>(),
  ])
  for (const r of [week, last, code]) if (r.error) throw new Error(r.error.message)
  const outcomes = ((week.data ?? []) as Array<{ outcome: string | null }>).map((r) => r.outcome)
  const count = (...of: string[]) => outcomes.filter((o) => o && of.includes(o)).length
  const { rules } = setup
  // Never set up: what the design starts with, saved with the first answer.
  const h = setup.profile ? rules : DEFAULT_CALL_HOURS
  const hours = { days: [...h.bookingDays], start: h.bookingStart.slice(0, 5), end: h.bookingEnd.slice(0, 5), slot_minutes: h.slotMinutes, lead_hours: h.leadHours, horizon_days: h.horizonDays, kind: rules.bookingKind }
  return {
    settings,
    can_edit: input.canEdit,
    business_name: name,
    owner_first_name: firstName(ownerName),
    hours,
    answering_number: number?.phone ?? null,
    can_get_number: input.canEdit && !number && isProductionEnvironment() && twilioConfig() !== null,
    agent_number: agent?.phone ?? (phone && phone.line !== 'business' ? twilioPhoneNumber() : null),
    phone_linked: !!phone && !phone.optedOut,
    calendar: { connected: provider === 'google' || provider === 'microsoft', label: provider === 'google' ? 'Google Calendar' : provider === 'microsoft' ? 'Outlook' : null },
    greeting: customerGreeting(name, settings.first_words),
    ready: voiceRoute() !== null,
    can_try: liveApiKey() !== null,
    week: { calls: outcomes.length, booked: count('booked', 'changed'), left: count('left', 'question', 'message', 'silent', 'hung_up'), sales: count('sales') },
    minutes_used: used,
    last_customer_call_at: last.data?.started_at ?? null,
    code: input.canEdit && code.data?.details?.message ? { code: code.data.details.message, at: code.data.ended_at } : null,
  }
}

/** Calls on the line now that the person may see. */
export async function liveCalls(personDb: SupabaseClient, workspaceId: string, now = Date.now()): Promise<LiveCall[]> {
  const { data, error } = await personDb
    .from('customer_call')
    .select('id, contact_id, caller_phone, started_at, turns, details')
    .eq('workspace_id', workspaceId)
    .eq('kind', 'customer')
    .eq('state', 'live')
    .gte('started_at', new Date(now - 15 * 60_000).toISOString())
    .order('started_at', { ascending: false })
    .limit(5)
  if (error) throw new Error(error.message)
  return ((data ?? []) as Array<{ id: string; contact_id: string | null; caller_phone: string | null; started_at: string; turns: LiveCall['turns']; details: CallDetails | null }>).map((r) => ({
    id: r.id,
    contact_id: r.contact_id,
    caller: r.details?.name ?? (prettyPhone(r.caller_phone) || 'someone'),
    started_at: r.started_at,
    turns: Array.isArray(r.turns) ? r.turns : [],
  }))
}
