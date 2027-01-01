import { cookies } from 'next/headers'
import { after } from 'next/server'
import { badRequest, serverError } from '@/lib/api-errors'
import { sendLostNumberLink } from '@/lib/auth/sign-in-link'
import { isSameOriginPost } from '@/lib/links/same-origin'
import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/supabase/service'
import { checkWebCode, emailKnown, phoneSessionIn, signInKnown, startOver, startWebCode } from '@/lib/sms/phone-web-code'
import { helloAgain } from '@/lib/sms/setup/account'
import { allowed } from '@/lib/sms/web-limits'
import { appOrigin } from '@/lib/twilio/config'

export const dynamic = 'force-dynamic'

/** The challenge: which code this browser asked for. */
const COOKIE = 'ni_phone_code'

/**
 * POST /api/phone { do, … }: signing up and signing in with a phone number, for
 * somebody who isn't signed in (src/lib/sms/phone-web-code.ts has the rules).
 *
 *   code   { phone, intent, consent, consentVersion }  text a code → { ok } | { reason }
 *   check  { code }   → { next: in | known | second | none | wrong | expired | tries | full | recent | failed }
 *   mine              "Yes, sign me in" → the same
 *   new               "No, I just got this number" → the same
 *   email  { next? }  the second check's link → { ok }
 *   lost   { email }  a link for somebody without their number → always { ok: true }
 *   again             signed in: send the first text again → { ok }
 *
 * Public on purpose, same-origin only. 'in' has signed this browser in.
 */
export async function POST(req: Request) {
  if (!isSameOriginPost(req)) return new Response('Forbidden', { status: 403 })
  let body: Record<string, unknown>
  try {
    body = (await req.json()) as Record<string, unknown>
  } catch {
    return badRequest('Invalid JSON body')
  }
  const db = getServiceClient()
  const jar = await cookies()
  const challenge = jar.get(COOKIE)?.value
  // Set by our own proxy to the connection's real peer (src/lib/agent-run/git-gate-address.ts says why not x-forwarded-for).
  const ip = req.headers.get('x-real-ip')
  const origin = appOrigin()
  const signedIn = async () => ({ session: phoneSessionIn(db, await createClient()) })

  switch (body?.do) {
    case 'code': {
      const started = await startWebCode(db, { phone: body.phone, intent: body.intent === 'signin' ? 'signin' : 'signup', consent: body.consent, consentVersion: body.consentVersion, ip })
      if (!started.ok) return Response.json({ reason: started.reason })
      jar.set(COOKIE, started.challenge, { httpOnly: true, secure: process.env.NODE_ENV === 'production', sameSite: 'strict', path: '/api/phone', maxAge: 30 * 60 })
      return Response.json({ ok: true })
    }
    case 'check':
      return Response.json(await checkWebCode(db, { challenge, code: body.code, origin }, await signedIn()))
    case 'mine':
      return Response.json(await signInKnown(db, { challenge }, await signedIn()))
    case 'new':
      return Response.json(await startOver(db, { challenge, origin }, await signedIn()))
    case 'email':
      return Response.json({ ok: await emailKnown(db, { challenge, origin, ...(typeof body.next === 'string' ? { next: body.next } : {}) }) })
    case 'lost':
      if (typeof body.email !== 'string') return badRequest('Enter your email')
      {
        // After the answer, so how long it takes says nothing about the address.
        const email = body.email
        if (allowed(`lost:${ip ?? '-'}`, 10)) after(() => sendLostNumberLink(db, { email, origin }))
      }
      return Response.json({ ok: true })
    case 'again': {
      const { data, error } = await (await createClient()).auth.getUser()
      if (error || !data.user) return Response.json({ ok: false }, { status: 401 })
      try {
        return Response.json({ ok: await helloAgain(db, data.user.id) })
      } catch (err) {
        return serverError(err instanceof Error ? err.message : 'not sent')
      }
    }
    default:
      return badRequest('Unknown request')
  }
}
