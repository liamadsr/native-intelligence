/**
 * A website's own alert to the owner about a booking that is on the calendar
 * here already: Leads has the booking itself, so its mail makes no second
 * lead. Matched on the booking's reference, never on the subject. While the
 * website isn't connected, or only watches, its mail is read as any other's.
 * Imports nothing of the booking code or of Leads. Server only.
 */
import type { SupabaseClient } from '@supabase/supabase-js'

const LINE = /\bBooking reference:\s*([A-Za-z0-9_:.-]{1,100})/

/** The booking a website's mail is about, or null. Pure. */
export function alertReference(text: string | null | undefined): string | null {
  return LINE.exec((text ?? '').slice(0, 20_000))?.[1].replace(/[.:]+$/, '') || null
}

/** Does a website that books into this workspace's calendar answer for its own bookings? Throws on a failed read: the mail is tried again. */
export async function websiteBooksHere(db: SupabaseClient, workspaceId: string): Promise<boolean> {
  const { data, error } = await db.from('website_connection').select('site').eq('workspace_id', workspaceId).eq('enabled', true).is('disconnected_at', null).limit(5)
  // Before migration 761 there is no such table, and no such website.
  if (error?.code === '42P01' || error?.code === 'PGRST205') return false
  if (error) throw new Error(`website_connection read failed: ${error.message}`)
  return ((data ?? []) as Array<{ site: { mode?: string } | null }>).some((c) => c.site?.mode === 'on')
}
