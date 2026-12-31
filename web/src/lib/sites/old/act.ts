/** Every press about an old website, from the Website page and from the owner's link (which may choose and make, and nothing more). */
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { getSite } from '../store'
import { afterProof, answer, linkShop, lookAgain, makeFromOld, setAside, startBlog, startLook, startReading, stopReading, tick, asExample, type Did } from './bring'
import { checkCode, proveWithBuilder, proveWithGoogle, sendCode, type Proven } from './proof'
import { currentOld, getOld } from './store'
import type { OldAction } from './types'

const id = z.string().min(1).max(60)
export const OldActionBody = z.discriminatedUnion('do', [
  z.object({ do: z.literal('look'), url: z.string().min(1).max(2048) }),
  z.object({ do: z.enum(['read', 'stop', 'aside', 'again', 'make', 'blog', 'shop', 'example']) }),
  z.object({ do: z.literal('tick'), item: id.optional(), photo: id.optional(), on: z.boolean() }),
  z.object({ do: z.literal('answer'), question: id, pick: z.number().int().min(0).max(5) }),
  z.object({ do: z.literal('proof'), how: z.enum(['builder', 'google']) }),
  z.object({ do: z.literal('send_code'), email: z.string().min(3).max(254) }),
  z.object({ do: z.literal('check_code'), code: z.string().min(1).max(20) }),
])
/** What a link without a sign-in may do. */
export const LINK_ACTIONS: ReadonlySet<OldAction['do']> = new Set(['tick', 'answer', 'make', 'aside', 'shop'])

export interface Who {
  workspaceId: string
  userId: string
  ownerUserId: string
  how: 'app' | 'link' | 'chat'
}
const GONE: Did = { ok: false, error: 'That changed just now. Load the page again.' }

export async function actOnOld(db: SupabaseClient, who: Who, action: OldAction): Promise<Did> {
  if (who.how === 'link' && !LINK_ACTIONS.has(action.do)) return { ok: false, error: 'Do that in the app.' }
  if (action.do === 'look') return startLook(db, { ...who, url: action.url })
  const site = await getSite(db, who.workspaceId)
  if (!site) return GONE
  // Showing whose it is, or that it was only an example, is about the one the new website was made from, whatever they looked at since.
  const from = ['proof', 'send_code', 'check_code', 'example'].includes(action.do) ? site.draft?.from : null
  const old = from ? await getOld(db, from.id) : await currentOld(db, site.id)
  if (!old || old.siteId !== site.id) return GONE
  const proven = async (out: Proven): Promise<Did> => {
    if (!out.ok) return out
    await afterProof(db, site).catch((err: unknown) => console.warn('[sites] not asked after proof:', err instanceof Error ? err.message : err))
    return { ok: true, old }
  }
  switch (action.do) {
    case 'read': return startReading(db, site, old, who.userId)
    case 'stop': return stopReading(db, old)
    case 'aside': return setAside(db, old)
    case 'again': return lookAgain(db, old)
    case 'make': return makeFromOld(db, site, old, who)
    case 'blog': return startBlog(db, site, old, who.userId)
    case 'shop': return linkShop(db, old)
    case 'example': return asExample(db, site, old, who)
    case 'tick': return tick(db, old, action)
    case 'answer': return answer(db, old, action)
    case 'proof': return proven(await (action.how === 'google' ? proveWithGoogle : proveWithBuilder)(db, site, old.host, who.userId))
    case 'send_code': {
      const out = await sendCode(db, site, old, action.email, who.userId)
      return out.ok ? { ok: true, old } : out
    }
    case 'check_code': return proven(await checkCode(db, site, old.id, action.code, who.userId))
  }
}
