/**
 * POST /api/account/seo/audits/[id]/questions: the person's part of a question
 * the website doesn't answer. { action: 'answer', id, answer } saves their
 * words as they are (and among the business's facts), 'use_note' takes the
 * note offered, 'skip' and 'unskip' hide it or bring it back, and
 * { action: 'add', question } adds one. Nothing goes on the website here: that
 * is the fix list's own start (../fixes).
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, forbidden, notFound, serverError } from '@/lib/api-errors'
import { getSiteAudit } from '@/lib/seo/audit/queries'
import { answerQuestion, type AnswerInput } from '@/lib/seo/fixes/questions'
import { auditSite } from '@/lib/seo/fixes/site'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function read(body: Record<string, unknown> | null): AnswerInput | null {
  if (body?.action === 'add') return typeof body.question === 'string' ? { action: 'add', question: body.question.slice(0, 1_000) } : null
  if (typeof body?.id !== 'string' || !UUID.test(body.id)) return null
  if (body.action === 'answer') return typeof body.answer === 'string' ? { action: 'answer', id: body.id, answer: body.answer.slice(0, 5_000) } : null
  return body.action === 'use_note' || body.action === 'skip' || body.action === 'unskip' ? ({ action: body.action, id: body.id } as AnswerInput) : null
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!UUID.test(id)) return notFound('Check not found')
  const input = read((await request.json().catch(() => null)) as Record<string, unknown> | null)
  if (!input) return badRequest('That press was missing something. Load the page again.')
  try {
    const svc = getServiceClient()
    const audit = await getSiteAudit(svc, auth.workspaceId, id)
    const at = audit ? await auditSite(svc, auth.workspaceId, audit.start_url) : null
    if (!at?.own) return notFound('Check not found')
    const out = await answerQuestion(svc, { workspaceId: auth.workspaceId, userId: auth.user.id }, at.host, input)
    if (out.ok) return NextResponse.json(out)
    return out.code === 'NOT_ALLOWED' ? forbidden(out.error) : badRequest(out.error)
  } catch (err) {
    console.error('[seo-fix] answer failed', err)
    return serverError('I couldn’t save that just now. Try again in a moment.')
  }
}
