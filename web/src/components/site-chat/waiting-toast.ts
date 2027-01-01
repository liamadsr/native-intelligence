'use client'

/** "Maya Torres is waiting on your website": a message with an answer in it, gone as soon as somebody answers. */
import { openTarget } from '@/lib/chat-cards/open-card'
import { toast } from '@/lib/toast'

const idOf = (noticeId: string) => `site-chat:${noticeId}`

export function showSiteChatToast(notice: { id: string; target_id?: string | null }, copy: { title: string; description?: string }): void {
  const id = notice.target_id
  toast(copy.title, {
    id: idOf(notice.id),
    description: copy.description,
    // It waits for the person: somebody is there.
    duration: Infinity,
    ...(id ? { action: { label: 'Answer', onClick: () => openTarget({ type: 'website_chat', id }, { from: 'notification', reuse: true }) } } : {}),
    cancel: { label: 'Not now', onClick: () => undefined },
  })
}
export const hideSiteChatToast = (noticeId: string): void => void toast.dismiss(idOf(noticeId))
