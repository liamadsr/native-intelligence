'use client'

/**
 * Mail's composer: Reply, Reply all, Forward and New email, written by the
 * person, in the thread (under its last message) or on its own. To, Cc and
 * Bcc are theirs to change; the message is rich text (compose-editor.tsx);
 * the subject and the threading come from what is replied to
 * (src/lib/email/compose.ts).
 *
 *  - Send goes through POST /api/account/email/send (sendEmail), from the
 *    thread's own mailbox, after a few seconds of "Sending… Undo"
 *    (src/lib/email/undo-send.ts): Undo brings it back here, and nothing left.
 *  - Send later schedules it (POST /api/account/email/scheduled: saved as a
 *    draft in the mailbox, threaded for a reply, sent at the time).
 *  - Save draft puts it in the mailbox as a draft (POST save-draft, threaded
 *    for a reply), where the thread shows it with its own Send and Edit.
 *  - Files go with it (3 MB each, 6 MB in all: compose-attachments.ts).
 *  - Draft with AI fills it from the thread's AI draft when there is one (the
 *    person reviews it and sends it; that draft is replaced), or asks the chat
 *    to write one (lib/email/reply-in-chat.ts), which fills it in when it lands.
 *
 * Keys: ⌘/Ctrl+Enter sends; Esc closes it, keeping what is written (for this
 * person in this browser, src/lib/email/compose-drafts.ts) for next time.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { toast } from '@/lib/toast'
import {
  Bold,
  ChevronDown,
  CornerUpLeft,
  FileText,
  Forward,
  Italic,
  Link2,
  List,
  ListOrdered,
  Loader2,
  Paperclip,
  Reply,
  ReplyAll,
  Send,
  Sparkles,
  Trash2,
  Type,
  X,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import {
  composeDraftBody,
  composeProblem,
  composeScheduleBody,
  composeSendBody,
  composeStart,
  editorIsEmpty,
  forwardQuoteHtml,
  noReplyRecipients,
  type ComposeMode,
  type ComposeSendInput,
  type ComposeSource,
} from '@/lib/email/compose'
import { attachmentsProblem, base64Bytes, type ComposeAttachmentWire } from '@/lib/email/compose-attachments'
import { clearComposeDraft, readComposeDraft, writeComposeDraft } from '@/lib/email/compose-drafts'
import { asksSomething, followUpChoices, returnDay } from '@/lib/email/returns'
import { htmlToPlainText, plainTextToHtml } from '@/lib/email/plain-text-to-html'
import { scheduleSend } from '@/lib/email/send-later'
import { ownHtml, ownWords, sendWords, stillInvites, stillSays, type MailStep } from '@/lib/email/steps'
import { queueSend, UNDO_SEND_MS } from '@/lib/email/undo-send'
import { EmailRecipientInput } from './email-recipient-input'
import { ComposeEditor, sanitizeComposeHtml, type ComposeEditorHandle } from './compose-editor'
import { recipientOf } from '@/lib/snippets/fill-ins'
import { sanitizeEmailHtml } from './email-sanitize'
import { SEND_PILL, SendLaterButton } from './send-later-button'
import { formatFileSize } from './email-attachments'
import { StepTicks } from './lanes/reply-steps'
import { FollowUpPicker } from './lanes/return-picker'
import { anotherLayerOwnsKeys, useModKeyLabel } from '@/lib/hotkeys'

/** An AI-written draft on the thread, as the thread view has it. */
export interface ComposeAiDraft {
  /** Its mailbox message id (what the send replaces). */
  id: string
  to: ReadonlyArray<{ email: string }>
  cc: ReadonlyArray<{ email: string }>
  subject: string
  bcc?: ReadonlyArray<{ email: string }>
  bodyHtml: string | null
  bodyText: string | null
}

export interface EmailComposerProps {
  mode: ComposeMode
  /** The message replied to or forwarded (null: a new email). */
  source: ComposeSource | null
  /** The thread it is on (a reply threads on it). */
  threadId?: string | null
  /** The mailbox it goes out from (the thread's own; New email's From). */
  accountId?: string | null
  /** That mailbox's address, shown as From. */
  fromAddress?: string | null
  /** New email: the mailboxes it can go from (a picker when there are two or more). */
  fromOptions?: ReadonlyArray<{ id: string; email: string }>
  onFromChange?: (accountId: string) => void
  /** The person's own addresses, lowercase: never replied to, shown as Me. */
  ownAddresses: ReadonlySet<string>
  /** Where what is written is kept when the composer closes (compose-drafts.ts). */
  draftKey: string
  /** Reply ↔ Reply all ↔ Forward, from the composer's own switch. */
  onModeChange?: (mode: Exclude<ComposeMode, 'new'>) => void
  /** The thread's AI draft, when it has one: Draft with AI fills the composer from it. */
  aiDraft?: ComposeAiDraft | null
  /** Ask the chat to draft it (none: Draft with AI only uses a draft that exists). */
  onRequestAiDraft?: () => void
  /** Send was pressed: the composer can close (it goes once the Undo time is up). */
  onSent?: (sent: { steps: readonly MailStep[]; back: Date | null; always?: boolean }) => void
  /** It went: the mailbox has it. */
  onDelivered?: (result: { message_id?: string; thread_id?: string | null; steps?: MailStep[] }, sent: { steps: readonly MailStep[] }) => void
  /** Undo (or a failed send): open the composer again; what was written is there. */
  onReopen?: () => void
  /** It did not go: what was written is still kept. */
  onSendFailed?: () => void
  /** Saved as a draft in the mailbox, or scheduled. */
  onSavedToMailbox?: () => void
  /** Closed without sending (what is written is kept). */
  onClose: () => void
  /** Thrown away (what is written is cleared). */
  onDiscard?: () => void
  /** How long Undo is offered (tests: 0). */
  undoMs?: number
  autoFocus?: boolean
  className?: string
  /** Drawn as the open email's reply card (lanes/open-email.tsx): the same composer, with one black button that says what it does. */
  wide?: ComposerWide
}

