/** POST /api/sites/report: "Report this page", from anyone. */
import { NextResponse, type NextRequest } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { badRequest, notFound, serverError } from '@/lib/api-errors'
import { addReport, ReportSchema } from '@/lib/sites/reports'

export async function POST(request: NextRequest): Promise<Response> {
  const parsed = ReportSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return badRequest('Pick what’s wrong with it.')
  try {
    return (await addReport(getServiceClient(), parsed.data)) ? NextResponse.json({ ok: true }) : notFound('That website isn’t here any more.')
  } catch (err) {
    console.error('[sites] report failed:', err instanceof Error ? err.message : err)
    return serverError('That didn’t send. Try again.')
  }
}
