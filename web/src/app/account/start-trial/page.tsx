import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/supabase/service'
import { getBillingAccess } from '@/lib/billing/access.server'
import { openSignupOn, startFreeAccount } from '@/lib/billing/free-account.server'
import { getPlans } from '@/lib/billing/plans.server'
import { AuthSessionPinger } from '@/components/analytics/auth-session-pinger'
import { StartTrialView } from './start-trial-view'

export const metadata = {
  title: 'Choose your plan',
  robots: { index: false, follow: false },
}

/**
 * Where somebody without a paid plan chooses one, then pays in Stripe Checkout.
 *
 * Every account with no plan and no free account lands here (from the dashboard
 * layout and the onboarding page) and cannot go further until it has one of the
 * two, or, for people invited from the admin console, until they choose to go on
 * without paying. Others come by themselves, with `?choose=1` or `?plan=<id>`:
 * from the pricing page, Billing, or the setup of their own agent.
 *
 * While open sign-up is on (migration 740's switch) someone sent here without
 * asking for a plan gets a free account, with no card and no end date (migration
 * 746), and goes straight in; so does someone who stopped paying. The database
 * decides: it says no when the switch is off, and the page asks for a plan.
 */
export default async function StartTrialPage({
  searchParams,
}: {
  searchParams: Promise<{ session_id?: string; plan?: string; choose?: string }>
}) {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect('/login')

  const { session_id: sessionId, plan, choose } = await searchParams
  const access = await getBillingAccess(supabase, user, getServiceClient())
  const choosing = !!plan || !!choose

  if (!sessionId) {
    // Somebody who pays changes plan in Billing.
    if (choosing && access.allowed && (access.hasStripe || access.staff)) redirect('/account/settings/billing')
    // Already in: nothing to do here. (After Checkout the client confirms the
    // session first, then navigates, so a new plan also ends up on this path.)
    if (access.allowed && !choosing) redirect('/account')
    // Not for a failed payment, nor for someone an admin invited: they are
    // offered free access to our agent below, which is better than a free account.
    if (!choosing && access.state === 'none' && !access.canSkipPayment && (await startFreeAccount(user.id))) redirect('/account')
  }

  const [plans, freeOpen] = await Promise.all([getPlans(), openSignupOn()])

  // A new signup lands HERE first, before onboarding or the dashboard, so the
  // auth-session tracker has to fire here too — seconds after the account is
  // created rather than after Checkout. Two things depend on that timing:
  //   • persona-edition attribution, whose cookie and freshness gates are all
  //     one hour (lib/editions/attribution.ts): a signup that took longer
  //     than that over its card would otherwise land on `full`;
  //   • the signup-vs-login event, which only calls a session a signup inside
  //     60s of account creation (lib/posthog.ts).
  // Later surfaces re-ping harmlessly: the route dedups the event by cookie,
  // and the edition stamp is first-write-wins.
  return (
    <>
      <AuthSessionPinger />
      <StartTrialView
        access={{ state: access.state, hasUsedTrial: access.hasUsedTrial, canSkipPayment: access.canSkipPayment, hasStripe: access.hasStripe }}
        plans={plans}
        chosen={plan ?? null}
        stay={access.state === 'free' ? 'free' : access.allowed ? 'back' : freeOpen && access.state === 'none' ? 'free' : null}
        sessionId={sessionId ?? null}
        email={user.email ?? ''}
      />
    </>
  )
}