export interface ComposerWide {
  /** Opens with the thread's draft in it. */
  fromDraft: boolean
  /** Days until an email that asks something comes back by itself; null: never. Unset: this send asks for nothing back. */
  followUpDays?: number | null
  /** Its page is the one in front (Mail stays mounted behind the others): ⌘↵ counts with the focus nowhere. */
  inFront?: () => boolean
  /** What the button says. */
  sendLabel?: string
  /** What it is called, and what stands after the name: "Follow-up to Theo in the same thread". */
  kind?: string
  note?: string
  /** It is right there, unasked: an Edit button in place of the ×. */
  edit?: boolean
  /** At the end of the footer, in place of Later. */
  beside?: ReactNode
  /** Beside the words: the day, or who it goes to. */
  aside?: ReactNode
  /** What the reply promises, done with its Send when ticked (lib/email/steps.ts). */
  steps?: { offered: readonly MailStep[]; ticks: Readonly<Record<string, boolean>>; tick: (id: string, on: boolean) => void; take: (ids: readonly string[]) => void }
  /** An address as people say it: a first name. */
  nameOf: (email: string) => string
}

const MODE_LABEL: Record<ComposeMode, string> = {
  reply: 'Reply',
  replyAll: 'Reply all',
  forward: 'Forward',
  new: 'New email',
}
const MODE_ICON = { reply: Reply, replyAll: ReplyAll, forward: Forward } as const

const addressesOf = (list: ReadonlyArray<{ email: string }>) => list.map((r) => r.email.toLowerCase()).filter(Boolean)

/** A file as the browser gives it, read to base64. */
function readFile(file: File): Promise<ComposeAttachmentWire> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(reader.error ?? new Error('read failed'))
    reader.onload = () => {
      const url = String(reader.result ?? '')
      resolve({
        name: file.name || 'attachment',
        mime_type: file.type || 'application/octet-stream',
        content_base64: url.slice(url.indexOf(',') + 1),
      })
    }
    reader.readAsDataURL(file)
  })
}

const NO_STEPS: readonly MailStep[] = []

/** An AI draft's words as the editor takes them. */
function aiDraftHtml(draft: ComposeAiDraft): string {
  // An empty line is an empty paragraph to the editor: a <br> in one would draw two.
  const lines = (html: string) => html.replace(/<(p|div)>\s*<br\s*\/?>\s*<\/\1>/gi, '<p></p>')
  if (draft.bodyHtml) return lines(sanitizeComposeHtml(draft.bodyHtml))
  return lines(plainTextToHtml(draft.bodyText ?? '').replace(/^<div[^>]*>/, '').replace(/<\/div>$/, ''))
    .replace(/<div>/g, '<p>')
    .replace(/<\/div>/g, '</p>')
}

