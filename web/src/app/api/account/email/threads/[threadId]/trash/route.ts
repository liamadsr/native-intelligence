import { createClient } from '@/lib/supabase/server'
import { trashThread } from '@/lib/crm/email-client'
import { GmailPermissionError } from '@/lib/email/gmail-permission'
import { NextResponse, type NextRequest } from 'next/server'

export async function POST(
  _request: NextRequest,
  { params }: { params: Promise<{ threadId: string }> },
) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const { threadId } = await params

  try {
    await trashThread(user.id, threadId)
    return NextResponse.json({ success: true })
  } catch (e) {
    // Gmail without gmail.modify (lib/email/gmail-permission.ts): the page says so, and names the mailbox.
    if (e instanceof GmailPermissionError) return NextResponse.json({ error: e.message, code: e.code, account: e.account }, { status: 403 })
    const message = e instanceof Error ? e.message : 'Failed to trash'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
