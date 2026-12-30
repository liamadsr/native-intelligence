import { getServiceClient } from '@/lib/admin'
import { AdminPageHeader } from '@/components/admin/shared'
import { sitesForAdmins } from '@/lib/sites/reports'
import { WebsitesList } from './websites-list'

export const dynamic = 'force-dynamic'

/** Customers' websites (migration 755): what was reported, and the switch that takes one offline. */
export default async function WebsitesAdminPage() {
  const sites = await sitesForAdmins(getServiceClient()).catch(() => null)
  return (
    <div className="max-w-4xl">
      <AdminPageHeader title="Websites" description="Websites we host for customers. A reported one is on top. Taking one offline closes it for visitors at once, and its owner can't put it back." />
      {!sites ? <p className="mt-6 text-sm text-destructive">Websites aren’t set up on this database yet (migration 755).</p> : <WebsitesList sites={sites} />}
    </div>
  )
}
