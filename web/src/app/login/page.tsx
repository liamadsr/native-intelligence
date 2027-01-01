import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/admin'
import { resolveSignupInvite } from '@/lib/admin/signup-invites'
import { isGoogleSignInEnabled } from '@/lib/auth/google-sign-in'
import { isChatGptSignInEnabled } from '@/lib/chatgpt/config'
import { openSignupOn } from '@/lib/billing/free-account.server'
import { twilioConfig, twilioPhoneNumber } from '@/lib/twilio/config'
import { redirect } from 'next/navigation'
import { accountRedirectTarget } from '@/lib/auth/login-redirect'
import { LoginForm } from './login-form'

export const metadata = {
  title: 'Sign In',
  robots: { index: false, follow: false },
}

export default async function AccountLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ redirect?: string; invite?: string }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  const { redirect: redirectParam, invite: inviteToken } = await searchParams

  if (user) {
    // If the user came here to sign in so they could comment on a shared
    // view, honour that redirect instead of dumping them into /account.
    if (
      redirectParam &&
      (redirectParam.startsWith('/s/') || redirectParam.startsWith('/mail/s/')) &&
      !redirectParam.includes('//')
    ) {
      redirect(redirectParam)
    }
    // Already signed in, sent here with a page of the app (a deep link the desktop app opened in this browser): go there.
    const account = redirectParam ? accountRedirectTarget(redirectParam) : null
    if (account) redirect(account)
    redirect('/account')
  }

  // An admin signup invite (/login?invite=<token>). Resolved here, server-side
  // with the service role, so the invitee's address is prefilled without ever
  // appearing in the URL. Unknown, used or expired tokens simply render the
  // ordinary form.
  const invited = inviteToken
    ? await resolveSignupInvite(getServiceClient(), inviteToken)
    : null

  return (
    <LoginForm
      invitedEmail={invited?.email ?? null}
      chatGptSignIn={isChatGptSignInEnabled()}
      googleOnNi={isGoogleSignInEnabled()}
      openSignup={await openSignupOn()}
      phoneNumber={twilioConfig() ? twilioPhoneNumber() : null}
    />
  )
}
