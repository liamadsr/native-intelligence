import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { getServiceClient } from '@/lib/supabase/service'
import { OpenSignupSwitch } from './open-signup-switch'

const usd = (value: unknown) => `$${Number(value ?? 0).toFixed(2)}`

/** The switch, and how the trials it started are going. Null on a server without the migration. */
async function readOpenSignup() {
  const db = getServiceClient()
  const [{ data: signup }, { data: trialRows }] = await Promise.all([
    db.from('open_signup').select('enabled, trial_days, person_cap_usd, total_cap_usd').maybeSingle(),
    db.from('open_trial').select('user_id, ends_at, spent_usd').order('started_at', { ascending: false }).limit(1000),
  ])
  if (!signup) return null

  const trials = trialRows ?? []
  const people = trials.flatMap((trial) => (trial.user_id ? [trial.user_id as string] : []))
  const { data: seats } = people.length
    ? await db.from('subscriptions').select('user_id').in('user_id', people).in('status', ['active', 'trialing']).like('stripe_subscription_id', 'sub_%')
    : { data: [] }
  const now = Date.now()
  return {
    ...signup,
    started: trials.length,
    running: trials.filter((trial) => new Date(trial.ends_at as string).getTime() > now).length,
    subscribed: new Set((seats ?? []).map((seat) => seat.user_id)).size,
    spent: trials.reduce((sum, trial) => sum + Number(trial.spent_usd ?? 0), 0),
  }
}

/** Open sign-up (migration 740) on this server: its switch and how it is going. */
export async function OpenSignupCard() {
  const signup = await readOpenSignup()
  if (!signup) return null

  return (
    <Card className="mt-6">
      <CardHeader>
        <CardTitle className="text-base">Open sign-up</CardTitle>
        <CardDescription>
          On: anyone with an email address gets {signup.trial_days} days with no card, up to {usd(signup.person_cap_usd)} of AI each
          and {usd(signup.total_cap_usd)} for everyone together. Off: a business email and a card. People already on a trial keep
          their days.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <OpenSignupSwitch enabled={signup.enabled === true} />
        <p className="text-sm tabular-nums text-muted-foreground">
          {signup.started} started, {signup.running} running, {signup.subscribed} subscribed, {usd(signup.spent)} of AI used.
        </p>
      </CardContent>
    </Card>
  )
}
