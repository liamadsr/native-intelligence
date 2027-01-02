import { after, NextResponse } from 'next/server'
import { z } from 'zod'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, notFound, serverError } from '@/lib/api-errors'
import { chatAct, chatView } from '@/lib/site-chat/people'
import { siteChatOn } from '@/lib/site-chat/switch'

/** One chat from the business's website: what it shows, and what a person does there (src/lib/site-chat/people.ts). */
export const maxDuration = 120

const Action = z.discriminatedUnion('do', [
  z.object({ do: z.enum(['take', 'typing', 'hand_back', 'finish', 'not_customer', 'block', 'delete']) }),
  z.object({ do: z.literal('send'), text: z.string().max(4000), photos: z.array(z.object({ path: z.string().max(300), width: z.number().int().positive(), height: z.number().int().positive() })).max(4).optional(), clientId: z.string().regex(/^[A-Za-z0-9_-]{8,60}$/), by: z.enum(['chat', 'email']), join: z.boolean().optional() }),
  z.object({ do: z.literal('give'), to: z.string().uuid() }),
  z.object({ do: z.literal('book'), start: z.string().datetime({ offset: true }) }),
])
type Params = { params: Promise<{ id: string }> }

async function whoAndId(params: Params['params']) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id) || !siteChatOn(auth.workspaceId)) return notFound('That chat isn’t here any more.')
  return { id, who: { userId: auth.user.id, workspaceId: auth.workspaceId } }
}

export async function GET(_request: Request, { params }: Params) {
  const got = await whoAndId(params)
  if (got instanceof Response) return got
  try {
    const out = await chatView(getServiceClient(), got.who, got.id)
    return out.ok ? NextResponse.json(out.chat) : apiError(out.words, { status: out.status, code: out.code })
  } catch (err) {
    console.error(`[site-chat] thread=${got.id} was not read:`, err instanceof Error ? err.message : err)
    return serverError('The chat didn’t load just now.')
  }
}

export async function POST(request: Request, { params }: Params) {
  const got = await whoAndId(params)
  if (got instanceof Response) return got
  const parsed = Action.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('That isn’t something the chat can do.')
  try {
    const db = getServiceClient()
    const out = await chatAct(db, got.who, got.id, parsed.data, { later: (work) => after(work) })
    if (!out.ok) return apiError(out.words, { status: out.status, code: out.code })
    if (parsed.data.do === 'typing' || parsed.data.do === 'delete') return NextResponse.json({ ok: true })
    const now = await chatView(db, got.who, got.id)
    return NextResponse.json({ ok: true, words: out.words ?? null, chat: now.ok ? now.chat : null })
  } catch (err) {
    console.error(`[site-chat] thread=${got.id} ${parsed.data.do} failed:`, err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}
