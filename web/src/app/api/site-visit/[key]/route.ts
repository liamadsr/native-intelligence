/**
 * POST /api/site-visit/<key>: a page of a business's website says it is open
 * (src/lib/site-visits/count.ts has the rules). Public. Sent as plain text, so
 * a browser asks nothing first.
 */
import { getServiceClient } from '@/lib/supabase/service'
import { countVisit } from '@/lib/site-visits/count'

export const dynamic = 'force-dynamic'

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
  return countVisit(request, (await params).key, getServiceClient())
}
