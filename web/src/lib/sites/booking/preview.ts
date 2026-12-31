/** The Book page as the app shows it before it is online: the visitors' own page, with the real open times read now. Server only. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { bookShell, type RenderPlace } from '../render'
import { withOwner } from '../store'
import { BOOK_BUTTON, type CustomerSite, type SiteContent } from '../types'
import { offeredNow } from './offer'
import { timesPage } from './page'
import { inShell } from './shell'
import { readerOf, weekOf, type TimesDeps } from './times'

export async function bookPreview(db: SupabaseClient, seen: CustomerSite, given: SiteContent, place: RenderPlace, deps: Pick<TimesDeps, 'now' | 'readTimes'> = {}): Promise<string | null> {
  // Before it is on, the page as it would ask for days: what an owner without a calendar is shown.
  const content: SiteContent = given.booking ? given : { ...given, booking: { links: [], button: BOOK_BUTTON } }
  const shell = bookShell(content, place)
  if (!shell || !content.booking) return null
  const now = (deps.now ?? Date.now)()
  const offered = await offeredNow(db, await withOwner(db, seen), content.booking)
  // Nobody is told anything from here: only the page people see does that.
  const times = await weekOf(offered, {}, { now, read: readerOf(db, deps, now) })
  // Drawn with a time picked, so the owner sees the form too.
  const at = times.answer === 'ok' ? times.days.find((d) => d.starts.length)?.starts[0] : undefined
  return inShell(shell, timesPage(shell, times, { at }, { preview: true }) ?? '')
}
