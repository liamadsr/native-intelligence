import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { onFreeAccount } from '@/lib/billing/free-account.server'
import { SetupAgentView } from './setup-agent-view'

export const metadata = { title: 'Set up your agent' }

/** A free account's agent setup. Anyone else chooses where their agent runs in Settings. */
export default async function SetupAgentPage() {
  const supabase = await createClient()
  const {
    data: { user },
  } = await supabase.auth.getUser()
  if (!user) redirect(`/login?redirect=${encodeURIComponent('/account/setup-agent')}`)
  if (!(await onFreeAccount(user.id).catch(() => false))) redirect('/account/settings/models')
  return <SetupAgentView />
}
