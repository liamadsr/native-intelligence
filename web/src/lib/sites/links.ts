/**
 * /w/<code>: the owner's draft on their phone without signing in, and a place
 * to add photos (they aren't kept when texted). A code opens one site for a
 * week, can't put anything online and can't change a word. Only its SHA-256
 * is kept.
 */
import { createHash, randomInt } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { appUrl } from '@/lib/app-url'
import { getSiteById } from './store'
import type { CustomerSite } from './types'

const LETTERS = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
/** 12 of 56 letters: about 70 bits, more than the design's four, because the link is the only lock. */
const LENGTH = 12
export const LINK_DAYS = 7

const hashOf = (code: string) => createHash('sha256').update(code).digest('hex')

export async function siteLink(db: SupabaseClient, site: Pick<CustomerSite, 'id'>, userId: string): Promise<string> {
  const code = Array.from({ length: LENGTH }, () => LETTERS[randomInt(LETTERS.length)]).join('')
  const { error } = await db.from('customer_site_link').insert({ code_hash: hashOf(code), site_id: site.id, created_by: userId, expires_at: new Date(Date.now() + LINK_DAYS * 86_400_000).toISOString() })
  if (error) throw new Error(`link not made: ${error.message}`)
  return `${appUrl()}/w/${code}`
}

export async function siteOfCode(db: SupabaseClient, code: string): Promise<CustomerSite | null> {
  if (!new RegExp(`^[A-Za-z0-9]{${LENGTH}}$`).test(code)) return null
  const { data, error } = await db.from('customer_site_link').select('site_id, expires_at').eq('code_hash', hashOf(code)).maybeSingle<{ site_id: string; expires_at: string }>()
  if (error) throw new Error(`link read failed: ${error.message}`)
  if (!data || Date.parse(data.expires_at) <= Date.now()) return null
  const site = await getSiteById(db, data.site_id)
  return site?.status === 'taken_down' ? null : site
}
