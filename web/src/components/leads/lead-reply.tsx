'use client'

/**
 * The reply waiting for the person's yes, on a lead's page. Nothing is sent
 * without a press of the button here.
 *
 *   • an email lead: the draft on their thread. "Email Marcus" sends exactly
 *     the words on screen, from the mailbox they wrote to;
 *   • someone from the website: an email to the address they typed;
 *   • someone who texted the business's number: a text back from it;
 *   • a caller: the words to copy into a text or say on the phone, then "I
 *     answered" stops the clock;
 *   • no reply written yet: "Write a reply".
 *
 * When it can't go out, the reply stays, it is still the person's turn and
 * the clock keeps running.
 */
import * as React from 'react'
import { Copy, Loader2, Phone, Send, Sparkles } from 'lucide-react'
import { unlessShown } from '@/lib/no-ai'
import { toast } from '@/lib/toast'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { Textarea } from '@/components/ui/textarea'
import { LeadClockChip } from '@/components/views/list/lead-cell'
import { LEAD_CHIP } from './lead-cards'
import { firstName, leadClock, type LeadDetail } from '@/lib/leads/types'
import { useMinute } from './use-leads'

type Busy = 'send' | 'write' | 'answered' | 'save' | null

export function LeadReplyCard({
  contactId,
  name,
  phone,
  lead,
  onLead,
  onChanged,
}: {
  contactId: string
  name: string
  phone: string | null
  lead: LeadDetail
  onLead: (lead: LeadDetail | null) => void
  /** The contact changed with it (its follow-up date, its activity). */
  onChanged: () => void
}) {
  const now = useMinute()
  const [editing, setEditing] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<Busy>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const replyKey = `${lead.reply?.draft_id ?? ''}:${lead.reply?.text ?? ''}`
  // Another draft came in under the person's eyes: what they were typing is of the old one, and stays until they are done.
  React.useEffect(() => setFailed(null), [replyKey])

  if (lead.group !== 'yours') return null
  const reply = lead.reply
  const first = firstName(name)
  const clock = leadClock(lead, now, lead.nudge_minutes)

  const call = async (kind: Exclude<Busy, null>, path: string, body?: unknown, method = 'POST'): Promise<boolean> => {
    setBusy(kind)
    setFailed(null)
    try {
      const res = await fetch(`/api/account/leads/${contactId}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      const json = (await res.json().catch(() => ({}))) as { lead?: LeadDetail | null; error?: string }
      if (!res.ok) {
        setFailed(unlessShown(json.error ?? 'That didn’t work. Try again'))
        // What the server knows now (someone else answered, or it may have gone out).
        if (kind === 'send') onChanged()
        return false
      }
      if (json.lead !== undefined) onLead(json.lead)
      return true
    } catch {
      setFailed('Could not reach the server. Your reply is saved')
      return false
    } finally {
      setBusy(null)
    }
  }

  const send = async () => {
    if (!reply || reply.kind === 'copy') return
    if (await call('send', '/send', { draft_id: reply.draft_id, text: reply.text, ...(reply.maybe_sent ? { again: true } : {}) })) {
      toast.success(`Sent to ${first}`)
      onChanged()
    }
  }
  const answered = async () => {
    if (await call('answered', '/answered')) onChanged()
  }
  const save = async () => {
    const text = (editing ?? '').trim()
    if (!text || !reply) return
    // On a mail thread it is a draft; every other reply is kept on the lead.
    if (!reply.draft_id) {
      if (await call('save', '', { reply_text: text }, 'PATCH')) setEditing(null)
      return
    }
    setBusy('save')
    setFailed(null)
    try {
      const res = await fetch(`/api/account/email/drafts/${reply.draft_id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        // No HTML: the send makes it from these words.
        body: JSON.stringify({ body_text: text, body_html: null }),
      })
      if (!res.ok) return setFailed('Your change wasn’t saved. Try again')
      onLead({ ...lead, reply: { ...reply, text, needs_input: /\[NEEDS INPUT\b/i.test(text) } })
      setEditing(null)
    } catch {
      setFailed('Could not reach the server. Your change isn’t saved')
    } finally {
      setBusy(null)
    }
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply?.text ?? '')
      toast.success('Copied')
    } catch {
      setFailed('The browser didn’t let it be copied. Select the words instead')
    }
  }

  const byPhone = !reply || reply.kind === 'copy'
  const verb = reply?.kind === 'text' ? 'Text' : 'Email'
  // A caller nobody named goes by their number.
  const named = /\p{L}/u.test(first)
  const question = !reply
    ? `It’s your turn to answer ${first}`
    : reply.kind === 'copy'
      ? `${named ? `${first}’s` : 'The'} reply is ready to send from your phone`
      : reply.needs_input
        ? `Fill in the reply to ${first}`
        : `${verb} ${named ? first : 'them'} this reply?`
  const callButton = phone && (
    <Button size="sm" variant="secondary" asChild>
      <a href={`tel:${phone.replace(/[^\d+]/g, '')}`}>
        <Phone />
        {reply && reply.kind !== 'copy' ? 'I’ll call instead' : named ? `Call ${first}` : 'Call'}
      </a>
    </Button>
  )

  return (
    <section data-lead-reply={reply?.kind ?? 'none'} aria-label={reply ? 'Waiting for your yes' : 'Waiting for your answer'} className="space-y-3 rounded-xl border border-border bg-muted/30 p-4">
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {/* The agent wrote the reply. */}
        {reply && <AgentOrb state="resting" />}
        <p className="min-w-0 flex-1 text-sm font-medium max-sm:basis-[calc(100%-2rem)]">{question}</p>
        {clock && <LeadClockChip clock={clock} chipClass={LEAD_CHIP} />}
      </div>

      {reply &&
        (editing !== null ? (
          <Textarea aria-label="Reply" autoFocus value={editing} maxLength={4000} onChange={(e) => setEditing(e.target.value)} className="min-h-28 bg-background text-sm leading-relaxed" />
        ) : (
          // `ph-no-capture`: a draft to a customer; session replay blocks it.
          <p data-lead-reply-text="" className="ph-no-capture whitespace-pre-wrap break-words text-sm leading-relaxed">
            {reply.text}
          </p>
        ))}

      {reply && !failed && (reply.maybe_sent || reply.stale) && (
        <p className="text-sm text-muted-foreground">
          {reply.maybe_sent ? `This may have gone out already. ${reply.kind === 'text' ? 'Ask them' : 'Look in your sent mail'} before you send it again` : `${first} wrote again after you changed this. Read it once more before you send it`}
        </p>
      )}

      {failed && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {failed}
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2">
        {editing !== null ? (
          <>
            <Button size="sm" onClick={() => void save()} disabled={!!busy || !editing.trim()}>
              Save
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setEditing(null)} disabled={!!busy}>
              Cancel
            </Button>
          </>
        ) : !reply ? (
          <>
            {lead.mine && (
              <Button size="sm" onClick={() => void call('write', '/reply')} disabled={!!busy}>
                {busy === 'write' ? <Loader2 className="animate-spin" /> : <Sparkles />}
                {busy === 'write' ? 'Writing…' : 'Write a reply'}
              </Button>
            )}
            {callButton}
            <Button size="sm" variant="ghost" onClick={() => void answered()} disabled={!!busy}>
              I answered
            </Button>
          </>
        ) : reply.kind === 'copy' ? (
          <>
            <Button size="sm" onClick={() => void copy()} disabled={reply.needs_input}>
              <Copy />
              Copy the text
            </Button>
            {callButton}
            <Button size="sm" variant="ghost" onClick={() => setEditing(reply.text)} disabled={!!busy}>
              Edit
            </Button>
            <Button size="sm" variant="ghost" onClick={() => void answered()} disabled={!!busy}>
              I answered
            </Button>
          </>
        ) : (
          <>
            <Button size="sm" onClick={() => void send()} disabled={!!busy || reply.needs_input}>
              {busy === 'send' ? <Loader2 className="animate-spin" /> : <Send />}
              {reply.maybe_sent ? 'Send again' : `${verb} ${named ? first : 'them'}`}
            </Button>
            <Button size="sm" variant="secondary" onClick={() => setEditing(reply.text)} disabled={!!busy}>
              Edit
            </Button>
            {callButton}
            <Button size="sm" variant="ghost" onClick={() => void answered()} disabled={!!busy}>
              I answered
            </Button>
          </>
        )}
        {reply?.to && <span className="ml-auto min-w-0 break-words text-right text-xs text-muted-foreground">{byPhone ? reply.to : `To ${reply.to}${reply.cc ? `, copy to ${reply.cc}` : ''}${reply.kind === 'text' ? ', the number they texted from' : ''}`}</span>}
      </div>

      {lead.quote && <p className="break-words border-t border-border pt-3 text-xs text-muted-foreground">Quote from your website: {lead.quote}</p>}
    </section>
  )
}
