import { NextResponse, type NextRequest } from 'next/server'
import { browserOrigin, dropAccountRedirect } from '@/lib/auth/post-auth-redirect'
import { chatGptClient, chatGptRedirectUri } from '@/lib/chatgpt/config'
import {
  BIND_PATTERN,
  TRANSACTION_COOKIE,
  TRANSACTION_TTL_SECONDS,
  authorizeUrl,
  createTransaction,
  sealTransaction,
} from '@/lib/chatgpt/oidc'
import { createClient } from '@/lib/supabase/server'

/**
 * Start "Continue with ChatGPT": one consent for sign-in and ChatGPT plan
 * usage (docs/plans/chatgpt-free-tier.md). Seals a one-time transaction into
 * an HttpOnly cookie and sends the browser to OpenAI; /auth/chatgpt/callback
 * finishes it.
 *
 *   /auth/chatgpt                      web sign-in
 *   /auth/chatgpt?desktop=1&bind=<hex> the desktop's sign-in sheet; finishes
 *                                      on a dial8desktop:// deep link
 *   /auth/chatgpt?connect=1            connect the signed-in person's ChatGPT
 *                                      plan (Settings › Models › Engines);
 *                                      signs no one in, back to the Engines tab
 */
export async function GET(request: NextRequest) {
  const client = chatGptClient()
  if (!client) return dropAccountRedirect(NextResponse.redirect(new URL('/login', browserOrigin(request))))

  const connect = request.nextUrl.searchParams.get('connect') === '1'
  const desktop = !connect && request.nextUrl.searchParams.get('desktop') === '1'
  const bind = request.nextUrl.searchParams.get('bind')
  if (desktop && !(bind && BIND_PATTERN.test(bind))) {
    return dropAccountRedirect(NextResponse.redirect(new URL('/login?error=auth_failed', browserOrigin(request))))
  }

  // The transaction cookie must be set on the host OpenAI calls back to, or
  // the callback can't read it. If the browser came in on another host (a
  // preview URL, or localhost when the registered callback is 127.0.0.1),
  // move it to the callback's origin first. The Host header is what the
  // browser used; nextUrl can't say (the dev server reports localhost).
  const redirectUri = chatGptRedirectUri(browserOrigin(request))
  const callbackUrl = new URL(redirectUri)
  const browserHost = request.headers.get('x-forwarded-host') ?? request.headers.get('host')
  if (browserHost && browserHost !== callbackUrl.host) {
    return NextResponse.redirect(`${callbackUrl.origin}/auth/chatgpt${request.nextUrl.search}`)
  }

  // Connect mode: the person must be signed in here; the callback stores the
  // connection for them alone (and checks the session again).
  let connectUserId: string | null = null
  if (connect) {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    if (!data?.user) return dropAccountRedirect(NextResponse.redirect(new URL('/login', browserOrigin(request))))
    connectUserId = data.user.id
  }

  const tx = createTransaction(client, { desktop, bind, redirectUri, connectUserId })
  const response = NextResponse.redirect(authorizeUrl(client, tx))
  response.cookies.set(TRANSACTION_COOKIE, sealTransaction(tx), {
    httpOnly: true,
    secure: request.nextUrl.protocol === 'https:',
    sameSite: 'lax',
    path: '/auth/chatgpt',
    maxAge: TRANSACTION_TTL_SECONDS,
  })
  return response
}
