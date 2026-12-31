/** What making a website from an old one needs (../make.ts): its words that were kept, its links, whose it is. */
import type { SupabaseClient } from '@supabase/supabase-js'
import type { SiteContent, SiteLink } from '../types'
import { oldLinks, oldWords } from './found'
import { dropOldPhotos, getOld, listPages, updateOld } from './store'

export interface OldFor {
  words: string
  links: SiteLink[]
  from: NonNullable<SiteContent['from']>
}
export async function oldFor(db: SupabaseClient, id: string | undefined): Promise<OldFor | null> {
  const old = id ? await getOld(db, id) : null
  if (!old?.found) return null
  const words = oldWords(old.found, await listPages(db, old.id))
  return { words: [old.found.name ? `The website is called ${old.found.name}.` : '', words].filter(Boolean).join('\n\n'), links: oldLinks(old.found), from: { id: old.id, host: old.host } }
}
/** A website was made from it: it is done, and the photos nobody took go. */
export async function oldUsed(db: SupabaseClient, id: string): Promise<void> {
  const old = await updateOld(db, id, { state: 'used' }, { states: ['found'] })
  if (old) await dropOldPhotos(db, old).catch((err: unknown) => console.warn('[sites] old photos not dropped:', err instanceof Error ? err.message : err))
}
