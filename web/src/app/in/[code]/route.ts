import { getServiceClient } from '@/lib/supabase/service'
import { entryPreflight, takeEntry } from '@/lib/website-forms/take'

export const dynamic = 'force-dynamic'

/** POST /in/<code>: a copy of one form's entry (src/lib/website-forms/take.ts). Public, by its code. */
export async function POST(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return takeEntry(request, (await params).code, getServiceClient())
}

/** The browser's check before a website's own form posts here. */
export async function OPTIONS(request: Request, { params }: { params: Promise<{ code: string }> }) {
  return entryPreflight(request, (await params).code, getServiceClient())
}
