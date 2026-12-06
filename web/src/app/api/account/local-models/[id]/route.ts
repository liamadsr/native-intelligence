import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireUser } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { deviceTokenRefusal } from '@/lib/ai/jobs/route-helpers'
import { readLocalModelRequest } from '@/lib/local-agent/local-models'

/** GET /api/account/local-models/<id> — how a request to a computer went: pending, delivered, confirmed, declined, failed or expired. */
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const refused = deviceTokenRefusal(request)
  if (refused) return refused
  const auth = await requireUser()
  if (auth instanceof Response) return auth
  const { id } = await params
  if (!/^[0-9a-f-]{36}$/i.test(id)) return notFound('No such request')
  try {
    const view = await readLocalModelRequest(getServiceClient(), auth.user.id, id)
    return view ? NextResponse.json({ request: view }) : notFound('No such request')
  } catch (err) {
    return serverError('Could not read the request', err instanceof Error ? err.message : String(err))
  }
}
