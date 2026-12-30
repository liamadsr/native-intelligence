'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import dynamic from 'next/dynamic'
import { toast } from '@/lib/toast'
import {
  ArrowLeft,
  ChevronLeft,
  Clock,
  ChevronRight,
  Archive,
  Trash2,
  Star,
  ReplyAll,
  Reply,
  Forward,
  CircleCheck,
  Boxes,
  ChevronDown,
  MoreHorizontal,
  Send,
  Link2,
} from 'lucide-react'
import { cn } from '@/lib/utils'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { useScopedLabels } from '@/lib/labels/use-scoped-labels'
import { LabelPickerContent } from '@/components/labels/label-picker-content'
import { ScrollArea } from '@/components/ui/scroll-area'
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '@/components/ui/tooltip'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Skeleton } from '@/components/ui/skeleton'
import { ListenTarget } from '@/components/read-aloud/listen-target'
import { emailThreadToSentences, type ThreadSpeechMessage } from '@/lib/read-aloud/email-thread-speech'
import type { DraftEdits } from '@/lib/email/draft-edits'
import type { EmailReplyRequest } from '@/lib/email/reply-in-chat'
import { emailTaskLabel, taskTitleFor } from '@/lib/entities/actions'
import { openTaskComposer } from '@/lib/create/open-create'
import { scheduleSend } from '@/lib/email/send-later'
import { EmailMessage, type EmailMessageData } from './email-message'
import { EmailShareDialog, copyEmailShareLink } from './email-share-dialog'
import { EmailShareChips } from './email-share-chips'
import { ThreadMentionShares } from './thread-mention-shares'
import { EmailThreadTags, threadPeople } from './email-thread-tags'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { changeIncoming } from './incoming-change'
import type { IncomingAction, ThreadIncoming } from '@/lib/email/important'
import { requestEmailReply } from '@/lib/email/reply-in-chat'
import { clearComposeDraft, composeDraftKey } from '@/lib/email/compose-drafts'
import type { ComposeMode } from '@/lib/email/compose'
import { draftTextOf } from './draft-editor'
import { EmailComposer } from './email-composer'
import { startUnsubscribe, useUnsubscribeStatus } from '@/lib/email/unsubscribe-flow'
import type { UnsubscribeOffer } from '@/lib/email/unsubscribe-offer'
import { UnsubscribeButton, UnsubscribeMenuItem } from './unsubscribe-button'
import { toastRemovalFailed } from '@/lib/email/archive-failure'
import { DayBeside, StepResults } from './lanes/reply-steps'
import { howStepsWent, useSteps } from './lanes/use-steps'
import { alsoWords, sendWords, type MailStep } from '@/lib/email/steps'
import { returnDay, sinceDay } from '@/lib/email/returns'
import { LABEL_PILL } from './incoming-label'
import { OPEN_ICONS, OpenEmail, OpenMenuItem, OpenMenuTags, PersonBeside, WaitWords, type OpenEmailFrame } from './lanes/open-email'

interface EmailLabel {
  id: string
  name: string
  color: string
}

interface FullEmailThread {
  threadId: string
  /** The mailbox the thread is in: a reply goes out from it. */
  accountId?: string | null
  /** That mailbox's address (the composer's From). */
  mailboxEmail?: string | null
  /** The thread's AI-written drafts awaiting review (email_draft rows): which draft messages an agent wrote. */
  drafts?: Array<{ provider_draft_id?: string | null }>
  /** The thread's index row, which its agent activity is keyed on (null when not indexed). */
  indexId?: string | null
  subject: string
  messages: EmailMessageData[]
  contact: { id: string; full_name: string; company?: { name: string } } | null
  metadata: {
    needs_reply: boolean
    auto_classified: string | null
    linked_capture_id: string | null
  }
  /** Why it is in Incoming, or only in Mail (null: it can't be there). */
  incoming?: ThreadIncoming | null
  /** email.trust's mark, while it is about the newest message. */
  trust?: 'suspicious' | 'injection' | null
  /** How its mailing list lets the person unsubscribe (null: it doesn't, or it looks like phishing). */
  unsubscribe?: UnsubscribeOffer | null
}

/**
 * Generic thread update event. All detail-view actions emit this
 * so the parent can optimistically update the thread list.
 *
 * - patch:  merge partial fields into the thread (star, labels, etc.)
 * - remove: remove the thread from the list (archive, trash)
 */
export type ThreadUpdate =
  | { type: 'patch'; threadId: string; data: Partial<EmailThread> }
  | { type: 'remove'; threadId: string }
  /** A removal the mailbox refused: the list reads it back. */
  | { type: 'restore'; threadId: string }

interface EmailThread {
  is_starred?: boolean
  labels?: EmailLabel[]
  [key: string]: unknown
}

interface EmailThreadDetailProps {
  threadId: string
  /** The mailbox the thread is in: a search result the index doesn't have opens by it. */
  accountId?: string | null
  /** Bump to force a background reload of this thread's messages + drafts
   *  (e.g. a new reply landed, or an email_draft for this thread changed).
   *  Unlike a threadId change, this reloads in place: the skeleton is not
   *  shown and scroll position is preserved. */
  reloadKey?: number
  isStarred?: boolean
  onThreadUpdate?: (update: ThreadUpdate) => void
  onClose?: () => void
  /** Archives it in place of this pane doing so (the inbox's Done, which opens the next one). The
   *  thread is named: an unsubscribe's Archive can come after the person has moved to another. */
  onArchive?: (threadId: string) => void
  /** Takes it off Incoming's list in place of just the row going (the next one opens); answers what to call once that is saved. */
  onTakeOut?: (threadId: string, accountId: string | null) => () => void
  onPrev?: () => void
  onNext?: () => void
  /** Hands the thread (or one message on it) to the chat assistant to draft a reply. */
  onReplyRequest?: (request: EmailReplyRequest) => void
  /** A draft in this thread was sent. The pane reloads itself; the parent
   *  updates what lists the thread (Drafts drops it). */
  onDraftSent?: (threadId: string) => void
  /** A draft in this thread was discarded. The pane reloads itself while the
   *  thread remains; the parent updates what lists it (Drafts drops it, and
   *  every folder drops a thread that was nothing but the draft). */
  onDraftDiscarded?: (threadId: string, threadRemains: boolean) => void
  /** The user's own addresses (their connected mailboxes): in listen mode,
   *  what they sent reads as "you". Lowercase. Unknown: read by name. */
  ownAddresses?: readonly string[]
  /**
   * A draft to open on (its mailbox message id: a For you draft card, a work
   * item's "Review draft"): once the thread loads, it is scrolled into view
   * and ringed for a moment, so the person lands on it, not the thread's top.
   */
  focusDraftId?: string | null
  /**
   * Filled with what Mail's keys do to this thread (E, R, A:
   * email-layout.tsx, docs/plans/keyboard-shortcuts.md), so the layout, which
   * decides whose key it is, can call them.
   */
  keyActionsRef?: React.MutableRefObject<ThreadKeyActions | null>
  /** Mail in lanes: the email has the window to itself (lanes/open-email.tsx). */
  open?: OpenEmailFrame | null
}

/** What Mail's keys do to the open thread. */
export interface ThreadKeyActions {
  archive: () => void
  reply: () => void
  replyAll: () => void
  forward: () => void
  star?: () => void
  /** Return, in Mail's lanes: open the reply that is ready, or write the follow-up. False: neither is there. */
  review?: () => boolean
  /** Whether Return, and the reply keys, have anything to do now. */
  canReview?: () => boolean
  canReply?: () => boolean
}

