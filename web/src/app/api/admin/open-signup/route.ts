import { NextResponse } from 'next/server'
import { requireAdmin } from '@/lib/admin'
import { getServiceClient } from '@/lib/supabase/service'

/**
 * PATCH { enabled: boolean } — the open sign-up switch (migration 740): any
 * email address and a free account with no end date (migration 746), or a work
 * email, and a free account or a paid plan. It switches the database THIS server runs on,
 * not the one the admin console's environment menu points at.
 */
export async function PATCH(request: Request) {
  let admin
  try {
    admin = await requireAdmin()
  } catch {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  const body = (await request.json().catch(() => null)) as { enabled?: unknown } | null
  if (typeof body?.enabled !== 'boolean') {
    return NextResponse.json({ error: 'enabled must be true or false' }, { status: 400 })
  }

  const { data, error } = await getServiceClient()
    .from('open_signup')
    .update({ enabled: body.enabled, updated_at: new Date().toISOString(), updated_by: admin.id })
    .eq('id', true)
    .select('enabled')
    .maybeSingle()
  if (error || !data) {
    console.error('[open-signup] switch failed:', error?.message ?? 'no row')
    return NextResponse.json({ error: 'Could not change it' }, { status: 500 })
  }
  return NextResponse.json({ enabled: data.enabled })
}
