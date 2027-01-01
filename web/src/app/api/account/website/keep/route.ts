import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { apiError, badRequest, serverError } from '@/lib/api-errors'
import { storedGithubToken } from '@/lib/oauth/github-token'
import { keepAct, keepView } from '@/lib/website-forms/keep'
import { LINK_MAKERS, PARTS, type KeepAction } from '@/lib/website-forms/types'
import { outcomeError } from '@/lib/website/http'

/**
 * The Website page of a business that keeps its own website.
 *
 *   GET    what it shows (src/lib/website-forms/keep.ts keepView).
 *   POST   one KeepAction: an owner's or admin's, checked there. Answers with
 *          the page as it now is, and a new form's id and link.
 */
export const maxDuration = 60

const id = z.string().uuid()
const Action = z.discriminatedUnion('do', [
  z.object({ do: z.literal('look'), url: z.string().trim().min(1).max(300) }),
  z.object({ do: z.literal('connect_link'), maker: z.enum(LINK_MAKERS), name: z.string().max(200).optional(), page: z.string().url().startsWith('https://').max(500).nullish() }),
  z.object({ do: z.literal('link'), form: id }),
  z.object({ do: z.literal('maker'), form: id, maker: z.enum(LINK_MAKERS) }),
  z.object({ do: z.literal('match'), form: id, part: z.enum(PARTS), question: z.string().max(1000).nullable() }),
  z.object({ do: z.literal('looks_right'), form: id }),
  z.object({ do: z.literal('rename'), form: id, name: z.string().max(200) }),
  z.object({ do: z.enum(['stop', 'start', 'remove']), form: id }),
  z.object({ do: z.literal('connect_code'), path: z.string().min(1).max(300) }),
  z.object({ do: z.literal('put_back'), form: id }),
  z.object({ do: z.literal('button') }),
  z.object({ do: z.literal('undo'), change: id }),
  z.object({ do: z.literal('use_email'), message: id }),
  z.object({ do: z.literal('disconnect') }),
])

async function view(who: { userId: string; workspaceId: string }) {
  const svc = getServiceClient()
  return keepView(svc, who, { github: !!(await storedGithubToken(svc, who.userId)) })
}

export async function GET() {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  try {
    return NextResponse.json(await view({ userId: auth.user.id, workspaceId: auth.workspaceId }))
  } catch (err) {
    console.error('[website-forms] the page was not read:', err instanceof Error ? err.message : err)
    return serverError('Your website didn’t load just now.')
  }
}

export async function POST(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const parsed = Action.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('That isn’t something this page can do.')
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  try {
    const out = await keepAct(getServiceClient(), who, parsed.data as KeepAction)
    if (!out.ok) return 'outcome' in out ? outcomeError(out.outcome) : apiError(out.words, { status: out.status, code: 'NOT_DONE' })
    return NextResponse.json({ view: await view(who), form: out.form ?? null, link: out.link ?? null })
  } catch (err) {
    console.error(`[website-forms] ${parsed.data.do} failed:`, err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}
