'use client'

import { useEffect, useRef } from 'react'
import { toast } from '@/lib/toast'
import { useInAppMessages, isUnseen, type InAppMessage } from './in-app-message-context'
import { messageMeta } from './in-app-message-meta'

/**
 * Fires a toast for each unseen admin message (announcement / tip / feedback
 * prompt). It leaves by itself, which doesn't count as dismissing it: it
 * re-surfaces across sessions until the message is opened or closed. Clicking a toast opens the detail popup.
 *
 * Renders nothing — it only drives the global <Toaster> mounted in the shell.
 */
export function InAppMessageToaster() {
  const { messages, open, markDelivered, dismiss } = useInAppMessages()
  // Toast ids we've already shown, so re-polls don't duplicate them.
  const shownRef = useRef<Set<string>>(new Set())

  useEffect(() => {
    const unseenIds = new Set(messages.filter(isUnseen).map((m) => m.id))

    // Add: toast each newly-unseen message once.
    for (const m of messages.filter(isUnseen)) {
      if (shownRef.current.has(m.id)) continue
      shownRef.current.add(m.id)
      markDelivered(m.id)
      showToast(m, { onOpen: open, onDismiss: dismiss })
    }

    // Reconcile: dismiss any toast whose message is no longer unseen — e.g. it
    // was answered/dismissed through the inbox answer panel or in another tab.
    // Without this it would be a dead click once the message drops out of the
    // poll.
    for (const id of shownRef.current) {
      if (!unseenIds.has(id)) {
        toast.dismiss(`iam-${id}`)
        shownRef.current.delete(id)
      }
    }
  }, [messages, open, markDelivered, dismiss])

  return null
}

function showToast(
  m: InAppMessage,
  { onOpen, onDismiss }: { onOpen: (id: string) => void; onDismiss: (id: string) => void },
) {
  toast.news({
    id: `iam-${m.id}`,
    title: m.message_title,
    description: <span className="line-clamp-3">{m.message_body}</span>,
    icon: messageMeta(m.message_type).icon,
    onOpen: () => onOpen(m.id),
    onClose: () => onDismiss(m.id),
  })
}
