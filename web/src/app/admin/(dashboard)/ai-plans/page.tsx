import { adminBilling, getAdminEnv } from '@/lib/admin'
import { PlansAndPrices } from '@/components/admin/plans-and-prices'
import { readAdminPlans } from '@/lib/billing/admin-plans.server'

export const metadata = { title: 'Plans and prices' }

export default async function PlansAndPricesPage() {
  const [{ service, stripe }, env] = await Promise.all([adminBilling(), getAdminEnv()])
  return <PlansAndPrices key={env} initial={await readAdminPlans(service, !!stripe)} />
}