/** The composer open on the thread: which kind, on which message. */
interface OpenCompose {
  mode: Exclude<ComposeMode, 'new'>
  messageId: string
  /** Opened on the thread's draft: this one. */
  draftId?: string
}

/**
 * The message R replies to: the newest one someone else sent (not a draft,
 * not from one of `own`), else the newest that isn't a draft. Null: none.
 */
export function replyTargetOf(messages: readonly EmailMessageData[], own: ReadonlySet<string>): EmailMessageData | null {
  const sent = messages.filter((m) => !m.isDraft)
  for (let i = sent.length - 1; i >= 0; i--) {
    const address = sent[i].from.email?.trim().toLowerCase() ?? ''
    if (address && !own.has(address)) return sent[i]
  }
  return sent[sent.length - 1] ?? null
}

/**
 * The thread's messages as listen mode reads them (@/lib/read-aloud/email-thread-speech):
 * the user's own (sent from one of `own`) as "you", and files counted. Outlook
 * lists a message's inline images (a signature's logo) among its attachments
 * but says it has none: then it has none here either.
 */
function threadSpeechMessages(messages: EmailMessageData[], own: ReadonlySet<string>): ThreadSpeechMessage[] {
  return messages.map((message) => {
    const address = message.from.email?.trim().toLowerCase() ?? ''
    return {
      from: message.from,
      mine: address !== '' && own.has(address),
      date: message.date,
      subject: message.subject,
      bodyHtml: message.bodyHtml,
      bodyText: message.bodyText,
      attachmentCount: message.hasAttachments ? Math.max(1, message.attachments?.length ?? 0) : 0,
      isDraft: message.isDraft,
    }
  })
}

