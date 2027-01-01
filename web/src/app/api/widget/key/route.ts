import { NextResponse } from 'next/server'
import { unauthorized } from '@/lib/api-errors'
import { getServiceClient } from '@/lib/supabase/service'
import { revokeWidgetKey, widgetKeyOf } from '@/lib/widget/key'
import { widgetFailure } from '@/lib/widget/request'

/**
 * DELETE /api/widget/key with the widget's key: takes it back. The app calls
 * it at sign-out, when its session may already be gone. It works for someone
 * who has left the workspace too, so the membership isn't asked for.
 */
export async function DELETE(request: Request) {
  const key = widgetKeyOf(request.headers.get('authorization'))
  if (!key) return unauthorized()
  try {
    return (await revokeWidgetKey(getServiceClient(), key)) ? NextResponse.json({ ok: true }) : unauthorized()
  } catch (err) {
    return widgetFailure('revoke', err)
  }
}
