import { redirect } from 'next/navigation'
import { createClient } from '@/lib/supabase/server'
import { getServiceClient } from '@/lib/supabase/service'
import { linkedPhoneForUser } from '@/lib/sms/store'
import { NewNumber } from './new-number'

export const dynamic = 'force-dynamic'
export const metadata = { title: { absolute: 'Your new number - Native Intelligence' }, robots: { index: false, follow: false } }

/** Adding a new number to the account they just signed in to with their email (the master design file, "A lost or changed number"). */
export default async function NewNumberPage() {
  const { data } = await (await createClient()).auth.getUser()
  if (!data.user) redirect(`/login?redirect=${encodeURIComponent('/account/new-number')}`)
  const phone = await linkedPhoneForUser(getServiceClient(), data.user.id).catch(() => null)
  return <NewNumber old={phone ? phone.phone.slice(-4) : null} />
}