export function EmailThreadDetail({
  threadId,
  accountId,
  reloadKey,
  isStarred: isStarredProp,
  onThreadUpdate,
  onClose,
  onArchive,
  onTakeOut,
  onPrev,
  onNext,
  onReplyRequest,
  onDraftSent,
  onDraftDiscarded,
  ownAddresses,
  focusDraftId = null,
  keyActionsRef,
  open = null,
}: EmailThreadDetailProps) {
  const [thread, setThread] = useState<FullEmailThread | null>(null)
  const [loading, setLoading] = useState(true)
  const [starred, setStarred] = useState(isStarredProp ?? false)
  const starredPropRef = useRef(isStarredProp)
  starredPropRef.current = isStarredProp
  const [threadLabels, setThreadLabels] = useState<EmailLabel[]>([])
  // The draft to land on (focusDraftId): once its message has loaded, scroll
  // to it and ring it for a few seconds. Once per thread and draft.
  const [focusRing, setFocusRing] = useState<string | null>(null)
  const focusedRef = useRef<string | null>(null)
  const messagesRootRef = useRef<HTMLDivElement>(null)
  const focusTarget = focusDraftId && thread?.messages.some((m) => m.id === focusDraftId && m.isDraft) ? focusDraftId : null
  useEffect(() => {
    if (!focusTarget || focusedRef.current === `${threadId}:${focusTarget}`) return
    focusedRef.current = `${threadId}:${focusTarget}`
    // By attribute value, not a selector: a provider id is any string.
    const el = [...(messagesRootRef.current?.querySelectorAll<HTMLElement>('[data-email-message-id]') ?? [])].find((n) => n.getAttribute('data-email-message-id') === focusTarget)
    el?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    setFocusRing(focusTarget)
    const t = setTimeout(() => setFocusRing(null), 4000)
    return () => clearTimeout(t)
  }, [focusTarget, threadId])
  const { labels: scopedLabelsRaw, grouped: scopedLabelsGrouped } = useScopedLabels('email_thread')
  const allLabels = useMemo(() => scopedLabelsRaw as unknown as EmailLabel[], [scopedLabelsRaw])
  const ownAddressSet = useMemo(
    () => new Set((ownAddresses ?? []).map((address) => address.trim().toLowerCase())),
    [ownAddresses],
  )

  // Sync starred from parent when thread changes
  useEffect(() => {
    setStarred(isStarredProp ?? false)
  }, [isStarredProp, threadId])

  // Fetch thread labels when thread changes
  useEffect(() => {
    if (!threadId) return
    let cancelled = false
    setThreadLabels([])
    fetch(`/api/account/email/threads/${threadId}/labels`)
      .then((r) => r.ok ? r.json() : { labels: [] })
      .then((d) => { if (!cancelled) setThreadLabels(d.labels || []) })
      .catch(() => {})
    return () => { cancelled = true }
  }, [threadId])

  const toggleLabel = useCallback(async (labelId: string, isAttached: boolean) => {
    let newLabels: EmailLabel[]
    if (isAttached) {
      newLabels = threadLabels.filter((l) => l.id !== labelId)
      setThreadLabels(newLabels)
      onThreadUpdate?.({ type: 'patch', threadId, data: { labels: newLabels } })
      try {
        const res = await fetch(`/api/account/email/threads/${threadId}/labels/${labelId}`, { method: 'DELETE' })
        if (!res.ok) throw new Error(`label remove failed: ${res.status}`)
      } catch {
        const label = allLabels.find((l) => l.id === labelId)
        if (label) {
          const reverted = [...newLabels, label]
          setThreadLabels(reverted)
          onThreadUpdate?.({ type: 'patch', threadId, data: { labels: reverted } })
        }
      }
    } else {
      const label = allLabels.find((l) => l.id === labelId)
      if (label) {
        newLabels = [...threadLabels, label]
        setThreadLabels(newLabels)
        onThreadUpdate?.({ type: 'patch', threadId, data: { labels: newLabels } })
        try {
          const res = await fetch(`/api/account/email/threads/${threadId}/labels`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ label_id: labelId }),
          })
          if (!res.ok) throw new Error(`label add failed: ${res.status}`)
        } catch {
          const reverted = newLabels.filter((l) => l.id !== labelId)
          setThreadLabels(reverted)
          onThreadUpdate?.({ type: 'patch', threadId, data: { labels: reverted } })
        }
      }
    }
  }, [threadId, threadLabels, allLabels, onThreadUpdate])

  // Request-generation guard: a background reload (live refresh) can be in
  // flight when the thread switches or another load starts. Each call bumps the
  // generation and captures it; a response is only applied if it's still the
  // latest, so a slow stale response can't clobber a fresher thread's data.
  const loadGenRef = useRef(0)

  // `background` reloads the messages + drafts in place without flipping the
  // full-panel skeleton, so a live refresh (new reply / draft change) keeps
  // the rendered messages and scroll position instead of blanking the panel.
  const loadThread = useCallback(async ({ background = false } = {}) => {
    const gen = ++loadGenRef.current
    if (!background) {
      setLoading(true)
      setThread(null)
    }
    try {
      const res = await fetch(`/api/account/email/threads/${threadId}${accountId ? `?account=${encodeURIComponent(accountId)}` : ''}`)
      if (res.ok) {
        const data = await res.json()
        if (loadGenRef.current === gen) {
          setThread(data)
          if (starredPropRef.current === undefined) {
            setStarred(data.messages.some((message: EmailMessageData) => message.isStarred))
          }
        }
      }
    } catch {
      // Network error
    } finally {
      // Only the latest load owns the loading flag — a superseded load
      // resolving late must not clear the spinner for the current one.
      if (!background && loadGenRef.current === gen) setLoading(false)
    }
  }, [threadId, accountId])

  useEffect(() => {
    loadThread()
    const generation = loadGenRef
    return () => { generation.current++ }
  }, [loadThread])

  // Live refresh when the parent bumps reloadKey (open thread got a new reply,
  // or an email_draft for it changed). Reload in place — skip the initial
  // mount (reloadKey 0 / undefined), which loadThread above already covers.
  const lastReloadKeyRef = useRef(reloadKey)
  useEffect(() => {
    if (lastReloadKeyRef.current === reloadKey) return
    lastReloadKeyRef.current = reloadKey
    loadThread({ background: true })
  }, [reloadKey, loadThread])

  // The email on screen now, for what settles after the person has moved on (null: the pane is gone).
  const shownThreadRef = useRef<string | null>(threadId)
  shownThreadRef.current = threadId
  useEffect(() => {
    shownThreadRef.current = threadId
    return () => {
      shownThreadRef.current = null
    }
  }, [threadId])

  const handleArchive = useCallback(async () => {
    if (onArchive) return onArchive(threadId)
    onThreadUpdate?.({ type: 'remove', threadId })
    // Not another email the person has opened since (an unsubscribe's Archive, pressed later).
    if (shownThreadRef.current === threadId) onClose?.()
    const res = await fetch(`/api/account/email/threads/${threadId}/archive`, { method: 'POST' }).catch(() => null)
    if (res?.ok) return
    onThreadUpdate?.({ type: 'restore', threadId })
    await toastRemovalFailed(res, 'archived')
  }, [threadId, onArchive, onClose, onThreadUpdate])

  // "Why it's here": taken out, shown, or never / always this kind from this sender. It archives nothing.
  const incoming = thread?.incoming ?? null
  const handleIncoming = useCallback((action: IncomingAction) => {
    if (!incoming) return
    void changeIncoming({
      threadId,
      accountId: thread?.accountId ?? accountId ?? null,
      incoming,
      action,
      drop: onTakeOut,
      onChange: (next) => setThread((t) => (t?.threadId === threadId ? { ...t, incoming: next } : t)),
    })
  }, [incoming, threadId, thread?.accountId, accountId, onTakeOut])

  // Unsubscribe (lib/email/unsubscribe-flow.ts): it goes on after the email is
  // closed, and never archives. Archive is the done message's own button.
  const offer = thread?.unsubscribe ?? null
  const unsubscribeStatus = useUnsubscribeStatus(threadId, offer)
  const handleUnsubscribe = useCallback(() => {
    if (!offer) return
    startUnsubscribe({
      threadId,
      accountId: thread?.accountId ?? accountId ?? null,
      offer,
      archive: () => void handleArchive(),
      // What it offers has changed: read the email again, if it is still the one open.
      onStale: () => {
        if (shownThreadRef.current === threadId) void loadThread({ background: true })
      },
    })
  }, [offer, threadId, thread?.accountId, accountId, handleArchive, loadThread])

  // The person's own reply (Reply, Reply all, Forward): the composer under
  // the thread's last message (email-composer.tsx). Opening another on the
  // same thread replaces it; what was written in it is kept for next time.
  const [compose, setCompose] = useState<OpenCompose | null>(null)
  const composerRef = useRef<HTMLDivElement>(null)
  // What was sent here a moment ago and can still be taken back: its draft's id, or '' for one written here.
  const [sending, setSending] = useState<string | null>(null)
  // Sent from here: what went with it, until another email is open.
  const [sent, setSent] = useState<{ steps: readonly MailStep[]; back: Date | null; always?: boolean } | null>(null)
  useEffect(() => {
    setCompose(null)
    setSending(null)
    setSent(null)
  }, [threadId])
  const aliveRef = useRef(true)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])
  const openCompose = useCallback((mode: OpenCompose['mode'], message: EmailMessageData) => {
    setCompose({ mode, messageId: message.id })
    // Into view once it has drawn (the thread can be long).
    requestAnimationFrame(() => composerRef.current?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }))
  }, [])

  // The last composer opened: Undo (or a failed send) opens it again.
  const lastComposeRef = useRef<{ threadId: string; compose: OpenCompose } | null>(null)
  if (compose) lastComposeRef.current = { threadId, compose }
  const reopenCompose = useCallback(() => {
    const last = lastComposeRef.current
    if (last && last.threadId === shownThreadRef.current) setCompose(last.compose)
  }, [])

  // "Draft with AI" (inside the composer): the chat assistant drafts it
  // (lib/email/reply-in-chat.ts), onto the thread as a draft, which the
  // composer then fills in from.
  const replyHandoff = useCallback((request: EmailReplyRequest) => {
    if (onReplyRequest) onReplyRequest(request)
    else requestEmailReply(request)
  }, [onReplyRequest])

  // Mail's keys (email-layout.tsx): E archives; R, A and F open the composer
  // on the message R replies to.
  const threadRef = useRef(thread)
  threadRef.current = thread
  const ownRef = useRef(ownAddresses)
  ownRef.current = ownAddresses
  useEffect(() => {
    if (!keyActionsRef) return
    // Nothing is answered from Junk: the person says it isn't first.
    const target = () => (junkRef.current ? null : replyTargetOf(threadRef.current?.messages ?? [], new Set((ownRef.current ?? []).map((a) => a.trim().toLowerCase()))))
    const on = (mode: OpenCompose['mode']) => () => {
      const to = target()
      if (to) openCompose(mode, to)
    }
    keyActionsRef.current = {
      archive: () => (spamRef.current ? undefined : void handleArchive()),
      reply: on('reply'),
      replyAll: on('replyAll'),
      forward: on('forward'),
      review: () => {
        const act = reviewRef.current
        act?.()
        return !!act
      },
      star: () => starRef.current(),
      canReview: () => !!reviewRef.current,
      canReply: () => !!target(),
    }
    return () => {
      keyActionsRef.current = null
    }
  }, [keyActionsRef, handleArchive, openCompose])

  // A follow-up nobody has written yet (its own was thrown away, or drafting was off that day).
  const reviewRef = useRef<(() => void) | null>(null)
  const starRef = useRef<() => void>(() => {})
  const junkRef = useRef(false)
  const spamRef = useRef(false)
  // The list says so a moment later: the person's word counts now.
  const [cleared, setCleared] = useState<string | null>(null)
  const inSpam = !!open?.inSpam && cleared !== threadId
  spamRef.current = inSpam
  junkRef.current = !!open && (inSpam || thread?.trust === 'suspicious')
  const [writing, setWriting] = useState(false)
  const [showTags, setShowTags] = useState(false)
  const [discarding, setDiscarding] = useState<string | null>(null)
  useEffect(() => setShowTags(false), [threadId])
  const writeFollowUp = useCallback(async () => {
    if (writing) return
    setWriting(true)
    try {
      const res = await fetch(`/api/account/email/threads/${encodeURIComponent(threadId)}/generate-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ follow_up: true }),
      }).catch(() => null)
      if (res?.ok) {
        if (shownThreadRef.current === threadId) await loadThread({ background: true })
        return
      }
      const said = (await res?.json().catch(() => null)) as { error?: unknown } | null
      toast.error(typeof said?.error === 'string' && res?.status !== 404 && res?.status !== 500 ? said.error : 'Couldn’t write the follow-up')
    } finally {
      setWriting(false)
    }
  }, [writing, threadId, loadThread])

  const handleTrash = useCallback(async () => {
    onThreadUpdate?.({ type: 'remove', threadId })
    onClose?.()
    const res = await fetch(`/api/account/email/threads/${threadId}/trash`, { method: 'POST' }).catch(() => null)
    if (res?.ok) return
    onThreadUpdate?.({ type: 'restore', threadId })
    await toastRemovalFailed(res, 'deleted')
  }, [threadId, onClose, onThreadUpdate])

  // A task about this thread: the action composer, titled "Follow up: <subject>"
  // (else its sender, the first message that is not a draft), linked 'about' the
  // thread's index row when it is made (docs/plans/create-everything.md).
  const handleMakeTask = useCallback(() => {
    if (!thread?.indexId) return
    const sender = thread.messages.find((m) => !m.isDraft)?.from ?? null
    openTaskComposer({ type: 'email_thread', id: thread.indexId, title: taskTitleFor(emailTaskLabel(thread.subject, sender)) })
  }, [thread])

  // Share to chat (migration 646): the owner shares this thread into a
  // channel or DM, read live there, stored nowhere. The chips under the
  // subject say where it is shared; a share or an Undo reloads them.
  const [shareOpen, setShareOpen] = useState(false)
  const [sharesKey, setSharesKey] = useState(0)
  const bumpShares = useCallback(() => setSharesKey((k) => k + 1), [])

  const handleToggleStar = useCallback(async () => {
    const newStarred = !starred
    setStarred(newStarred)
    onThreadUpdate?.({ type: 'patch', threadId, data: { is_starred: newStarred } })
    const ok = await fetch(`/api/account/email/threads/${threadId}/star`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ starred: newStarred }),
    }).then((res) => res.ok, () => false)
    if (!ok) {
      setStarred(!newStarred)
      onThreadUpdate?.({ type: 'patch', threadId, data: { is_starred: !newStarred } })
    }
  }, [threadId, starred, onThreadUpdate])

  // Send a draft on this thread, as shown or as edited. One draft action at a
  // time (a send or a discard): the ref holds off a second click before the
  // disabled buttons render. An action can settle after the user has moved to
  // another thread, so the reload is for the thread still on screen only
  // (loadThread would put the old one there).
  const [sendingDraftId, setSendingDraftId] = useState<string | null>(null)
  const [discardingDraftId, setDiscardingDraftId] = useState<string | null>(null)
  const draftBusyRef = useRef(false)
  // The thread's waiting send, if any (send later): its draft shows "Scheduled · <time>".
  // Read with the thread, and again after a schedule, a send or a discard.
  const [scheduledAt, setScheduledAt] = useState<string | null>(null)
  const loadScheduled = useCallback(async () => {
    const forThread = threadId
    try {
      const res = await fetch(`/api/account/email/scheduled?thread_id=${encodeURIComponent(forThread)}`, { cache: 'no-store' })
      if (!res.ok) return
      const data = (await res.json()) as { scheduled?: Array<{ status?: string; send_at?: string }> }
      const waiting = (data.scheduled ?? []).find((r) => r.status === 'scheduled' && typeof r.send_at === 'string')
      if (shownThreadRef.current === forThread) setScheduledAt(waiting?.send_at ?? null)
    } catch {
      // No badge: nothing else depends on it.
    }
  }, [threadId])
  useEffect(() => {
    setScheduledAt(null)
    void loadScheduled()
  }, [loadScheduled, reloadKey])

  const handleSendDraft = useCallback(
    async (draftId: string, edits?: DraftEdits) => {
      if (draftBusyRef.current) return
      draftBusyRef.current = true
      setSendingDraftId(draftId)
      const sentThreadId = threadId
      try {
        const res = await fetch('/api/account/email/draft/send', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thread_id: sentThreadId, draft_id: draftId, ...(edits ? { edits } : {}) }),
        })
        if (res.ok) {
          toast.success('Email sent')
          // Sent by hand: its schedule, if any, was cancelled.
          if (shownThreadRef.current === sentThreadId) setScheduledAt(null)
          onDraftSent?.(sentThreadId)
        } else {
          const data = await res.json().catch(() => ({}))
          toast.error(typeof data.error === 'string' ? data.error : 'Could not send the email')
          // 404: the draft changed or left the mailbox; show what is there now.
          if (res.status !== 404) return
        }
        if (shownThreadRef.current === sentThreadId) loadThread({ background: true })
      } catch {
        toast.error('Could not send the email')
      } finally {
        draftBusyRef.current = false
        setSendingDraftId(null)
      }
    },
    [threadId, loadThread, onDraftSent],
  )

  // Send a draft on this thread later (its Send later, as shown or as edited):
  // scheduled from the thread's own mailbox; the toast's Undo leaves it a
  // normal draft. The pane reloads (an edit gave the draft new words).
  const handleScheduleDraft = useCallback(
    async (message: EmailMessageData, at: Date, edits?: DraftEdits): Promise<boolean> => {
      const scheduledThreadId = threadId
      const row = await scheduleSend(
        {
          thread_id: scheduledThreadId,
          draft_id: message.id,
          ...(edits ? { edits } : {}),
          shown: { to: [...message.to, ...message.cc].map((r) => r.email), subject: message.subject },
        },
        at,
      )
      if (row && edits && shownThreadRef.current === scheduledThreadId) loadThread({ background: true })
      if (row && shownThreadRef.current === scheduledThreadId) setScheduledAt(row.send_at)
      return !!row
    },
    [threadId, loadThread],
  )

  // Discard a draft on this thread (the message's Discard, once confirmed). The
  // pane shows the thread without it; a thread that was nothing but the draft
  // is gone, and the parent closes it.
  const handleDiscardDraft = useCallback(
    async (draftId: string) => {
      if (draftBusyRef.current) return
      draftBusyRef.current = true
      setDiscardingDraftId(draftId)
      const discardedThreadId = threadId
      try {
        const res = await fetch('/api/account/email/draft/discard', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ thread_id: discardedThreadId, draft_id: draftId }),
        })
        const data = await res.json().catch(() => ({}))
        if (res.ok) {
          toast.success('Draft discarded')
          if (shownThreadRef.current === discardedThreadId) setScheduledAt(null)
          const threadRemains = data.thread_remains !== false
          onDraftDiscarded?.(discardedThreadId, threadRemains)
          if (!threadRemains) return
        } else {
          toast.error(typeof data.error === 'string' ? data.error : 'Could not discard the draft')
          // 404: the draft changed or left the mailbox; show what is there now.
          if (res.status !== 404) return
        }
        if (shownThreadRef.current === discardedThreadId) loadThread({ background: true })
      } catch {
        toast.error('Could not discard the draft')
      } finally {
        draftBusyRef.current = false
        setDiscardingDraftId(null)
      }
    },
    [threadId, loadThread, onDraftDiscarded],
  )

  // Set again below, for the email on screen: Return never acts on the one just left.
  reviewRef.current = null
  starRef.current = () => void handleToggleStar()

  const readyDraft = !scheduledAt && !loading ? ([...(thread?.messages ?? [])].reverse().find((m) => m.isDraft && !m.hasAttachments) ?? null) : null
  const newestSent = [...(thread?.messages ?? [])].reverse().find((m) => !m.isDraft)
  const steps = useSteps({
    on: !!open && !loading,
    threadId,
    accountId: thread?.accountId ?? accountId ?? null,
    draftId: readyDraft?.id ?? null,
    open: !!compose || (!!open?.back?.now && open.back.kind === 'follow_up'),
    mine: !!newestSent && ownAddressSet.has(newestSent.from.email?.trim().toLowerCase() ?? ''),
  })

  const notJunk = async () => {
    const id = threadId
    const res = await fetch(`/api/account/email/threads/${encodeURIComponent(id)}/junk`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) return void toast.error(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'Couldn’t bring it back. Try again.')
    toast.success('Back in your inbox')
    setCleared(id)
    onThreadUpdate?.({ type: 'restore', threadId: id })
    if (shownThreadRef.current === id) loadThread({ background: true })
  }

  if (open && (loading || !thread)) {
    return (
      <div className="mo ph-no-capture" data-mail-open="">
        <div className="mo-bar" data-mail-bar="">
          <button type="button" className="mo-back" aria-label={`Back to ${open.from}`} onClick={onClose}>
            <ArrowLeft aria-hidden />
            <span>{open.from}</span>
          </button>
          {open.at && <span className="ml-quiet mo-at">{open.at.n} of {open.at.of}</span>}
        </div>
        <div className="mo-scroll">
          <div className="mo-column">
            {loading ? (
              <div aria-hidden className="mo-loading">
                <span className="ml-wait" />
                <span className="ml-wait" />
                <div className="mo-mail"><span className="ml-wait" /><span className="ml-wait" /><span className="ml-wait" /></div>
              </div>
            ) : (
              <p className="ml-quiet" role="status">
                This email didn’t load.{' '}
                <button type="button" className="font-medium text-foreground" onClick={() => loadThread()}>Try again</button>
              </p>
            )}
          </div>
        </div>
      </div>
    )
  }

  if (loading) {
    return (
      <div className="flex flex-col h-full">
        <div className="flex h-10 shrink-0 items-center gap-2 px-3">
          <Skeleton className="h-7 w-7 rounded" />
          <Skeleton className="h-7 w-7 rounded" />
          <div className="flex-1" />
          <Skeleton className="h-7 w-7 rounded" />
        </div>
        <div className="flex-1 p-5 space-y-3">
          <Skeleton className="h-6 w-64" />
          <Skeleton className="h-4 w-32" />
          {Array.from({ length: 2 }).map((_, i) => (
            <Skeleton key={i} className="h-24 w-full rounded-lg" />
          ))}
        </div>
      </div>
    )
  }

  if (!thread) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-muted-foreground" role="status">Couldn’t load this email.</p>
        <Button variant="outline" size="sm" onClick={() => loadThread()}>Try again</Button>
      </div>
    )
  }

  // The newest message sent (a draft isn't): a new reply landing changes
  // what listen mode reads, and so its key.
  const latest = [...thread.messages].reverse().find((message) => !message.isDraft)
  // What the reply row and R answer: the newest message someone else sent.
  const junk = !!open && (inSpam || thread.trust === 'suspicious')
  const replyTarget = junk ? null : replyTargetOf(thread.messages, ownAddressSet)
  const onComposeRequest = openCompose
  const composeSource = compose ? thread.messages.find((m) => m.id === compose.messageId) ?? null : null
  // The thread's newest AI draft (an agent's or the chat's), for the composer's Draft with AI.
  const aiDraftIds = new Set((thread.drafts ?? []).map((d) => d.provider_draft_id).filter((id): id is string => !!id))
  const aiDraft = [...thread.messages].reverse().find((m) => m.isDraft && !m.draftStale && aiDraftIds.has(m.id)) ?? null
  const sentOn = threadId

  const listenTarget = latest && (
    <ListenTarget
      listenKey={`email-thread:${thread.threadId}:${latest.id}`}
      getSentences={() =>
        emailThreadToSentences({
          subject: thread.subject,
          messages: threadSpeechMessages(thread.messages, ownAddressSet),
        })
      }
      next={onNext ? { label: 'Next thread', go: onNext } : undefined}
    />
  )
  const latestMine = !!latest && ownAddressSet.has(latest.from.email?.trim().toLowerCase() ?? '')
  // Nobody answered the person's last email, and the day they named has come.
  const unanswered = !!open?.back?.now && open.back.kind === 'follow_up' && latestMine
  const waiting = open?.back && (unanswered || !open.back.now)
  const day = waiting ? returnDay(open.back!.until) : ''
  const tagPicker = (
    <LabelPickerContent
      grouped={scopedLabelsGrouped}
      selectedIds={threadLabels.map((l) => l.id)}
      onToggle={(id, isAttached) => toggleLabel(id, isAttached)}
    />
  )
  const tagsRow = (
    <EmailThreadTags
      first={waiting ? (
        <span className={cn(LABEL_PILL, 'mo-waits')} data-late={unanswered ? '' : undefined}>
          <Clock aria-hidden />
          {unanswered ? `No answer since ${sinceDay(latest!.date)}` : open.back!.kind === 'follow_up' ? `Back ${day} if no answer` : `Snoozed until ${day}`}
        </span>
      ) : undefined}
      lane={open ? open.home : null}
      bare={!!open && !showTags}
      metadata={sent ? { ...thread.metadata, needs_reply: false } : thread.metadata}
      incoming={incoming}
      onIncoming={handleIncoming}
      labels={threadLabels}
      onRemoveLabel={(id) => toggleLabel(id, true)}
      picker={tagPicker}
      messages={thread.messages}
      ownAddresses={ownAddressSet}
      trust={thread.trust}
      unsubscribe={offer && <UnsubscribeButton key={threadId} offer={offer} status={unsubscribeStatus} onUnsubscribe={handleUnsubscribe} />}
    >
      {!open && thread.contact && (
        <span className="text-xs text-muted-foreground flex items-center gap-1">
          <span className="inline-flex items-center justify-center h-5 w-5 rounded-full bg-muted text-[10px] font-medium">
            {thread.contact.full_name.charAt(0).toUpperCase()}
          </span>
          {thread.contact.full_name}
          {thread.contact.company && ` @ ${thread.contact.company.name}`}
        </span>
      )}
      <EmailShareChips thread={{ threadId, accountId }} reloadKey={sharesKey} />
    </EmailThreadTags>
  )
  const shareDialog = (
    <EmailShareDialog
      open={shareOpen}
      onOpenChange={setShareOpen}
      thread={{ threadId, accountId, indexId: thread.indexId ?? null }}
      onShared={bumpShares}
      onUndone={bumpShares}
      onLinkMade={bumpShares}
    />
  )
  const attachmentHref = (message: EmailMessageData) => (file: { name: string }) =>
    `/api/account/email/threads/${encodeURIComponent(threadId)}/attachment?message=${encodeURIComponent(message.id)}&name=${encodeURIComponent(file.name)}`
  const inviteHref = (message: EmailMessageData) => (file: { name: string }) =>
    `/api/account/email/threads/${encodeURIComponent(threadId)}/invite?message=${encodeURIComponent(message.id)}&name=${encodeURIComponent(file.name)}`

  if (open) {
    const mails = thread.messages.filter((m) => !m.isDraft)
    // One with files, or one that goes later, is sent as it is: the message card has it.
    const drafts = thread.messages.filter((m) => m.isDraft)
    const draft = [...drafts].reverse().find((m) => !m.hasAttachments) ?? null
    // On its way out: neither it nor its card is there to press again.
    const leaving = sending !== null
    const reviewable = scheduledAt || leaving ? null : draft
    const held = drafts.filter((m) => m !== reviewable && (scheduledAt || m.hasAttachments))
    // A follow-up is to the person's own last email; anything else answers theirs.
    const about = (unanswered ? latest : replyTarget) ?? null
    const review = reviewable && about ? () => setCompose({ mode: 'reply', messageId: about.id, draftId: reviewable.id }) : null
    const inCompose = compose?.draftId ? (thread.messages.find((m) => m.id === compose.draftId) ?? null) : null
    // Nobody answered and it is written: it is right there, as the reply being reviewed is.
    const shown = compose ?? (unanswered && reviewable && about ? { mode: 'reply' as const, messageId: about.id, draftId: reviewable.id } : null)
    const shownDraft = inCompose ?? (shown && !compose ? reviewable : null)
    const source = shown ? (thread.messages.find((m) => m.id === shown.messageId) ?? null) : null
    const booking = shown ? steps.offered.find((s) => s.at) : undefined
    const holds = !booking || !steps.taken.includes(booking.id) ? null : 'held'
    const next = sent && !shown ? (open.next ?? null) : null
    reviewRef.current = next ? next.open : shown ? null : (review ?? (unanswered && !held.length && !leaving ? () => void writeFollowUp() : null))
    const people = threadPeople(thread.messages, ownAddressSet)
    const nameOf = (email: string) => people.find((p) => p.email === email)?.label ?? email
    const others = replyTarget ? new Set([...replyTarget.to, ...replyTarget.cc].map((r) => r.email?.trim().toLowerCase()).filter((e) => e && !ownAddressSet.has(e) && e !== replyTarget.from.email?.trim().toLowerCase())) : new Set()
    const I = OPEN_ICONS
    const copyLink = () => void copyEmailShareLink({ threadId, accountId, indexId: thread.indexId ?? null }, { onMade: bumpShares })
    return (
      <>
        {listenTarget}
        <OpenEmail
          frame={open}
          threadId={threadId}
          accountId={thread.accountId ?? accountId ?? null}
          subject={thread.subject}
          messages={mails}
          own={ownAddressSet}
          onBack={() => onClose?.()}
          onDone={() => void handleArchive()}
          starred={starred}
          onStar={() => void handleToggleStar()}
          onDelete={handleTrash}
          onTask={thread.indexId && !junk ? handleMakeTask : undefined}
          onShare={() => setShareOpen(true)}
          onCopyLink={copyLink}
          hrefs={(m) => ({ attachmentHref: attachmentHref(m), inviteHref: inviteHref(m) })}
          junk={junk ? { inSpam, onNot: notJunk, onDelete: handleTrash } : null}
          labels={threadLabels.map((l) => l.name)}
          sendWords={unanswered ? 'Send follow-up' : sendWords(steps.offered.filter((s) => steps.taken.includes(s.id)))}
          unanswered={unanswered}
          onReplyTo={(m) => openCompose('reply', m)}
          onForward={(m) => openCompose('forward', m)}
          tags={!junk && (
            <>
              {tagsRow}
              <ThreadMentionShares threadIndexId={thread.indexId ?? null} providerThreadId={threadId} />
            </>
          )}
          menu={
            <>
              {replyTarget && (
                <>
                  <OpenMenuItem icon={I.reply} label="Reply" hint="R" onClick={() => openCompose('reply', replyTarget)} />
                  <OpenMenuItem icon={I.replyAll} label="Reply all" hint="A" onClick={() => openCompose('replyAll', replyTarget)} />
                  <OpenMenuItem icon={I.forward} label="Forward" hint="F" onClick={() => openCompose('forward', replyTarget)} />
                </>
              )}
              {(replyTarget || !junk) && <hr className="mo-menu-line" />}
              {!junk && open.onSnooze && <OpenMenuItem icon={I.snooze} label="Snooze" hint="H" onClick={open.onSnooze} />}
              {!junk && open.onMove && <OpenMenuItem icon={I.move} label="Move to a lane" hint="L" onClick={open.onMove} />}
              {!junk && <OpenMenuTags picker={tagPicker} onMore={showTags ? undefined : () => setShowTags(true)} />}
              {open.onUnread && <OpenMenuItem icon={I.unread} label="Mark unread" hint="U" onClick={open.onUnread} />}
              <hr className="mo-menu-line" />
              <OpenMenuItem icon={I.star} label={starred ? 'Unstar' : 'Star'} hint="S" onClick={handleToggleStar} />
              {!junk && <OpenMenuItem icon={I.archive} label="Archive" hint="E" onClick={() => void handleArchive()} />}
              {thread.indexId && !junk && <OpenMenuItem icon={I.task} label="Make a task" hint="T" onClick={handleMakeTask} />}
              {offer && <OpenMenuItem icon={I.unsubscribe} label="Unsubscribe" hint="⇧U" onClick={handleUnsubscribe} />}
              <OpenMenuItem icon={I.share} label="Share to chat" onClick={() => setShareOpen(true)} />
              <OpenMenuItem icon={I.link} label="Copy link" onClick={copyLink} />
              <OpenMenuItem icon={I.trash} label="Delete" onClick={handleTrash} />
            </>
          }
          draft={review && reviewable ? {
            label: unanswered ? 'Your follow-up is written' : reviewable.draftStale ? 'A reply from before the last email' : aiDraftIds.has(reviewable.id) ? 'Your reply is written' : 'Your draft',
            first: alsoWords(steps.offered.filter((s) => steps.ticks[s.id])) || firstWords(reviewable),
            steps: steps.offered.length,
            onReview: review,
          } : null}
          heldDraft={held.length ? held.map((m) => (
            <EmailMessage
              key={m.id}
              message={m}
              defaultExpanded
              onSend={(edits) => handleSendDraft(m.id, edits)}
              sending={sendingDraftId === m.id}
              onSendLater={(at, edits) => handleScheduleDraft(m, at, edits)}
              scheduledAt={scheduledAt}
              onDiscard={() => handleDiscardDraft(m.id)}
              discarding={discardingDraftId === m.id}
              ownAddresses={ownAddressSet}
            />
          )) : null}
          onWriteFollowUp={unanswered && !reviewable && !held.length && !leaving ? () => void writeFollowUp() : undefined}
          writing={writing}
          onReply={replyTarget ? () => openCompose('reply', replyTarget) : null}
          onReplyAll={replyTarget && others.size > 0 ? () => openCompose('replyAll', replyTarget) : null}
          after={!shown && (sent || steps.settled.length > 0) ? (
            <div className="mo-card mo-went" data-reply-went="">
              <StepResults going={sending !== null ? (sent?.steps ?? []) : []} model={steps} />
              {sent && (
                <div className="mo-foot mo-next">
                  <span className="ml-quiet">{sent.back ? `Comes back ${returnDay(sent.back)}${sent.always ? '' : ` if ${nameOf(about?.from.email ?? '') || 'nobody'} hasn’t answered`}` : sending !== null ? 'Your reply is on its way' : 'Your reply is sent'}</span>
                  {next && <button type="button" className="ml-btn ml-btn-main" onClick={next.open}>Next: {next.name} <kbd aria-hidden className="ml-k">↵</kbd></button>}
                </div>
              )}
            </div>
          ) : null}
          sent={!!sent}
          canUnsubscribe={!!offer && !junk}
          composer={shown && source && (
            <div ref={composerRef}>
              <EmailComposer
                key={`${shown.mode}:${shown.messageId}:${shownDraft?.id ?? ''}`}
                mode={shown.mode}
                source={source}
                threadId={threadId}
                accountId={thread.accountId ?? accountId ?? null}
                fromAddress={thread.mailboxEmail ?? null}
                ownAddresses={ownAddressSet}
                draftKey={composeDraftKey(threadId)}
                onModeChange={(mode) => setCompose({ mode, messageId: shown.messageId })}
                aiDraft={shownDraft ?? aiDraft}
                onRequestAiDraft={() => replyHandoff({ threadId })}
                // A follow-up that is in the way is not being written: Mail stays as it is until it goes or waits.
                onClose={() => setCompose(null)}
                onDiscard={() => (shownDraft ? setDiscarding(shownDraft.id) : setCompose(null))}
                onSent={(went) => {
                  setSending(shownDraft?.id ?? '')
                  setSent(went)
                  setCompose(null)
                }}
                onReopen={() => {
                  if (shownThreadRef.current === sentOn) {
                    setSending(null)
                    setSent(null)
                  }
                  reopenCompose()
                }}
                onSendFailed={() => {
                  if (shownThreadRef.current !== sentOn) return
                  setSending(null)
                  setSent(null)
                }}
                onDelivered={(went, asked) => {
                  const here = () => shownThreadRef.current === sentOn && aliveRef.current
                  if (asked.steps.length) {
                    if (here()) steps.settle(went.steps ?? [])
                    void howStepsWent(sentOn, asked.steps, went.steps ?? []).then((ends) => {
                      const wrong = ends.find((s) => s.status !== 'done')
                      if (here()) steps.settle(ends)
                      // Another email is open by now: it is said, not only shown.
                      else if (wrong) toast.error(`Sent, but “${wrong.title}” ${wrong.status === 'failed' ? 'isn’t done' : 'may not be done'}. ${wrong.problem ?? ''}`)
                    })
                  }
                  onDraftSent?.(sentOn)
                  if (shownThreadRef.current === sentOn) void Promise.resolve(loadThread({ background: true })).finally(() => shownThreadRef.current === sentOn && setSending(null))
                }}
                onSavedToMailbox={() => {
                  setCompose(null)
                  if (shownThreadRef.current === sentOn) {
                    void loadThread({ background: true })
                    void loadScheduled()
                  }
                }}
                autoFocus={!!compose}
                wide={{
                  inFront: open.inFront,
                  fromDraft: !!shownDraft,
                  aside: booking?.at ? (
                    <DayBeside key={booking.id} at={booking.at} title={`${booking.title.replace(/^Book (?:the |a )?/, '').replace(/^./, (c) => c.toUpperCase())} with ${nameOf(about?.from.email ?? '')}`} state={holds} />
                  ) : unanswered ? (
                    <PersonBeside threadId={threadId} accountId={thread.accountId ?? accountId ?? null} messages={mails} own={ownAddressSet} />
                  ) : undefined,
                  ...(shownDraft && shownDraft.id === readyDraft?.id ? { steps } : {}),
                  nameOf,
                  ...(unanswered
                    ? { kind: 'Follow-up', note: 'in the same thread', edit: true, sendLabel: 'Send follow-up', beside: open.onWait && open.onStopWaiting ? <WaitWords days={open.followUpDays ?? 3} onWait={open.onWait} onStop={open.onStopWaiting} /> : undefined }
                    : { followUpDays: open.followUpDays }),
                }}
              />
            </div>
          )}
          foot={showTags && thread.indexId ? <ThreadAgents threadIndexId={thread.indexId} /> : null}
        />
        <ConfirmDialog
          open={!!discarding}
          onOpenChange={(on) => !on && setDiscarding(null)}
          title="Discard this draft?"
          description="It's deleted from your mailbox and can't be sent."
          confirmLabel="Discard"
          onConfirm={() => {
            const id = discarding
            setDiscarding(null)
            if (!id) return
            clearComposeDraft(composeDraftKey(threadId))
            setCompose(null)
            void handleDiscardDraft(id)
          }}
        />
        {shareDialog}
      </>
    )
  }

  // `ph-no-capture`: PostHog session replay blocks the thread (subjects,
  // bodies, the reply draft) and autocapture skips it. It also renders alone,
  // outside the mail layout (the contact panel), so it carries its own.
  return (
    <div className="ph-no-capture flex flex-col h-full">
      {/* Read aloud (desktop only), with no button of its own: in listen mode
          (its toggle is in the top bar) the whole thread reads itself as it
          opens, oldest to newest, who wrote what and when, each message only
          its own words, without the quoted history, signature or footer,
          files counted, drafts left out (Liam, 2026-10-02: "it knows to read
          the entire conversation and not just the latest one"); closing the
          thread pauses it. A new reply makes it a new reading. The top bar
          offers the next thread beside the toggle while listen mode is on,
          as j does here. */}
      {listenTarget}

      {/* Detail header bar */}
      <div className="flex h-10 shrink-0 items-center gap-1 px-3">
        <TooltipProvider delayDuration={300}>
          {/* Prev / Next navigation */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={onPrev}
                disabled={!onPrev}
              >
                <ChevronLeft className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Previous (k)</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                onClick={onNext}
                disabled={!onNext}
              >
                <ChevronRight className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Next (j)</TooltipContent>
          </Tooltip>

          <div className="flex-1" />

          {/* Thread actions */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={handleToggleStar}>
                <Star className={cn('h-3.5 w-3.5', starred && 'fill-yellow-400 text-yellow-400')} />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Star</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={handleArchive}>
                <Archive className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Archive</TooltipContent>
          </Tooltip>

          <Tooltip>
            <TooltipTrigger asChild>
              <Button variant="ghost" size="sm" className="h-7 w-7 p-0" onClick={handleTrash}>
                <Trash2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Delete</TooltipContent>
          </Tooltip>

          {/* Make a task about this thread: the action composer, prefilled
              ("Follow up: <subject>", else its sender), linked to it. Only an
              indexed thread can be linked; the server checks the mail is the
              person's own. */}
          {thread.indexId && (
            <Tooltip>
              <TooltipTrigger asChild>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 w-7 p-0"
                  aria-label="Make a task"
                  data-make-task=""
                  onClick={handleMakeTask}
                >
                  <CircleCheck className="h-3.5 w-3.5" />
                </Button>
              </TooltipTrigger>
              <TooltipContent>Make a task</TooltipContent>
            </Tooltip>
          )}

          {/* Share to chat: read live by the people there, never copied. */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                aria-label="Share to chat"
                data-email-share=""
                onClick={() => setShareOpen(true)}
              >
                <Send className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Share to chat</TooltipContent>
          </Tooltip>

          {/* Copy link: paste it in a chat by hand to share there (it grants nothing on its own). */}
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="sm"
                className="h-7 w-7 p-0"
                aria-label="Copy link"
                data-email-copy-link=""
                onClick={() => void copyEmailShareLink({ threadId, accountId, indexId: thread.indexId ?? null }, { onMade: bumpShares })}
              >
                <Link2 className="h-3.5 w-3.5" />
              </Button>
            </TooltipTrigger>
            <TooltipContent>Copy link to share in a chat</TooltipContent>
          </Tooltip>
        </TooltipProvider>

      </div>

      {/* Subject + meta: the subject large, its "…" menu beside it, and
          under it one row of pill chips (tags, then the people). */}
      <div className="mx-auto w-full max-w-3xl shrink-0 px-6 pt-3 pb-4">
        <div className="flex items-start gap-2">
          <h2 className="min-w-0 flex-1 select-text text-2xl font-semibold leading-tight tracking-tight">
            {thread.subject || '(no subject)'}
          </h2>
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="sm" className="mt-0.5 h-7 w-7 shrink-0 rounded-full p-0 text-muted-foreground" aria-label="More" data-thread-more="">
                <MoreHorizontal className="h-4 w-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent className="w-52 p-1" align="end">
              {replyTarget && (
                <>
                  <MenuItem icon={Reply} label="Reply" hint="R" onClick={() => onComposeRequest('reply', replyTarget)} />
                  <MenuItem icon={ReplyAll} label="Reply all" hint="A" onClick={() => onComposeRequest('replyAll', replyTarget)} />
                  <MenuItem icon={Forward} label="Forward" hint="F" onClick={() => onComposeRequest('forward', replyTarget)} />
                  <div className="my-1 h-px bg-border/60" />
                </>
              )}
              <MenuItem icon={Star} label={starred ? 'Unstar' : 'Star'} onClick={handleToggleStar} />
              <MenuItem icon={Archive} label="Archive" hint="E" onClick={handleArchive} />
              <MenuItem icon={Trash2} label="Delete" onClick={handleTrash} />
              {offer && <UnsubscribeMenuItem offer={offer} status={unsubscribeStatus} onUnsubscribe={handleUnsubscribe} />}
              {thread.indexId && <MenuItem icon={CircleCheck} label="Make a task" onClick={handleMakeTask} />}
              <MenuItem icon={Send} label="Share to chat" onClick={() => setShareOpen(true)} />
              <MenuItem
                icon={Link2}
                label="Copy link"
                onClick={() => void copyEmailShareLink({ threadId, accountId, indexId: thread.indexId ?? null }, { onMade: bumpShares })}
              />
            </PopoverContent>
          </Popover>
        </div>
        {tagsRow}
        {/* Who this thread is shared with by an @-mention (owner only): the
            list route returns the caller's own shares, so a non-owner's view
            draws nothing. Stopping a share ends access (removing the mention
            would not). */}
        <ThreadMentionShares threadIndexId={thread.indexId ?? null} providerThreadId={threadId} />
      </div>

      {/* Messages */}
      <ScrollArea className="flex-1">
        <div ref={messagesRootRef} className="mx-auto max-w-3xl space-y-2 px-6 pb-6">
          {thread.messages.map((message, index) => (
            <div
              key={message.id}
              data-email-message-id={message.id}
              // The draft the card opened on: ringed until the person moves on.
              className={cn(
                'rounded-2xl transition-shadow duration-700 motion-reduce:transition-none',
                focusRing === message.id ? 'ring-2 ring-primary/40 ring-offset-2 ring-offset-background' : null,
              )}
            >
            <EmailMessage
              message={message}
              defaultExpanded={index === thread.messages.length - 1 || !!message.isDraft}
              onReply={!message.isDraft ? () => onComposeRequest('reply', message) : undefined}
              onForward={!message.isDraft ? () => onComposeRequest('forward', message) : undefined}
              onSend={message.isDraft ? (edits) => handleSendDraft(message.id, edits) : undefined}
              sending={sendingDraftId === message.id}
              onSendLater={message.isDraft ? (at, edits) => handleScheduleDraft(message, at, edits) : undefined}
              scheduledAt={message.isDraft ? scheduledAt : null}
              onDiscard={message.isDraft ? () => handleDiscardDraft(message.id) : undefined}
              discarding={discardingDraftId === message.id}
              ownAddresses={ownAddressSet}
              // The person's own mailbox: each file downloads through the thread's attachment route.
              attachmentHref={
                message.isDraft
                  ? undefined
                  : attachmentHref(message)
              }
              inviteHref={
                message.isDraft
                  ? undefined
                  : inviteHref(message)
              }
            />
            </div>
          ))}
          {/* The thread ends in its reply row: your avatar and "Reply…";
              clicked (or R, A, F, or a card's Reply / Forward), the composer. */}
          {compose && composeSource && (
            <div ref={composerRef}>
              <EmailComposer
                key={`${compose.mode}:${compose.messageId}`}
                mode={compose.mode}
                source={composeSource}
                threadId={threadId}
                accountId={thread.accountId ?? accountId ?? null}
                fromAddress={thread.mailboxEmail ?? null}
                ownAddresses={ownAddressSet}
                draftKey={composeDraftKey(threadId)}
                onModeChange={(mode) => setCompose({ mode, messageId: compose.messageId })}
                aiDraft={aiDraft}
                onRequestAiDraft={() =>
                  replyHandoff(
                    compose.mode === 'reply' && composeSource.from.email
                      ? { threadId, message: { id: composeSource.id, fromEmail: composeSource.from.email } }
                      : { threadId },
                  )
                }
                onClose={() => setCompose(null)}
                onSent={() => setCompose(null)}
                onReopen={reopenCompose}
                onDelivered={() => {
                  if (shownThreadRef.current === sentOn) loadThread({ background: true })
                }}
                onSavedToMailbox={() => {
                  setCompose(null)
                  if (shownThreadRef.current === sentOn) {
                    loadThread({ background: true })
                    void loadScheduled()
                  }
                }}
              />
            </div>
          )}
          {!compose && replyTarget && (
            <button
              type="button"
              data-reply-row=""
              onClick={() => onComposeRequest('reply', replyTarget)}
              className="flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left text-sm text-muted-foreground ring-1 ring-inset ring-border/50 transition-colors hover:bg-foreground/[0.03] hover:text-foreground"
            >
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-primary/10 text-[11px] font-medium text-primary">Me</span>
              Reply…
            </button>
          )}
          {thread.indexId && <ThreadAgents threadIndexId={thread.indexId} />}
        </div>
      </ScrollArea>

      {shareDialog}

    </div>
  )
}

/** What a draft says after its hello. */
function firstWords(m: EmailMessageData): string {
  const lines = draftTextOf(m.bodyText, m.bodyHtml).split('\n').map((l) => l.trim()).filter(Boolean)
  return (lines.length > 1 && /^(hi|hello|hey|dear|good \w+|thanks)\b.{0,40}[,!]$/i.test(lines[0]) ? lines[1] : lines[0]) ?? ''
}

/** A row of the subject's "…" menu. */
function MenuItem({ icon: Icon, label, hint, onClick }: { icon: React.ComponentType<{ className?: string }>; label: string; hint?: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-sm transition-colors hover:bg-accent hover:text-accent-foreground"
    >
      <Icon className="h-3.5 w-3.5 text-muted-foreground" />
      <span className="flex-1">{label}</span>
      {hint && <kbd className="text-[10px] text-muted-foreground">{hint}</kbd>}
    </button>
  )
}

// ── Agents (plan 2.4, page 6; row 12) ────────────────────────────────────────

const EntityActivitySection = dynamic(
  () => import('@/components/work/entity-activity-tab').then((m) => m.EntityActivitySection),
  { ssr: false },
)

/** Open or closed, as the person last left it (for the session): mounted only when open. */
let threadAgentsOpen = false

/**
 * The agents that worked on this thread (drafted a reply, read it), under the
 * messages: a section of the reading pane, not a tab. Closed, it loads nothing;
 * open, it is the entity tab keyed on the thread's index row.
 */
function ThreadAgents({ threadIndexId }: { threadIndexId: string }) {
  const [open, setOpen] = useState(threadAgentsOpen)
  return (
    <section aria-label="Thread agents" className="pt-2">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          threadAgentsOpen = !open
          setOpen(!open)
        }}
        className="flex items-center gap-1.5 rounded-md px-1 py-1 text-xs font-medium text-muted-foreground transition-colors hover:text-foreground"
      >
        <Boxes className="h-3.5 w-3.5" />
        Agents
        <ChevronDown className={cn('h-3 w-3 transition-transform', !open && '-rotate-90')} />
      </button>
      {open && <EntityActivitySection entityType="email_thread" entityId={threadIndexId} />}
    </section>
  )
}
