/** Each way in, as Settings › Leads and the empty page show it: is it set up, and when it last brought someone. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { activeBusinessNumber } from '@/lib/customers/numbers'
import { formatLeadPhone } from './phone'
import { LEAD_SOURCES, type LeadSource, type LeadWays } from './types'

/**
 * Read as the person: their mailboxes, and the leads they can see. Forms and
 * booking links are the server's to read (660, 581): `db` is the service
 * client, fenced to the workspace the caller checked.
 */
export async function readLeadWays(personDb: SupabaseClient, db: SupabaseClient, workspaceId: string, userId: string): Promise<LeadWays> {
  const [mail, number, forms, links, phone, leads] = await Promise.all([
    personDb.from('connected_account').select('account_email').eq('user_id', userId).eq('capability', 'email').eq('is_enabled', true).order('is_primary', { ascending: false }).limit(5),
    activeBusinessNumber(personDb, workspaceId).catch(() => null),
    db.from('data_form').select('id').eq('workspace_id', workspaceId).eq('brings_work', true).eq('active', true).limit(1),
    db.from('booking_link').select('id').eq('workspace_id', workspaceId).limit(1),
    personDb.from('user_phone').select('phone_e164').eq('user_id', userId).not('verified_at', 'is', null).limit(1),
    Promise.all(LEAD_SOURCES.map((s) => personDb.from('lead').select('last_contact_at').eq('workspace_id', workspaceId).or(`source.eq.${s},later_sources.cs.{${s}}`).order('last_contact_at', { ascending: false }).limit(1))),
  ])
  const some = (r: { data: unknown }) => ((r.data as unknown[] | null) ?? []).length > 0
  const last = Object.fromEntries(LEAD_SOURCES.map((s, i) => [s, (leads[i].data as Array<{ last_contact_at: string }> | null)?.[0]?.last_contact_at ?? null])) as Record<LeadSource, string | null>
  const mine = (phone.data as Array<{ phone_e164: string }> | null)?.[0]?.phone_e164 ?? null
  return {
    mailbox: (mail.data as Array<{ account_email: string | null }> | null)?.[0]?.account_email ?? null,
    number: number ? formatLeadPhone(number.phone) : null,
    own_form: some(forms),
    booking_link: some(links),
    my_phone: mine ? formatLeadPhone(mine) : null,
    last,
  }
}
