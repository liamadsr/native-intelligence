/** Every press about an address of their own, from the Website page. */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import type { CustomerSite } from '../types'
import { checkOwn, connectOwn, removeOwn, setLink, type Did } from './address'
import { getDomainOf } from './store'
import type { DomainAction } from './types'

export const DomainActionBody = z.discriminatedUnion('do', [
  z.object({ do: z.literal('connect'), address: z.string().min(1).max(300) }),
  z.object({ do: z.enum(['check', 'remove']) }),
  z.object({ do: z.literal('link'), from: z.string().min(1).max(700), to: z.string().max(60).nullable() }),
])

export async function actOnOwn(db: SupabaseClient, site: CustomerSite, userId: string, action: DomainAction): Promise<Did> {
  if (action.do === 'connect') return connectOwn(db, site, { address: action.address, userId })
  const domain = await getDomainOf(db, site.id)
  if (!domain) return { ok: false, error: 'That changed just now. Load the page again.' }
  if (action.do === 'check') return checkOwn(db, site, domain)
  if (action.do === 'remove') return removeOwn(db, site, domain)
  return setLink(db, site, domain, action)
}
