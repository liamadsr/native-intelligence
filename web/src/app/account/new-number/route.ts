import { NextResponse } from 'next/server'
import { appOrigin } from '@/lib/twilio/config'

/** Where Google's sign-in comes back to for somebody replacing a lost number: it only returns under /account (src/lib/auth/login-redirect.ts). */
export function GET() {
  return NextResponse.redirect(`${appOrigin()}/new-number`, 303)
}
