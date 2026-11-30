import { getServiceClient } from '@/lib/admin'
import { createClient } from '@/lib/supabase/server'
import { serveSharedVideo } from '@/lib/studio/server/share-stream'
import type { NextRequest } from 'next/server'

/**
 * GET /api/share/<token>/video?e=&s=: a shared Studio video's render, with byte ranges
 * (src/lib/studio/server/share-stream.ts: every request checks the share again,
 * so a revoked link stops at once).
 */
async function answer(request: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params
  return serveSharedVideo(request, token, 'video', {
    service: getServiceClient(),
    viewerEmail: async () => {
      const supabase = await createClient()
      const {
        data: { user },
      } = await supabase.auth.getUser()
      return user?.email ?? null
    },
  })
}

export const GET = answer
export const HEAD = answer
export const dynamic = 'force-dynamic'
