/**
 * A website's own alert to the owner about a booking that is on the calendar
 * here already: Leads has the booking itself, so its mail makes no second
 * lead. Matched on the booking's
 * reference and the website's own host, never on the subject. While the
 * website isn't connected, or only watches, its mail is read as any other's.
 * Imports nothing of the booking code or of Leads. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const LINE = /\bBooking reference:\s*([A-Za-z0-9_:.-]{1,100})\s*\(([a-z0-9.-]{1,253})\)/i

/** The booking a website's mail is about and that website's host, or null. Pure. */
export function alertReference(text: string | null | undefined): { reference: string; host: string } | null {
  const found = LINE.exec((text ?? '').slice(0, 20_000))
  return found ? { reference: found[1], host: bare(found[2]) } : null
}

const bare = (host: string) => host.toLowerCase().replace(/^www\./, '')

/** Does this website book into this workspace's calendar, and answer for its own bookings? Throws on a failed read: the mail is tried again. */
export async function websiteBooksHere(db: SupabaseClient, workspaceId: string, host: string): Promise<boolean> {
  const { data, error } = await db.from('website_connection').select('host, site').eq('workspace_id', workspaceId).eq('enabled', true).is('disconnected_at', null).limit(5)
  // Before migration 761 there is no such table, and no such website.
  if (error?.code === '42P01' || error?.code === 'PGRST205') return false
  if (error) throw new Error(`website_connection read failed: ${error.message}`)
  return ((data ?? []) as Array<{ host: string; site: { mode?: string } | null }>).some((c) => c.site?.mode === 'on' && bare(c.host) === host)
}
