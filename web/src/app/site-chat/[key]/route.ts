/**
 * /site-chat/<key>: the page inside the chat's frame. Plain HTML with its own
 * script and styles (public/site-chat-ui), so a visitor downloads a few
 * kilobytes, never our app. Only the business's own website may show it, and
 * our app for its owner's try.
 */
import { getServiceClient } from '@/lib/supabase/service'
import { siteByKey } from '@/lib/site-chat/store'
import { siteChatOn } from '@/lib/site-chat/switch'
import { isKey } from '@/lib/site-chat/token'
import { chatPage } from '@/lib/site-chat/frame'

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ key: string }> }) {
  const { key } = await params
  const site = isKey(key) ? await siteByKey(getServiceClient(), key).catch(() => null) : null
  if (!site || !siteChatOn(site.workspaceId)) return new Response('Not found', { status: 404, headers: { 'Content-Type': 'text/plain', 'X-Frame-Options': 'DENY' } })
  return chatPage(site)
}
