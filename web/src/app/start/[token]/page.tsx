import { getServiceClient } from '@/lib/supabase/service'
import { viewSignupLink, type SignupLinkView } from '@/lib/sms/signup'
import { StartScreen } from './start-screen'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: { absolute: 'Native Intelligence' },
  // One person's link: out of the search index, and its URL never sent to another site
  // ('same-origin' still lets the button's POST carry a real Origin).
  robots: { index: false, follow: false },
  referrer: 'same-origin' as const,
}

/**
 * The link a sign-up by text gets (src/lib/sms/signup.ts; the master design
 * file, page "Launch video: by text"). Looking uses nothing up, so a message
 * app's preview can't make an account: the button does, with a POST to
 * /api/start/<token>, which comes back here to say "You're in".
 */
export default async function StartPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ failed?: string }> }) {
  const [{ token }, { failed }] = await Promise.all([params, searchParams])
  let view: SignupLinkView | { state: 'error' }
  try {
    view = await viewSignupLink(getServiceClient(), token)
  } catch (err) {
    console.error('[sms-signup] link not read:', err instanceof Error ? err.message : err)
    view = { state: 'error' }
  }
  return <StartScreen view={view} action={`/api/start/${encodeURIComponent(token)}`} failed={failed === '1'} />
}
