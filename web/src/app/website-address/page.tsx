import type { Metadata } from 'next'
import { redirect } from 'next/navigation'
import { getServiceClient } from '@/lib/admin'
import { isSold } from '@/lib/sites/buy/types'
import { createClient } from '@/lib/supabase/server'
import { WebsiteAddressView } from './view'

export const dynamic = 'force-dynamic'
export const metadata: Metadata = { title: { absolute: 'Your web address' }, robots: { index: false, follow: false }, referrer: 'no-referrer' }

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/**
 * The page the agent texts when they pick an address: name, both prices, and
 * the Buy button. Opening it buys nothing, and it needs their own sign-in, so
 * a link that gets passed on is no use to anyone else.
 */
export default async function WebsiteAddressPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const q = await searchParams
  const name = typeof q.name === 'string' && isSold(q.name.toLowerCase()) ? q.name.toLowerCase() : null
  const workspaceId = typeof q.switch_to === 'string' && UUID.test(q.switch_to) ? q.switch_to : null
  const here = `/website-address?${new URLSearchParams({ ...(name ? { name } : {}), ...(workspaceId ? { switch_to: workspaceId } : {}) })}`
  const {
    data: { user },
  } = await (await createClient()).auth.getUser()
  if (!user) redirect(`/login?redirect=${encodeURIComponent(here)}`)
  if (!workspaceId) redirect('/account')
  const { data } = await getServiceClient().from('member').select('role').eq('workspace_id', workspaceId).eq('user_id', user.id).maybeSingle<{ role: string | null }>()
  return <WebsiteAddressView workspaceId={workspaceId} name={name} allowed={data?.role === 'owner' || data?.role === 'admin'} />
}
