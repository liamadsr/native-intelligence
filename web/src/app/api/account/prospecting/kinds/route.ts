/**
 * POST /api/account/prospecting/kinds: the searches Prospecting fills in, made
 * once per company profile (src/lib/prospecting/kinds.ts). With `does`, the
 * person's own words for what their company does are kept first.
 */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { usageOnPlan } from '@/lib/chatgpt/plan-route'
import { requireWorkspace } from '@/lib/api-auth'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { currentKinds, makeKinds, saveOwnWords } from '@/lib/prospecting/kinds'
import { resolveSourceCompany } from '@/lib/prospecting/source-company'

export const maxDuration = 60

export async function POST(request: NextRequest) {
  const auth = await requireWorkspace()
  if (auth instanceof Response) return auth
  const { user, workspaceId } = auth
  let does = ''
  const raw = await request.text()
  if (raw.trim()) {
    try {
      const body = JSON.parse(raw) as { does?: unknown }
      if (body?.does !== undefined && typeof body.does !== 'string') return badRequest('does must be text')
      does = (body?.does ?? '').trim()
    } catch {
      return badRequest('Invalid JSON body')
    }
  }

  const service = getServiceClient()
  try {
    const found = await resolveSourceCompany(service, { workspaceId, userId: user.id, userEmail: user.email ?? null })
    if (!found.company) return notFound('No company yet')
    const company = does ? await saveOwnWords(service, { company: found.company, does }) : found.company
    const now = currentKinds(company)
    if (!now.stale) return NextResponse.json({ kinds: now.kinds })
    // Refuses (429, 403) exactly as every other small AI job does.
    const chatgptPlan = await usageOnPlan(user.id)
    return NextResponse.json({ kinds: await makeKinds(service, { company, userId: user.id, chatgptPlan }) })
  } catch (err) {
    if (err instanceof Response) return err
    console.error('[prospecting] suggestions failed:', err instanceof Error ? err.message : String(err))
    return serverError()
  }
}
