/**
 * /api/site-chat/<key>: the chat on a business's website, for its visitors
 * (src/lib/site-chat/visitor.ts has the rules). Public.
 *
 *   GET   the website's own page asks for its button and its pass.
 *   POST  the chat's frame, which is ours: same origin.
 */
import { after } from 'next/server'
import { getServiceClient } from '@/lib/supabase/service'
import { bootChat, visitorCall } from '@/lib/site-chat/visitor'

export const dynamic = 'force-dynamic'
// An answer is written after the response has gone.
export const maxDuration = 120

type Params = { params: Promise<{ key: string }> }

export async function GET(request: Request, { params }: Params) {
  return bootChat(request, (await params).key, getServiceClient())
}
export async function POST(request: Request, { params }: Params) {
  return visitorCall(request, (await params).key, getServiceClient(), { later: (work) => after(work) })
}
