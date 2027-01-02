import { NextResponse } from 'next/server'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { notFound, serverError } from '@/lib/api-errors'
import { chatList, contactChats, deleteContactChats } from '@/lib/site-chat/people'
import { siteChatOn } from '@/lib/site-chat/switch'

/**
 * The chats from the business's website, for the people on its list
 * (src/lib/site-chat/people.ts checks that, and the workspace).
 *
 *   GET                       the list; `q` searches it.
 *   GET    ?contact=<id>      one contact's chats as text; `count=1`: how many, and the latest.
 *   DELETE ?contact=<id>      deletes them, photos too.
 */
const isId = (v: string | null): v is string => !!v && /^[0-9a-f-]{36}$/i.test(v)

export async function GET(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  const url = new URL(request.url)
  try {
    if (url.searchParams.has('contact')) {
      const id = url.searchParams.get('contact')
      if (!isId(id) || !siteChatOn(who.workspaceId)) return notFound('Not found')
      const got = await contactChats(getServiceClient(), who, id)
      if (!got.ok) return notFound('Not found')
      if (url.searchParams.has('count')) return NextResponse.json({ count: got.count, latest: got.latest })
      return new Response(got.text, { headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': 'attachment; filename="website-chats.txt"', 'Cache-Control': 'private, no-store' } })
    }
    return NextResponse.json(await chatList(getServiceClient(), who, { q: url.searchParams.get('q')?.slice(0, 200) }))
  } catch (err) {
    console.error('[site-chat] the list was not read:', err instanceof Error ? err.message : err)
    return serverError('The chats didn’t load just now.')
  }
}

export async function DELETE(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const id = new URL(request.url).searchParams.get('contact')
  if (!isId(id) || !siteChatOn(auth.workspaceId)) return notFound('Not found')
  try {
    const out = await deleteContactChats(getServiceClient(), { userId: auth.user.id, workspaceId: auth.workspaceId }, id)
    return out.ok ? NextResponse.json({ count: out.count }) : notFound('Not found')
  } catch (err) {
    console.error('[site-chat] a contact’s chats were not deleted:', err instanceof Error ? err.message : err)
    return serverError('That didn’t work just now. Try again in a moment.')
  }
}
