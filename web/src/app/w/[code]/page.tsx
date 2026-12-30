import type { Metadata } from 'next'
import { getServiceClient } from '@/lib/admin'
import { siteOfCode } from '@/lib/sites/links'
import { listPhotos } from '@/lib/sites/store'
import { SiteLinkView } from './view'

export const dynamic = 'force-dynamic'

// One business's draft: out of the search index, and its link out of any Referer.
export const metadata: Metadata = { title: { absolute: 'Your website' }, robots: { index: false, follow: false }, referrer: 'no-referrer' }

/** The link the agent texts: look at the website and add photos, without signing in (lib/sites/links.ts). */
export default async function SiteLinkPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params
  const db = getServiceClient()
  const site = await siteOfCode(db, code).catch(() => null)
  if (!site) return <SiteLinkView state="gone" />
  return <SiteLinkView state={site.draft ? 'ready' : 'photos'} code={code} name={site.draft?.name ?? null} photos={(await listPhotos(db, site.id)).map((p) => p.id)} />
}
