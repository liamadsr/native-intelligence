'use client'

/** A contact's website chats, on their page: open the latest, hand them a copy, or delete them all. Nothing where there are none. */
import { useEffect, useState } from 'react'
import { Download, MessagesSquare, Trash2 } from 'lucide-react'
import type { EntityMenuExtraItem } from '@/components/entities/entity-actions-menu'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { openTarget } from '@/lib/chat-cards/open-card'
import { siteChatsChanged } from '@/lib/site-chat/screen'
import { toast } from '@/lib/toast'

const url = (id: string) => `/api/account/site-chat?contact=${encodeURIComponent(id)}`
const open = (id: string) => openTarget({ type: 'website_chat', id }, { from: 'contact' })

export function useContactChats(contactId: string, name: string) {
  const [got, setGot] = useState<{ count: number; latest: string | null } | null>(null)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    let alive = true
    setGot(null)
    void fetch(`${url(contactId)}&count=1`)
      .then(async (r) => (r.ok ? ((await r.json()) as { count: number; latest: string | null }) : null))
      .then((v) => void (alive && setGot(v)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [contactId])
  const latest = got?.count ? got.latest : null
  const remove = async () => {
    const res = await fetch(url(contactId), { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) return void toast.error('The chats weren’t deleted. Try again in a moment.')
    setGot({ count: 0, latest: null })
    siteChatsChanged()
    toast.success('Website chats deleted')
  }
  const items: EntityMenuExtraItem[] = latest
    ? [
        { id: 'website-chat', label: 'Open the website chat', icon: MessagesSquare, onSelect: () => open(latest) },
        { id: 'website-chat-copy', label: 'Download website chats', icon: Download, onSelect: () => void Object.assign(document.createElement('a'), { href: url(contactId), download: 'website-chats.txt' }).click() },
        { id: 'website-chat-delete', label: 'Delete website chats', icon: Trash2, danger: true, onSelect: () => setSure(true) },
      ]
    : []
  const dialog = <ConfirmDialog open={sure} onOpenChange={setSure} title="Delete website chats?" description={`Everything ${name || 'this person'} wrote on your website is gone for everyone, and the photos in it. The contact stays.`} onConfirm={() => void remove()} />
  const button = latest && (
    <button type="button" onClick={() => open(latest)} className="inline-flex h-6 shrink-0 items-center rounded-full bg-foreground/[0.06] px-2.5 text-xs font-medium transition-colors hover:bg-foreground/[0.1] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
      Open the chat
    </button>
  )
  return { items, dialog, button }
}
