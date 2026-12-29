import { NextResponse } from 'next/server'
import { isSameOriginPost } from '@/lib/links/same-origin'
import { finishSignup } from '@/lib/sms/signup'
import { getServiceClient } from '@/lib/supabase/service'
import { appOrigin } from '@/lib/twilio/config'

export const dynamic = 'force-dynamic'

/**
 * POST /api/start/[token]: the button on a text sign-up's page
 * (src/app/start/[token]). Makes the account, once, and goes back to the page,
 * which says "You're in", that the link expired, or that it didn't work.
 *
 * Public on purpose: the link, texted to the number, is the credential.
 * Same-origin only, so no other site's form can use one.
 */
export async function POST(req: Request, { params }: { params: Promise<{ token: string }> }) {
  if (!isSameOriginPost(req)) return new Response('Forbidden', { status: 403 })
  const { token } = await params
  const origin = appOrigin()
  const result = await finishSignup(getServiceClient(), token, { origin })
  return NextResponse.redirect(`${origin}/start/${encodeURIComponent(token)}${result === 'failed' ? '?failed=1' : ''}`, 303)
}
