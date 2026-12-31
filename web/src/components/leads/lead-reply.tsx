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
 *   • no reply written yet: "Write a reply";
 *   • one being written right now, by the person's press or the agent's own:
 *     it says so, with a Stop that throws it away;
 *   • one that didn't reach them: why, the words, and the other ways.
 *
 * When it can't go out, the reply stays, it is still the person's turn and
 * the clock keeps running. On a phone the card is the page, and its buttons
 * stand at the bottom of the screen (`foot`).
 */
import * as React from 'react'
import { createPortal } from 'react-dom'
import { Copy, Loader2, Phone, Send, Sparkles, TriangleAlert } from 'lucide-react'
import { unlessShown } from '@/lib/no-ai'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { useIsMobile } from '@/hooks/use-mobile'
import { AgentOrb } from '@/components/agent-orb/agent-orb'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { LeadClockChip } from '@/components/views/list/lead-cell'
import { CARD, CARD_TEXT, CARD_TITLE, LEAD_CHIP, PILL } from './lead-cards'
import { canTryAgain, failureWords } from '@/lib/leads/failure'
import { firstName, leadClock, type LeadDetail } from '@/lib/leads/types'
import { useMinute } from './use-leads'

/** On a phone: the first button across, the others two by two, a third across again. */
const WIDE = 'max-md:col-span-2'
const GHOST = cn(PILL, 'max-md:bg-secondary')

type Busy = 'send' | 'write' | 'stop' | 'answered' | 'save' | null

