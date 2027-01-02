/** What an audit's website is to the workspace, and who may change it. */
import type { SupabaseClient } from '@supabase/supabase-js'
import 'server-only'
import { MANAGES_SITE, roleOf } from '@/lib/website/start'
import { getLiveSite } from '@/lib/website/store'
import { HOST_LABEL, type WebsiteSite } from '@/lib/website/types'
import { PROVIDER_LABEL } from '@/lib/website/providers/types'
import { workspaceSiteUrl } from '../site'
import { siteHost } from './keys'
import type { SiteMode } from './types'

export interface AuditSite {
  mode: SiteMode
  host: string
  /** The connected website, when the audit is of it. */
  site: WebsiteSite | null
  /** The workspace connected it or named it as its own: only then is it visited under other names, and asked questions about. */
  own: boolean
  /** "WordPress", or the host ("Vercel"). */
  place: string | null
}

export async function auditSite(svc: SupabaseClient, workspaceId: string, startUrl: string): Promise<AuditSite> {
  const host = siteHost(startUrl) ?? startUrl
  const site = await getLiveSite(svc, workspaceId)
  if (site && siteHost(site.siteUrl) === host) {
    const builder = !!site.provider && site.provider !== 'github'
    const at = site.inspection?.host
    return {
      mode: builder ? 'builder' : 'github',
      host,
      site,
      own: true,
      place: builder ? PROVIDER_LABEL[site.provider!] : at && at !== 'unknown' ? HOST_LABEL[at] : null,
    }
  }
  const mine = siteHost(await workspaceSiteUrl(svc, workspaceId))
  return { mode: mine && mine !== host ? 'other' : 'none', host, site: null, own: mine === host, place: null }
}

/** Whether this person may have the connected website changed: they connected it, and run the workspace. */
export async function mayChange(svc: SupabaseClient, who: { userId: string; workspaceId: string }, site: WebsiteSite | null): Promise<boolean> {
  return !!site && site.connectedBy === who.userId && MANAGES_SITE.has((await roleOf(svc, who)) ?? '')
}
