/** The Site audit page's requests, answered by the app's own routes over the made-up world (./world.ts, imported first). */
import './world'
import * as audits from '@/app/api/account/seo/audits/route'
import * as audit from '@/app/api/account/seo/audits/[id]/route'
import * as cancel from '@/app/api/account/seo/audits/[id]/cancel/route'
import * as pages from '@/app/api/account/seo/audits/[id]/pages/route'
import * as fixes from '@/app/api/account/seo/audits/[id]/fixes/route'
import * as questions from '@/app/api/account/seo/audits/[id]/questions/route'
import { NextRequest } from 'next/server'

type Handler = (request: NextRequest, ctx: { params: Promise<{ id: string }> }) => Promise<Response>

export async function appRoute(method: string, path: string, body?: string | null): Promise<Response | null> {
  const at = path.match(/^\/api\/account\/seo\/audits(?:\/([0-9a-f-]{36})(?:\/(\w+))?)?(?:\?|$)/)
  if (!at) return null
  const route = (!at[1] ? audits : !at[2] ? audit : { cancel, pages, fixes, questions }[at[2]]) as unknown as Record<string, Handler> | undefined
  const handler = route?.[method]
  if (!handler) return null
  return handler(new NextRequest(`http://localhost${path}`, { method, ...(body ? { body } : {}) }), { params: Promise.resolve({ id: at[1] ?? '' }) })
}
