import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getServiceClient } from '@/lib/supabase/service'
import { OpenSignupSwitch } from './open-signup-switch'

/** The switch. Null on a server without migration 740. */
async function readSwitch() {
  const { data } = await getServiceClient().from('open_signup').select('enabled').maybeSingle()
  return data
}

/** How many have a free account, and how many of them pay now. Null on a server without migration 746. */
async function readFreeAccounts() {
  const db = getServiceClient()
  const { count: joined, error } = await db.from('free_account').select('user_id', { count: 'exact', head: true })
  if (error || joined === null) return null

  const { data: seats } = await db.from('subscriptions').select('user_id').in('status', ['active', 'trialing']).like('stripe_subscription_id', 'sub_%')
  const payers = [...new Set((seats ?? []).map((seat) => seat.user_id as string))]
  if (!payers.length) return { joined, subscribed: 0 }
  const { count: subscribed } = await db.from('free_account').select('user_id', { count: 'exact', head: true }).in('user_id', payers)
  return { joined, subscribed: subscribed ?? 0 }
}

/** Open sign-up on this server: its switch and how it is going. */
export async function OpenSignupCard() {
  const [signup, accounts] = await Promise.all([readSwitch(), readFreeAccounts()])
  if (!signup) return null

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Open sign-up</CardTitle>
        <CardDescription>
          On: anyone with an email address gets a free account, with no card and no end date. Their agent runs in their own Claude
          Code. Off: a business email and a card. People who already have a free account keep it.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <OpenSignupSwitch enabled={signup.enabled === true} />
        {accounts && (
          <p className="text-sm tabular-nums text-muted-foreground">
            {accounts.joined} joined, {accounts.subscribed} subscribed since.
          </p>
        )}
      </CardContent>
    </Card>
  )
}
