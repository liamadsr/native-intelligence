import { NextResponse } from 'next/server'
import { z } from 'zod'
import { getServiceClient } from '@/lib/admin'
import { requireWorkspaceMember } from '@/lib/api-auth'
import { badRequest, serverError } from '@/lib/api-errors'
import { mailPreview } from '@/lib/website-forms/keep'
import { formMails } from '@/lib/website-forms/mail'

/**
 * The person's own emails that look like a form's, to pick one from.
 *
 *   GET          { mailbox, mails }: null when no mailbox is connected.
 *   GET ?read=   what the agent reads in one of them.
 */
export const maxDuration = 60

export async function GET(request: Request) {
  const auth = await requireWorkspaceMember()
  if (auth instanceof Response) return auth
  const who = { userId: auth.user.id, workspaceId: auth.workspaceId }
  const read = new URL(request.url).searchParams.get('read')
  if (read !== null && !z.string().uuid().safeParse(read).success) return badRequest('Pick an email.')
  try {
    const db = getServiceClient()
    if (read) return NextResponse.json({ reads: await mailPreview(db, who, read) })
    const { data, error } = await db.from('connected_account').select('account_email, provider').eq('user_id', who.userId).eq('capability', 'email').eq('is_enabled', true).order('is_primary', { ascending: false }).limit(1)
    if (error) throw new Error(`connected_account read failed: ${error.message}`)
    const box = ((data ?? []) as Array<{ account_email: string | null; provider: string }>)[0]
    if (!box) return NextResponse.json({ mailbox: null, mails: [] })
    return NextResponse.json({ mailbox: { address: box.account_email, provider: box.provider }, mails: await formMails(db, who) })
  } catch (err) {
    console.error('[website-forms] emails were not read:', err instanceof Error ? err.message : err)
    return serverError('Your emails didn’t load just now.')
  }
}