export function EmailComposer({
  mode,
  source,
  threadId = null,
  accountId = null,
  fromAddress = null,
  fromOptions,
  onFromChange,
  ownAddresses,
  draftKey,
  onModeChange,
  aiDraft = null,
  onRequestAiDraft,
  onSent,
  onDelivered,
  onReopen,
  onSendFailed,
  onSavedToMailbox,
  onClose,
  onDiscard,
  undoMs = UNDO_SEND_MS,
  autoFocus = true,
  className,
  wide,
}: EmailComposerProps) {
  const start = useMemo(() => composeStart(mode, source, ownAddresses), [mode, source, ownAddresses])
  // What this person left here last time, for this same message and mode.
  const kept = useMemo(() => {
    const draft = readComposeDraft(draftKey)
    return draft && draft.mode === start.mode && draft.sourceId === (source?.id ?? null) ? draft : null
  }, [draftKey, start.mode, source?.id])

  // The thread's draft, when the card opens on it: untouched, it is not kept here (it is in the mailbox).
  const [opened] = useState(() => (wide?.fromDraft && !kept && aiDraft ? { id: aiDraft.id, html: aiDraftHtml(aiDraft), to: addressesOf(aiDraft.to), cc: addressesOf(aiDraft.cc), bcc: addressesOf(aiDraft.bcc ?? []), subject: aiDraft.subject.trim() } : null))
  const [to, setTo] = useState<string[]>(kept?.to ?? (opened?.to.length ? opened.to : start.to))
  const [cc, setCc] = useState<string[]>(kept?.cc ?? (opened?.cc.length ? opened.cc : start.cc))
  const [bcc, setBcc] = useState<string[]>(kept?.bcc ?? opened?.bcc ?? start.bcc)
  const [showCc, setShowCc] = useState(cc.length > 0)
  const [showBcc, setShowBcc] = useState(bcc.length > 0)
  const [subject, setSubject] = useState(kept?.subject ?? (opened?.subject || start.subject))
  const [editingSubject, setEditingSubject] = useState(start.mode === 'forward' || start.mode === 'new')
  const [html, setHtml] = useState(kept?.html ?? opened?.html ?? '')
  const [files, setFiles] = useState<ComposeAttachmentWire[]>(kept?.files ?? [])
  const [replacesDraftId, setReplacesDraftId] = useState<string | null>(kept?.replacesDraftId ?? (wide?.fromDraft ? (aiDraft?.id ?? null) : null))
  // Waiting for the chat's draft (Draft with AI with none on the thread yet).
  const [aiWaitingSince, setAiWaitingSince] = useState<string | null>(null)
  const [busy, showBusy] = useState<null | 'saving' | 'scheduling'>(null)
  // Known at once, not a render later: an email that is being scheduled is never sent as well.
  const busyRef = useRef(false)
  const formRef = useRef<HTMLDivElement>(null)
  const setBusy = useCallback((now: null | 'saving' | 'scheduling') => {
    busyRef.current = now !== null
    showBusy(now)
  }, [])
  const [linkOpen, setLinkOpen] = useState(false)
  const [linkValue, setLinkValue] = useState('')
  const editorRef = useRef<ComposeEditorHandle>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  const quoteHtml = useMemo(
    () => (start.mode === 'forward' && source ? forwardQuoteHtml(source, sanitizeEmailHtml) : null),
    [start.mode, source],
  )
  const fileSizes = files.map((f) => ({ name: f.name, size: base64Bytes(f.content_base64) }))
  const filesIssue = attachmentsProblem(fileSizes)
  const problem = composeProblem({ to, cc, bcc, subject }, html.length, start.mode) ?? filesIssue
  const noReply = start.mode === 'reply' || start.mode === 'replyAll' ? noReplyRecipients(to) : []

  // Back if nobody answers (lib/email/returns.ts): by itself when the words ask something, else when the person says so.
  const [askedBack, setAskedBack] = useState<Date | null | undefined>(kept?.back === undefined ? undefined : kept.back && Date.parse(kept.back) > Date.now() ? new Date(kept.back) : null)
  /** Back on that day, answered or not. */
  const [always, setAlways] = useState(!!kept?.backAlways)
  const [pickingBack, setPickingBack] = useState(false)
  const days = wide?.followUpDays
  const backAt = days === undefined ? null : askedBack !== undefined ? askedBack : days && asksSomething(htmlToPlainText(html)) ? followUpChoices(new Date(), days)[0].at : null
  const backAtRef = useRef(backAt)
  backAtRef.current = backAt
  const backBody = (until: Date) => (askedBack && always ? { kind: 'snooze', until: until.toISOString(), sooner: false } : { kind: 'follow_up', until: until.toISOString() })
  const backBodyRef = useRef(backBody)
  backBodyRef.current = backBody

  // The steps ticked, and only those the words still promise, with everyone they invite still on the email.
  const steps = useMemo(() => (start.mode === 'reply' || start.mode === 'replyAll' ? (wide?.steps?.offered ?? NO_STEPS) : NO_STEPS), [start.mode, wide?.steps?.offered])
  const words = useMemo(() => (steps.length ? ownWords(htmlToPlainText(ownHtml(html))) : ''), [steps, html])
  const ticks = wide?.steps?.ticks
  const stepOff = useCallback((s: MailStep) => (!stillSays(words, s.quote) ? 'Your reply no longer says this' : !stillInvites(s.invites, [...to, ...cc, ...bcc]) ? 'Someone it invites is no longer on this email' : null), [words, to, cc, bcc])
  const ticked = useMemo(() => steps.filter((s) => ticks?.[s.id] && !stepOff(s)), [steps, ticks, stepOff])
  const tickedRef = useRef(ticked)
  tickedRef.current = ticked
  const take = wide?.steps?.take
  useEffect(() => take?.(ticked.map((s) => s.id)), [take, ticked])

  // What is written, kept as it changes: closing the tab keeps it too.
  const back = askedBack && askedBack.toISOString()
  const backAlways = !!askedBack && always
  const latest = useRef({ to, cc, bcc, subject, html, files, replacesDraftId, back, backAlways })
  latest.current = { to, cc, bcc, subject, html, files, replacesDraftId, back, backAlways }
  // Discarded, saved to the mailbox or set to go later: no longer kept here, unless something is written after.
  const finished = useRef(false)
  const keep = useCallback(
    (editorHtml?: string) => {
      if (finished.current) return
      const now = { ...latest.current, html: editorHtml ?? latest.current.html }
      const first = opened ?? { ...start, bcc: [], html: '' }
      const written =
        (opened ? now.html !== opened.html : !editorIsEmpty(now.html)) ||
        now.subject !== (first.subject || start.subject) ||
        now.to.join() !== (first.to.length ? first.to : start.to).join() ||
        now.cc.join() !== (first.cc.length ? first.cc : start.cc).join() ||
        now.bcc.join() !== first.bcc.join() ||
        now.back !== undefined ||
        now.files.length > 0
      if (!written) {
        // What is kept may be another answer on this thread, half written: it stays.
        const other = readComposeDraft(draftKey)
        if (!other || (other.mode === start.mode && other.sourceId === (source?.id ?? null))) clearComposeDraft(draftKey)
        return
      }
      writeComposeDraft(draftKey, {
        mode: start.mode,
        sourceId: source?.id ?? null,
        to: now.to,
        cc: now.cc,
        bcc: now.bcc,
        subject: now.subject,
        html: now.html,
        savedAt: Date.now(),
        replacesDraftId: now.replacesDraftId,
        files: now.files,
        ...(now.back !== undefined ? { back: now.back } : {}),
        ...(now.backAlways ? { backAlways: true } : {}),
      })
    },
    [draftKey, start, source?.id, opened],
  )
  // Written and not kept yet: the composer closing first (Back, another page) keeps it.
  // Only a change to what is written counts: a redraw alone (the dialog closing) must not bring back what was let go.
  const unkept = useRef(false)
  const seen = useRef<unknown[] | null>(null)
  useEffect(() => {
    const written = [to, cc, bcc, subject, html, files, replacesDraftId, back, backAlways]
    if (seen.current && written.some((part, i) => part !== seen.current?.[i])) {
      finished.current = false
      unkept.current = true
    }
    seen.current = written
    const t = setTimeout(() => {
      unkept.current = false
      keep()
    }, 400)
    return () => clearTimeout(t)
  }, [to, cc, bcc, subject, html, files, replacesDraftId, back, backAlways, keep])
  const keepNow = useRef(keep)
  useEffect(() => {
    keepNow.current = keep
  }, [keep])
  useEffect(
    () => () => {
      if (unkept.current) keepNow.current()
    },
    [],
  )
  /** What is kept here goes, and nothing puts it back. */
  const letGo = useCallback(() => {
    finished.current = true
    unkept.current = false
    clearComposeDraft(draftKey)
  }, [draftKey])

  const close = useCallback(() => {
    unkept.current = false
    keep(editorRef.current?.getHTML())
    onClose()
  }, [keep, onClose])

  const discard = useCallback(() => {
    unkept.current = false
    // The thread's own draft is asked about first (the page clears what is kept once it goes).
    if (!wide?.fromDraft) letGo()
    ;(onDiscard ?? onClose)()
  }, [letGo, onDiscard, onClose, wide?.fromDraft])

  /** What the composer holds, checked; null (and said why) when it can't go. */
  const ready = useCallback(
    (requireBody: boolean): ComposeSendInput | null => {
      const editorHtml = sanitizeComposeHtml(editorRef.current?.getHTML() ?? latest.current.html)
      const now = latest.current
      const issue =
        composeProblem({ to: now.to, cc: now.cc, bcc: now.bcc, subject: now.subject }, editorHtml.length, start.mode) ??
        attachmentsProblem(now.files.map((f) => ({ name: f.name, size: base64Bytes(f.content_base64) })))
      if (issue) {
        toast.error(issue)
        return null
      }
      if (requireBody && editorIsEmpty(editorHtml) && start.mode !== 'forward' && now.files.length === 0) {
        toast.error('Write a message first')
        editorRef.current?.focus()
        return null
      }
      return {
        mode: start.mode,
        to: now.to,
        cc: now.cc,
        bcc: now.bcc,
        subject: now.subject,
        editorHtml,
        quoteHtml,
        threadId,
        inReplyTo: start.inReplyTo,
        accountId,
        replacesDraftId: now.replacesDraftId,
        attachments: now.files,
      }
    },
    [start, quoteHtml, threadId, accountId],
  )

  const send = useCallback(() => {
    if (busyRef.current) return
    const input = ready(true)
    if (!input) return
    // What goes is what the button said when it was pressed.
    const doing = tickedRef.current
    const sent = { steps: doing, back: backAtRef.current, always: !!backAtRef.current && backBodyRef.current(backAtRef.current).kind === 'snooze' }
    const body = { ...composeSendBody(input), ...(backAtRef.current ? { follow_up: backBodyRef.current(backAtRef.current) } : {}), ...(doing.length ? { steps: doing.map((s) => s.id) } : {}) }
    // Kept until it has gone: Undo, or a failed send, opens it again as it was.
    unkept.current = false
    keep(input.editorHtml)
    const label = start.mode === 'forward' ? 'Forwarded' : 'Sent'
    const go = async () => {
      try {
        const res = await fetch('/api/account/email/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        })
        const data = (await res.json().catch(() => ({}))) as { error?: unknown; message_id?: string; thread_id?: string | null; steps?: MailStep[] }
        if (!res.ok) throw new Error(typeof data.error === 'string' && data.error ? data.error : 'Could not send the email')
        clearComposeDraft(draftKey)
        toast.success(label)
        onDelivered?.(data, sent)
      } catch (err) {
        onSendFailed?.()
        toast.error(err instanceof Error ? err.message : 'Could not send the email', {
          ...(onReopen ? { action: { label: 'Open', onClick: onReopen } } : {}),
        })
      }
    }
    if (undoMs <= 0) {
      onSent?.(sent)
      void go()
      return
    }
    const queued = queueSend(go, undoMs)
    toast('Sending…', {
      duration: undoMs,
      exact: true,
      action: {
        label: 'Undo',
        onClick: () => {
          if (queued.undo()) onReopen?.()
        },
      },
    })
    onSent?.(sent)
  }, [ready, keep, start.mode, draftKey, onDelivered, onReopen, onSendFailed, onSent, undoMs])

  /** The draft it was filled from is superseded: by the one saved, or the one that goes later. */
  const dropReplaced = useCallback((id: string | null | undefined) => {
    if (!id || !threadId) return
    void fetch('/api/account/email/draft/discard', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ thread_id: threadId, draft_id: id }),
    }).catch(() => {})
  }, [threadId])

  const saveDraft = useCallback(async () => {
    if (busy) return
    const input = ready(false)
    if (!input) return
    if (input.to.length === 0) {
      toast.error('Add a To recipient to save a draft')
      return
    }
    setBusy('saving')
    try {
      const res = await fetch('/api/account/email/save-draft', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(composeDraftBody(input)),
      })
      const data = (await res.json().catch(() => ({}))) as { error?: unknown }
      if (!res.ok) {
        toast.error(typeof data.error === 'string' && data.error ? data.error : 'Could not save the draft')
        return
      }
      dropReplaced(input.replacesDraftId)
      letGo()
      toast.success('Draft saved')
      onSavedToMailbox?.()
    } catch {
      toast.error('Could not save the draft')
    } finally {
      setBusy(null)
    }
  }, [busy, setBusy, ready, dropReplaced, letGo, onSavedToMailbox])

  const scheduleAt = useCallback(
    async (at: Date) => {
      if (busyRef.current) return
      const input = ready(true)
      if (!input) return
      const body = composeScheduleBody(input)
      if (!body) {
        toast.error('Pick the mailbox to send from')
        return
      }
      setBusy('scheduling')
      try {
        const row = await scheduleSend(body as Parameters<typeof scheduleSend>[0], at)
        if (!row) return
        if (tickedRef.current.length) toast('The steps under it aren’t done. They only go with Send.')
        dropReplaced(input.replacesDraftId)
        // The wait for an answer starts when it goes, not now.
        if (backAtRef.current && threadId) {
          const until = askedBack && always ? askedBack : askedBack ? new Date(at.getTime() + askedBack.getTime() - Date.now()) : followUpChoices(at, days || 3)[0].at
          void fetch(`/api/account/email/threads/${encodeURIComponent(threadId)}/return`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ ...backBodyRef.current(until), account: accountId }),
          })
            .then((res) => res.ok)
            .catch(() => false)
            .then((ok) => ok || toast.error('It will still be sent, but it won’t come back if nobody answers'))
        }
        letGo()
        onSavedToMailbox?.()
      } finally {
        setBusy(null)
      }
    },
    [setBusy, ready, dropReplaced, letGo, onSavedToMailbox, threadId, accountId, askedBack, always, days],
  )

  // Draft with AI: the thread's AI draft into the composer.
  const fillFromAi = useCallback(
    (draft: ComposeAiDraft) => {
      const toList = draft.to.map((r) => r.email.toLowerCase()).filter(Boolean)
      const ccList = draft.cc.map((r) => r.email.toLowerCase()).filter(Boolean)
      if (toList.length) setTo(toList)
      if (ccList.length) {
        setCc(ccList)
        setShowCc(true)
      }
      if (draft.subject.trim()) setSubject(draft.subject)
      const words = aiDraftHtml(draft)
      editorRef.current?.setHTML(words)
      setHtml(words)
      setReplacesDraftId(draft.id)
      setAiWaitingSince(null)
      editorRef.current?.focus()
    },
    [],
  )
  const draftWithAi = () => {
    if (aiDraft && aiDraft.id !== replacesDraftId) {
      fillFromAi(aiDraft)
      return
    }
    if (!onRequestAiDraft) return
    setAiWaitingSince(aiDraft?.id ?? '')
    onRequestAiDraft()
  }
  // The chat's draft landed on the thread: in it goes, if nothing is written yet.
  useEffect(() => {
    if (aiWaitingSince === null || !aiDraft || aiDraft.id === aiWaitingSince) return
    if (editorIsEmpty(editorRef.current?.getHTML() ?? latest.current.html)) fillFromAi(aiDraft)
    else {
      setAiWaitingSince(null)
      toast('The AI draft is ready', { action: { label: 'Use it', onClick: () => fillFromAi(aiDraft) } })
    }
  }, [aiDraft, aiWaitingSince, fillFromAi])

  const addFiles = async (list: FileList | null) => {
    if (!list?.length) return
    const picked = [...list]
    const next = [...latest.current.files.map((f) => ({ name: f.name, size: base64Bytes(f.content_base64) })), ...picked.map((f) => ({ name: f.name, size: f.size }))]
    const issue = attachmentsProblem(next)
    if (issue) {
      toast.error(issue)
      return
    }
    try {
      const read = await Promise.all(picked.map(readFile))
      setFiles((prev) => [...prev, ...read])
    } catch {
      toast.error('Could not read that file')
    }
  }

  // In Mail's lanes the reply is on the page before its words are pressed: ⌘↵ sends it from anywhere in the email.
  const sendRef = useRef(send)
  sendRef.current = send
  const inLanes = !!wide
  const inFront = useRef(wide?.inFront)
  inFront.current = wide?.inFront
  useEffect(() => {
    if (!inLanes) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Enter' || !(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.repeat || e.defaultPrevented || anotherLayerOwnsKeys(e)) return
      const from = e.target as Element | null
      // Only this email's own page, and with the focus nowhere only while it is the page in front: Mail stays mounted behind the others.
      if (from === document.body ? !inFront.current?.() : !formRef.current?.closest('.mo')?.contains(from)) return
      e.preventDefault()
      sendRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [inLanes])

  const onKeyDown = (e: React.KeyboardEvent) => {
    // A menu of its own (when it comes back) is drawn elsewhere, and its keys come up here too.
    if (!e.currentTarget.contains(e.target as Node)) return
    if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      send()
    } else if (wide?.followUpDays !== undefined && e.key.toLowerCase() === 'h' && e.shiftKey && (e.metaKey || e.ctrlKey)) {
      e.preventDefault()
      e.stopPropagation()
      setPickingBack(true)
    } else if (e.key === 'Escape') {
      // The `;` snippet menu took it (closing itself): the composer stays.
      if (e.defaultPrevented) {
        e.stopPropagation()
        return
      }
      // Esc here closes the composer only, never the thread behind it.
      e.preventDefault()
      e.stopPropagation()
      close()
    }
  }

  const applyLink = () => {
    editorRef.current?.setLink(linkValue)
    setLinkOpen(false)
    setLinkValue('')
  }

  const toolButton = (active: boolean) =>
    cn(
      'inline-flex h-7 w-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground disabled:opacity-40',
      active && 'bg-foreground/[0.08] text-foreground',
    )
  const ModeIcon = start.mode === 'new' ? Send : MODE_ICON[start.mode]
  const replyName = source && start.mode !== 'forward' ? source.from.name || source.from.email : null
  const canAi = !!aiDraft || !!onRequestAiDraft
  const aiWaiting = aiWaitingSince !== null
  const [details, setDetails] = useState(false)
  const [styling, setStyling] = useState(false)
  const [editing, setEditing] = useState(false)
  const sendKey = useModKeyLabel('↵')

  const formatting = (
    <>
        <button type="button" className={toolButton(!!editorRef.current?.isActive('bold'))} onClick={() => editorRef.current?.toggleBold()} aria-label="Bold" title="Bold (⌘B)">
          <Bold className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={toolButton(!!editorRef.current?.isActive('italic'))} onClick={() => editorRef.current?.toggleItalic()} aria-label="Italic" title="Italic (⌘I)">
          <Italic className="h-3.5 w-3.5" />
        </button>
        <Popover
          open={linkOpen}
          onOpenChange={(open) => {
            setLinkOpen(open)
            if (open) setLinkValue(editorRef.current?.currentLink() ?? '')
          }}
        >
          <PopoverTrigger asChild>
            <button type="button" className={toolButton(!!editorRef.current?.isActive('link'))} aria-label="Link" title="Link">
              <Link2 className="h-3.5 w-3.5" />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-72 p-2" align="start">
            <form
              className="flex items-center gap-1.5"
              onSubmit={(e) => {
                e.preventDefault()
                applyLink()
              }}
            >
              <input
                autoFocus
                value={linkValue}
                onChange={(e) => setLinkValue(e.target.value)}
                placeholder="https://…"
                aria-label="Link address"
                className="h-8 min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-sm outline-none"
              />
              <Button type="submit" size="sm" className="h-8">
                {linkValue.trim() ? 'Link' : 'Remove'}
              </Button>
            </form>
          </PopoverContent>
        </Popover>
        <button type="button" className={toolButton(!!editorRef.current?.isActive('bulletList'))} onClick={() => editorRef.current?.toggleBulletList()} aria-label="Bulleted list" title="Bulleted list">
          <List className="h-3.5 w-3.5" />
        </button>
        <button type="button" className={toolButton(!!editorRef.current?.isActive('orderedList'))} onClick={() => editorRef.current?.toggleOrderedList()} aria-label="Numbered list" title="Numbered list">
          <ListOrdered className="h-3.5 w-3.5" />
        </button>
    </>
  )
  const fileInput = (
        <input
          ref={fileInputRef}
          type="file"
          multiple
          hidden
          data-compose-file-input=""
          onChange={(e) => {
            void addFiles(e.target.files)
            e.target.value = ''
          }}
        />
  )
  const recipients = (
    <>
      {/* Recipients */}
      <div className="space-y-0.5 border-b border-border/50 pb-1.5 text-sm">
        <div className="flex items-start gap-2">
          <span className="w-12 shrink-0 pt-1.5 text-xs text-muted-foreground">To</span>
          <div className="min-w-0 flex-1" data-compose-to="">
            <EmailRecipientInput values={to} onChange={setTo} placeholder="Add recipients" />
          </div>
          <div className="flex shrink-0 gap-0.5 pt-0.5">
            {!showCc && (
              <button type="button" onClick={() => setShowCc(true)} className="rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">
                Cc
              </button>
            )}
            {!showBcc && (
              <button type="button" onClick={() => setShowBcc(true)} className="rounded px-1.5 py-1 text-xs text-muted-foreground hover:bg-foreground/[0.06] hover:text-foreground">
                Bcc
              </button>
            )}
          </div>
        </div>
        {showCc && (
          <div className="flex items-start gap-2">
            <span className="w-12 shrink-0 pt-1.5 text-xs text-muted-foreground">Cc</span>
            <div className="min-w-0 flex-1" data-compose-cc="">
              <EmailRecipientInput values={cc} onChange={setCc} placeholder="Add recipients" />
            </div>
          </div>
        )}
        {showBcc && (
          <div className="flex items-start gap-2">
            <span className="w-12 shrink-0 pt-1.5 text-xs text-muted-foreground">Bcc</span>
            <div className="min-w-0 flex-1" data-compose-bcc="">
              <EmailRecipientInput values={bcc} onChange={setBcc} placeholder="Add recipients" />
            </div>
          </div>
        )}
        <div className="flex items-center gap-2">
          <span className="w-12 shrink-0 text-xs text-muted-foreground">Subject</span>
          {editingSubject ? (
            <input
              value={subject}
              onChange={(e) => setSubject(e.target.value)}
              aria-label="Subject"
              placeholder="Subject"
              className="h-7 min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/60"
            />
          ) : (
            <button
              type="button"
              onClick={() => setEditingSubject(true)}
              title="Change the subject"
              data-compose-subject=""
              className="h-7 min-w-0 flex-1 truncate text-left text-sm text-muted-foreground hover:text-foreground"
            >
              {subject}
            </button>
          )}
        </div>
      </div>
    </>
  )
  const notes = (
    <>
      {noReply.length > 0 && (
        <p className="mt-1.5 text-xs text-amber-700 dark:text-amber-400" data-compose-noreply="">
          {noReply.join(', ')} {noReply.length === 1 ? "doesn't" : "don't"} take replies.
        </p>
      )}
      {replacesDraftId && (
        <p className="mt-1.5 flex items-center gap-1 text-xs text-muted-foreground" data-compose-from-ai="">
          <Sparkles className="h-3 w-3 text-violet-500" aria-hidden />
          Written from the AI draft. Read it over; sending replaces that draft.
        </p>
      )}
      {aiWaiting && (
        <p className="mt-1.5 flex items-center gap-1.5 text-xs text-muted-foreground" data-compose-ai-waiting="">
          <Loader2 className="h-3 w-3 animate-spin" aria-hidden />
          Drafting in chat… it fills in here when it’s ready.
        </p>
      )}

    </>
  )
  const message = (
    <>
      {/* The message */}
      <div className="pt-3">
        <ComposeEditor
          ref={editorRef}
          initialHtml={kept?.html ?? opened?.html ?? ''}
          autoFocus={autoFocus && start.mode !== 'forward' && start.mode !== 'new'}
          onChange={setHtml}
          snippetFillIns={() => ({
            recipient: recipientOf(latest.current.to, source ? [source.from, ...source.to, ...source.cc, ...(source.replyTo ?? [])] : []),
          })}
          placeholder={start.mode === 'forward' ? 'Add a note…' : start.mode === 'new' ? 'Write your email…' : 'Write your reply…'}
        />
      </div>

      {quoteHtml && source && (
        <details className="mt-3 rounded-xl bg-foreground/[0.03] px-3 py-2 text-xs text-muted-foreground" data-compose-forwarded="">
          <summary className="cursor-pointer select-none">Forwarded message from {source.from.name || source.from.email}</summary>
          <p className="mt-1 whitespace-pre-wrap">{(source.bodyText ?? '').slice(0, 600)}</p>
        </details>
      )}

      {files.length > 0 && (
        <div className="mt-3 flex flex-wrap gap-2" data-compose-files="">
          {files.map((f, i) => (
            <span key={`${f.name}-${i}`} data-compose-file={f.name} className="inline-flex max-w-[260px] items-center gap-1.5 rounded-lg bg-foreground/[0.04] py-1 pl-2 pr-1 text-xs">
              <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate font-medium">{f.name}</span>
              <span className="shrink-0 text-muted-foreground">{formatFileSize(base64Bytes(f.content_base64))}</span>
              <button
                type="button"
                aria-label={`Remove ${f.name}`}
                onClick={() => setFiles((prev) => prev.filter((_, j) => j !== i))}
                className="rounded p-0.5 text-muted-foreground hover:bg-foreground/[0.08] hover:text-foreground"
              >
                <X className="h-3 w-3" />
              </button>
            </span>
          ))}
          {filesIssue && <span className="self-center text-xs text-destructive">{filesIssue}</span>}
        </div>
      )}

    </>
  )
  const frame = {
    ref: formRef,
    'data-email-composer': start.mode,
    onKeyDown,
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes('Files')) e.preventDefault()
    },
    onDrop: (e: React.DragEvent) => {
      if (!e.dataTransfer.files.length) return
      e.preventDefault()
      void addFiles(e.dataTransfer.files)
    },
  }
  const modeAndFrom = (
    <>
      {/* Which kind, and from whom */}
      <div className="mb-1 flex items-center gap-2 text-xs text-muted-foreground">
        {onModeChange && start.mode !== 'new' ? (
          <Popover>
            <PopoverTrigger asChild>
              <button type="button" data-compose-mode="" className="inline-flex items-center gap-1 rounded-md px-1.5 py-1 font-medium text-foreground/80 hover:bg-foreground/[0.06]">
                <ModeIcon className="h-3.5 w-3.5" />
                {MODE_LABEL[start.mode]}
                <ChevronDown className="h-3 w-3" />
              </button>
            </PopoverTrigger>
            <PopoverContent className="w-40 p-1" align="start">
              {(['reply', 'replyAll', 'forward'] as const).map((m) => {
                const Icon = MODE_ICON[m]
                return (
                  <button
                    key={m}
                    type="button"
                    onClick={() => {
                      keep(editorRef.current?.getHTML())
                      onModeChange(m)
                    }}
                    className={cn('flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-accent', m === start.mode && 'font-medium')}
                  >
                    <Icon className="h-3.5 w-3.5" />
                    {MODE_LABEL[m]}
                  </button>
                )
              })}
            </PopoverContent>
          </Popover>
        ) : (
          <span className="inline-flex items-center gap-1 px-1.5 py-1 font-medium text-foreground/80">
            <ModeIcon className="h-3.5 w-3.5" />
            {MODE_LABEL[start.mode]}
          </span>
        )}
        {replyName && <span className="truncate">to {replyName}</span>}
        <span className="flex-1" />
        {fromOptions && fromOptions.length > 1 && onFromChange ? (
          <label className="flex min-w-0 items-center gap-1">
            <span>from</span>
            <select
              aria-label="From"
              data-compose-from=""
              value={accountId ?? ''}
              onChange={(e) => onFromChange(e.target.value)}
              className="max-w-[200px] truncate rounded-md bg-transparent py-0.5 text-xs text-foreground/80 outline-none hover:bg-foreground/[0.06]"
            >
              {fromOptions.map((o) => (
                <option key={o.id} value={o.id}>
                  {o.email}
                </option>
              ))}
            </select>
          </label>
        ) : (
          fromAddress && (
            <span className="hidden truncate sm:inline" title="Sent from this mailbox">
              from {fromAddress}
            </span>
          )
        )}
        <button type="button" onClick={close} aria-label="Close composer" title="Close (Esc) — keeps what you wrote" className="rounded-md p-1 hover:bg-foreground/[0.06] hover:text-foreground">
          <X className="h-3.5 w-3.5" />
        </button>
      </div>

    </>
  )

  if (wide) {
    const plain = start.mode === 'reply' || start.mode === 'replyAll'
    const [toFirst, ...toRest] = [...to, ...cc, ...bcc].map(wide.nameOf)
    return (
      <div {...frame} data-wide="" data-beside={wide.aside ? '' : undefined} className={cn('ph-no-capture mo-card mo-reply', className)}>
        <div className="mo-reply-main">
        {details || !plain ? (
          <div className="mo-card-details">
            {modeAndFrom}
            {recipients}
          </div>
        ) : (
          <div className="mo-to">
            <button type="button" data-compose-details="" title="Change who it goes to, or the subject" onClick={() => setDetails(true)}>
              <b>{wide.kind ?? 'Reply'} to {toFirst ?? 'nobody yet'}</b>
              {(wide.note || toRest.length > 0) && <span className="ml-quiet">{wide.note ?? `and ${toRest.join(', ')}`}</span>}
            </button>
            {!wide.edit && (
              <button type="button" className="ml-icon" aria-label="Close, keep the draft" title="Close (Esc), keep the draft" onClick={close}>
                <X aria-hidden />
              </button>
            )}
          </div>
        )}
        {noReply.length > 0 && notes}
        <div className="mo-body" onFocusCapture={() => setEditing(true)}>{message}</div>
        {styling && <div className="mo-format">{formatting}</div>}
        {steps.length > 0 && <StepTicks steps={steps} ticked={(s) => ticked.includes(s)} off={stepOff} onTick={wide.steps!.tick} />}
        </div>
        {wide.aside}
        <div className="mo-foot">
          <button type="button" className="ml-btn ml-btn-main" onClick={send} disabled={!!busy || !!problem} title={problem ?? undefined} data-compose-send="">
            <Send aria-hidden />
            {ticked.length ? sendWords(ticked) : (wide.sendLabel ?? 'Send')}
            <kbd aria-hidden className="ml-k">{sendKey}</kbd>
          </button>
          {wide.edit && !editing && <button type="button" className="ml-btn mo-edit" onClick={() => { setEditing(true); editorRef.current?.focus() }}>Edit</button>}
          {!wide.beside && <SendLaterButton word disabled={!!busy || !!problem || !accountId} onSchedule={scheduleAt} />}
          {canAi && plain && editorIsEmpty(html) && (
            <button type="button" className="ml-btn ml-btn-quiet" data-compose-ai="" disabled={aiWaiting} onClick={draftWithAi}>
              {aiWaiting ? 'Writing…' : 'Write it for me'}
            </button>
          )}
          <span className="mo-foot-end">
            {wide.beside}
            {days !== undefined && (
              <button type="button" className="ml-btn ml-btn-quiet ml-btn-small" data-compose-back="" aria-haspopup="dialog" onClick={() => setPickingBack(true)}>
                <CornerUpLeft aria-hidden />
                {backAt ? (askedBack && always ? `Back ${returnDay(backAt)}` : `If no answer, back ${returnDay(backAt)}`) : 'Bring back if no answer'}
                <ChevronDown aria-hidden />
              </button>
            )}
            {(!wide.edit || editing) && <>
            <button type="button" className="ml-icon mo-styling" aria-label="Formatting" aria-pressed={styling} title="Formatting" onClick={() => setStyling((v) => !v)}>
              <Type aria-hidden />
            </button>
            <button type="button" className="ml-icon" aria-label="Attach files" title="Attach files (3 MB each, 6 MB in all)" onClick={() => fileInputRef.current?.click()}>
              <Paperclip aria-hidden />
            </button>
            <button type="button" className="ml-icon" aria-label="Discard" title="Discard" onClick={discard}>
              <Trash2 aria-hidden />
            </button>
            </>}
          </span>
          {fileInput}
        </div>
        {pickingBack && <FollowUpPicker days={days || 3} on={!!backAt} near={() => document.querySelector('[data-compose-back]')} onPick={(at, each) => { setAskedBack(at); setAlways(each) }} onClose={() => setPickingBack(false)} />}
      </div>
    )
  }

  return (
    <div
      {...frame}
      className={cn(
        'ph-no-capture rounded-2xl bg-background/80 px-5 pb-4 pt-3 shadow-[0_1px_2px_rgba(0,0,0,0.04),0_8px_24px_-12px_rgba(0,0,0,0.18)] ring-1 ring-border/60 backdrop-blur-sm dark:bg-white/[0.045] dark:shadow-none',
        className,
      )}
    >
      {modeAndFrom}
      {recipients}
      {notes}
      {message}
      {/* Send, formatting, and the rest */}
      <div className="mt-3 flex flex-wrap items-center gap-1">
        <Button
          size="sm"
          className={SEND_PILL}
          onClick={send}
          disabled={!!busy || !!problem}
          title={problem ?? 'Send (⌘↵)'}
          data-compose-send=""
        >
          <Send className="h-3.5 w-3.5" />
          Send
        </Button>
        {/* Scheduling names the mailbox it goes from: none known, none offered. */}
        <SendLaterButton disabled={!!busy || !!problem || !accountId} onSchedule={scheduleAt} />
        <span className="mx-1 h-4 w-px bg-border" aria-hidden />
        {formatting}
        <button type="button" className={toolButton(false)} onClick={() => fileInputRef.current?.click()} aria-label="Attach files" title="Attach files (3 MB each, 6 MB in all)" data-compose-attach="">
          <Paperclip className="h-3.5 w-3.5" />
        </button>
        {fileInput}
        {canAi && start.mode !== 'forward' && (
          <button
            type="button"
            onClick={draftWithAi}
            disabled={aiWaiting}
            data-compose-ai=""
            title={aiDraft ? 'Fill this in from the AI draft on this thread' : 'Ask the assistant to draft it; you review and send'}
            className="ml-1 inline-flex h-7 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-violet-700 transition-colors hover:bg-violet-500/10 disabled:opacity-50 dark:text-violet-300"
          >
            <Sparkles className="h-3.5 w-3.5" />
            {aiDraft && aiDraft.id !== replacesDraftId ? 'Use AI draft' : 'Draft with AI'}
          </button>
        )}
        <span className="flex-1" />
        <Button
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-xs text-muted-foreground"
          onClick={() => void saveDraft()}
          disabled={!!busy}
          data-compose-save=""
          title="Save it as a draft in your mailbox"
        >
          {busy === 'saving' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Save draft'}
        </Button>
        <button type="button" onClick={discard} className={toolButton(false)} aria-label="Discard" title="Discard">
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  )
}
