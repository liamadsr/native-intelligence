import { createClient } from '@/lib/supabase/server'
import { getCurrentWorkspaceId } from '@/lib/workspace'
import { sendEmail } from '@/lib/crm/email-client'
import { getServiceClient } from '@/lib/admin'
import { followUpAfterSend } from '@/lib/email/return-store'
import { parseReturn } from '@/lib/email/returns'
import { htmlToPlainText } from '@/lib/email/plain-text-to-html'
import { mailboxAddresses } from '@/lib/email/reply-policy'
import { claimSteps, dropOffered, finishSteps, stepsFit } from '@/lib/email/step-store'
import { ownHtml, ownWords, parseStepIds } from '@/lib/email/steps'
import { parseComposeAttachments } from '@/lib/email/compose-attachments'
import { after, NextResponse, type NextRequest } from 'next/server'

// The steps ticked under a reply run after it has gone, and after the answer (`after`).
export const maxDuration = 90

export async function POST(request: NextRequest) {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })

  const workspaceId = await getCurrentWorkspaceId()
  if (!workspaceId) return NextResponse.json({ error: 'No workspace' }, { status: 400 })

  const body = await request.json()

  if (!body.to?.length) {
    return NextResponse.json({ error: 'Recipients required' }, { status: 400 })
  }

  if (!body.subject && !body.thread_id) {
    return NextResponse.json({ error: 'Subject required for new emails' }, { status: 400 })
  }

  // The steps ticked under it: ids only, or nothing is sent.
  const steps = parseStepIds(body.steps)
  if (!steps) return NextResponse.json({ error: 'Check the steps under the reply' }, { status: 400 })

  const scope = { userId: user.id, workspaceId, threadId: typeof body.thread_id === 'string' ? body.thread_id : '' }
  if (steps.length) {
    // What is ticked is what this email says, to the people it goes to. Otherwise nothing is sent.
    const recipients = mailboxAddresses([body.to, body.cc, body.bcc].flat().filter((r) => typeof r === 'string').join(', '))
    if (!(await stepsFit(getServiceClient(), scope, steps, { words: ownWords(htmlToPlainText(ownHtml(String(body.body_html ?? '')))), recipients }))) {
      return NextResponse.json({ error: 'The steps no longer match your reply. Look at them again, then send.' }, { status: 409 })
    }
  }

  // Files from Mail's composer: well-formed and within its limits, or nothing is sent.
  const attachments = parseComposeAttachments(body.attachments)
  if (attachments === 'invalid') {
    return NextResponse.json({ error: 'Check the attachments: 10 files, 3 MB each and 6 MB in all at most' }, { status: 400 })
  }

  try {
    const result = await sendEmail(user.id, workspaceId, {
      thread_id: body.thread_id,
      in_reply_to_message_id: body.in_reply_to_message_id,
      to: body.to,
      cc: body.cc,
      bcc: body.bcc,
      subject: body.subject || '',
      body_html: body.body_html || '',
      body_text: body.body_text,
      draft_id: body.draft_id,
      provider_draft_id: body.provider_draft_id,
      // The From mailbox picked in the composer; sendEmail checks it is the
      // caller's own email account. Unset falls back to the default mailbox.
      account_id: typeof body.account_id === 'string' && body.account_id ? body.account_id : undefined,
      ...(attachments.length ? { attachments } : {}),
    })

    // The person asked for it back if nobody answers (Mail's follow-ups).
    await followUpAfterSend(getServiceClient(), { userId: user.id, threadId: result.thread_id ?? body.thread_id, messageId: result.message_id, accountId: typeof body.account_id === 'string' ? body.account_id : null, request: parseReturn(body.follow_up) })

    if (!steps.length) {
      if (scope.threadId) await dropOffered(getServiceClient(), scope)
      return NextResponse.json(result)
    }
    // It has gone: that is said now, whatever happens to the steps.
    const taken = await claimSteps(getServiceClient(), scope, steps)
    if (taken.steps.length === steps.length) await dropOffered(getServiceClient(), scope)
    if (taken.rows.length) after(() => finishSteps(getServiceClient(), scope, taken.rows))
    return NextResponse.json({ ...result, steps: taken.steps })
  } catch (e) {
    const message = e instanceof Error ? e.message : 'Failed to send email'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
