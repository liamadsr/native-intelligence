import { notFound } from 'next/navigation'
import { SharedVideoClient } from '@/app/s/[token]/shared-video-client'

/**
 * A shared Studio video's public page (/s/<token>, src/app/s/[token]/shared-video-client.tsx) drawn standalone —
 * DEV ONLY: the real player with a made-up token, for a browser check of playing, preparing and a revoked link
 * without a database that has migration 728 (docs/plans/studio-share-link.md). The page reads
 * /api/share/<token> and streams /api/share/<token>/video as on a real link: a check stubs those two in the
 * browser. `?state=preparing` starts it preparing. `notFound()` keeps it out of production.
 */
export const metadata = {
  robots: { index: false },
}

const DEV_TOKEN = 'DevSharedVideoToken01'

export default async function SharedVideoPreviewPage({ searchParams }: { searchParams: Promise<{ state?: string }> }) {
  if (process.env.NODE_ENV === 'production') notFound()
  const { state } = await searchParams
  const ready = state !== 'preparing'
  return (
    <SharedVideoClient
      token={DEV_TOKEN}
      signedIn={false}
      video={{
        title: 'Product tour (preview)',
        durationSeconds: 6,
        width: 1280,
        height: 720,
        status: ready ? 'ready' : 'preparing',
        ...(ready ? { src: `/api/share/${DEV_TOKEN}/video?e=0&s=dev`, poster: `/api/share/${DEV_TOKEN}/poster?e=0&s=dev`, expiresAt: new Date(Date.now() + 600_000).toISOString() } : {}),
      }}
    />
  )
}