export function LeadReplyCard({
  contactId,
  name,
  phone,
  lead,
  onLead,
  onChanged,
  foot = null,
}: {
  contactId: string
  name: string
  phone: string | null
  lead: LeadDetail
  onLead: (lead: LeadDetail | null) => void
  /** The contact changed with it (its follow-up date, its activity). */
  onChanged: () => void
  /** The bottom of the page on a phone, for the buttons. */
  foot?: HTMLElement | null
}) {
  const now = useMinute()
  const [editing, setEditing] = React.useState<string | null>(null)
  const [busy, setBusy] = React.useState<Busy>(null)
  const [failed, setFailed] = React.useState<string | null>(null)
  const [number, setNumber] = React.useState<string | null>(null)
  /** The write the person started and has not stopped. */
  const writing = React.useRef(0)
  const phoneSized = useIsMobile()
  const replyKey = `${lead.reply?.draft_id ?? ''}:${lead.reply?.text ?? ''}`
  // Another draft came in under the person's eyes: what they were typing is of the old one, and stays until they are done.
  React.useEffect(() => setFailed(null), [replyKey, lead.failed])

  if (lead.group !== 'yours') return null
  const reply = lead.reply
  const first = firstName(name)
  const clock = leadClock(lead, now, lead.nudge_minutes)

  const call = async (kind: Exclude<Busy, null>, path: string, body?: unknown, method = 'POST'): Promise<boolean> => {
    // A write the person stopped answers to nobody.
    const run = kind === 'write' || kind === 'stop' ? ++writing.current : 0
    const stale = () => run !== 0 && run !== writing.current
    setBusy(kind)
    setFailed(null)
    try {
      const res = await fetch(`/api/account/leads/${contactId}${path}`, {
        method,
        ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
      })
      const json = (await res.json().catch(() => ({}))) as { lead?: LeadDetail | null; error?: string }
      if (!res.ok) {
        if (stale()) return false
        setFailed(unlessShown(json.error ?? 'That didn’t work. Try again'))
        // What the server knows now (someone else answered, or it may have gone out).
        if (kind === 'send') onChanged()
        return false
      }
      if (stale()) return false
      if (json.lead !== undefined) onLead(json.lead)
      return true
    } catch {
      if (stale()) return false
      setFailed('Could not reach the server. Your reply is saved')
      return false
    } finally {
      if (!stale()) setBusy(null)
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
  const saveNumber = async () => {
    if (await call('save', '', { phone: number }, 'PATCH')) setNumber(null)
  }
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reply?.text ?? '')
      toast.success('Copied')
    } catch {
      setFailed('The browser didn’t let it be copied. Select the words instead')
    }
  }

  const to = !reply?.to ? null : reply.kind === 'copy' ? reply.to : `To ${reply.to}${reply.cc ? `, copy to ${reply.cc}` : ''}`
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
  const dial = lead.phone ?? phone
  const didntReach = reply && lead.failed ? lead.failed : null

  const callButton = (label: string, variant: 'default' | 'secondary' | 'ghost', className?: string) =>
    dial && (
      <Button className={cn(variant === 'ghost' ? GHOST : PILL, className)} variant={variant} asChild>
        <a href={`tel:${dial.replace(/[^\d+]/g, '')}`}>
          {variant !== 'ghost' && <Phone />}
          {label}
        </a>
      </Button>
    )
  const callThem = named ? `Call ${first}` : 'Call'
  const answeredButton = (
    <Button className={cn(PILL, WIDE)} variant="ghost" onClick={() => void answered()} disabled={!!busy}>
      I answered
    </Button>
  )
  const editButton = (variant: 'secondary' | 'ghost') => reply && (
    <Button className={variant === 'ghost' ? GHOST : PILL} variant={variant} onClick={() => setEditing(reply.text)} disabled={!!busy}>
      Edit
    </Button>
  )
  const sendButton = (label: string, className: string, variant: 'default' | 'ghost' = 'default') => (
    <Button className={cn(variant === 'ghost' ? GHOST : PILL, className)} variant={variant} onClick={() => void send()} disabled={!!busy || reply?.needs_input}>
      {busy === 'send' ? <Loader2 className="animate-spin" /> : variant === 'default' && <Send />}
      {label}
    </Button>
  )

  if (busy === 'write' || busy === 'stop' || (lead.writing && !reply)) {
    return (
      <section data-lead-reply="writing" aria-label="Your agent is working on this lead" className={cn(CARD, 'flex-row items-center max-md:flex-wrap')}>
        <AgentOrb state="working" size={40} />
        <div role="status" aria-live="polite" className="min-w-0 flex-1">
          <p className={CARD_TITLE}>Writing a reply{named ? ` to ${first}` : ''}</p>
          <p className="text-sm leading-[22px] text-muted-foreground max-md:text-base max-md:leading-6">It comes to you first. Nothing goes out without your yes.</p>
        </div>
        {lead.mine && (
          <Button className="h-7 rounded-full px-3 text-xs shadow-none max-md:h-11 max-md:w-full max-md:text-base" variant="secondary" onClick={() => void call('stop', '/reply', undefined, 'DELETE')} disabled={busy === 'stop'}>
            Stop
          </Button>
        )}
      </section>
    )
  }

  const buttons = (
    <div data-lead-acts="" className="flex flex-wrap items-center gap-2 max-md:grid max-md:w-full max-md:grid-cols-2">
      {editing !== null ? (
        <>
          <Button className={cn(PILL, WIDE)} onClick={() => void save()} disabled={!!busy || !editing.trim()}>
            Save
          </Button>
          <Button className={cn(PILL, WIDE)} variant="ghost" onClick={() => setEditing(null)} disabled={!!busy}>
            Cancel
          </Button>
        </>
      ) : number !== null ? (
        <>
          <Button className={cn(PILL, WIDE)} onClick={() => void saveNumber()} disabled={!!busy || !number.trim()}>
            Use this number
          </Button>
          <Button className={cn(PILL, WIDE)} variant="ghost" onClick={() => setNumber(null)} disabled={!!busy}>
            Cancel
          </Button>
        </>
      ) : !reply ? (
        <>
          {lead.mine && (
            <Button className={cn(PILL, WIDE)} onClick={() => void call('write', '/reply')} disabled={!!busy}>
              <Sparkles />
              Write a reply
            </Button>
          )}
          {callButton(callThem, 'secondary', WIDE)}
          {answeredButton}
        </>
      ) : didntReach && lead.mine && reply.kind !== 'copy' ? (
        <>
          {/* A text that can't arrive: the phone comes first. Anything that can go again is one press away. */}
          {reply.kind === 'email' || !dial ? canTryAgain(didntReach) && sendButton('Try again', WIDE) : callButton(callThem, 'default', WIDE)}
          <Button className={PILL} variant="secondary" onClick={() => void copy()}>
            Copy the words
          </Button>
          {reply.kind === 'email' || canTryAgain(didntReach) ? (
            reply.kind === 'email' || !dial ? editButton('ghost') : sendButton('Try again', '', 'ghost')
          ) : (
            <Button className={GHOST} variant="ghost" onClick={() => setNumber('')} disabled={!!busy}>
              Use another number
            </Button>
          )}
          {answeredButton}
        </>
      ) : reply.kind === 'copy' ? (
        <>
          <Button className={cn(PILL, WIDE)} onClick={() => void copy()} disabled={reply.needs_input}>
            <Copy />
            Copy the text
          </Button>
          {callButton(callThem, 'secondary', !lead.mine ? WIDE : undefined)}
          {editButton(dial ? 'ghost' : 'secondary')}
          {answeredButton}
        </>
      ) : (
        <>
          {sendButton(reply.maybe_sent ? 'Send again' : `${verb} ${named ? first : 'them'}`, WIDE)}
          {editButton('secondary')}
          {callButton('I’ll call instead', 'ghost')}
          {answeredButton}
        </>
      )}
      {to && !didntReach && number === null && <span className="ml-auto min-w-0 break-words text-right text-xs text-muted-foreground max-md:hidden">{to}</span>}
    </div>
  )

  return (
    <section data-lead-reply={didntReach ? 'failed' : (reply?.kind ?? 'none')} aria-label={reply ? 'Waiting for your yes' : 'Waiting for your answer'} className={CARD}>
      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1.5">
        {didntReach ? <TriangleAlert aria-hidden className="size-[18px] shrink-0 text-amber-700 dark:text-amber-400" /> : reply && <span className="flex max-md:hidden"><AgentOrb state="resting" /></span>}
        <p className={CARD_TITLE}>{didntReach ? `Your ${reply!.kind === 'email' ? 'email' : 'text'} didn’t reach ${named ? first : 'them'}` : question}</p>
        {clock && <LeadClockChip clock={clock} chipClass={cn(LEAD_CHIP, 'max-md:hidden')} />}
      </div>
      {didntReach && (
        <p role="status" className={CARD_TEXT}>
          {failureWords(didntReach, reply!.to)}
        </p>
      )}

      {reply &&
        (editing !== null ? (
          <Textarea aria-label="Reply" autoFocus value={editing} maxLength={4000} onChange={(e) => setEditing(e.target.value)} className="min-h-28 rounded-[18px] bg-background px-3.5 py-3 text-sm leading-[22px] max-md:text-base max-md:leading-6" />
        ) : (
          // `ph-no-capture`: a draft to a customer; session replay blocks it.
          <p data-lead-reply-text="" className="ph-no-capture whitespace-pre-wrap break-words rounded-[18px] bg-muted px-3.5 py-3 text-sm leading-[22px] max-md:rounded-[20px] max-md:px-4 max-md:py-3.5 max-md:text-base max-md:leading-6">
            {reply.text}
          </p>
        ))}
      {to && !didntReach && <p className="break-words text-[13px] text-muted-foreground md:hidden">{to}</p>}

      {number !== null && (
        <Input type="tel" autoFocus autoComplete="off" aria-label={`Another number for ${first}`} placeholder={`Another number for ${named ? first : 'them'}`} value={number} onChange={(e) => setNumber(e.target.value)} onKeyDown={(e) => e.key === 'Enter' && number.trim() && !busy && void saveNumber()} className="max-w-72 max-md:h-[50px] max-md:max-w-none max-md:text-base" />
      )}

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

      {phoneSized && foot ? createPortal(buttons, foot) : buttons}

      {lead.quote && <p className="break-words border-t border-border pt-3 text-xs text-muted-foreground">Quote from your website: {lead.quote}</p>}
    </section>
  )
}
