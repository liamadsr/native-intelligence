'use client'

/** A contact's visits to the website, in their menu: see them, hand them a copy, or delete them all. Nothing where there are none. */
import { useEffect, useState } from 'react'
import { Download, Footprints, Trash2 } from 'lucide-react'
import type { EntityMenuExtraItem } from '@/components/entities/entity-actions-menu'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { openTarget } from '@/lib/chat-cards/open-card'
import { toast } from '@/lib/toast'
import { VISITS_URL } from './use-visits'

const url = (id: string) => `${VISITS_URL}?contact=${encodeURIComponent(id)}`

export function useContactVisits(contactId: string, name: string) {
  const [got, setGot] = useState<{ count: number; latest: string | null; canDelete: boolean } | null>(null)
  const [sure, setSure] = useState(false)
  useEffect(() => {
    let alive = true
    setGot(null)
    void fetch(`${url(contactId)}&count=1`)
      .then(async (r) => (r.ok ? ((await r.json()) as { count: number; latest: string | null; canDelete: boolean }) : null))
      .then((v) => void (alive && setGot(v)))
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [contactId])
  const latest = got?.count ? got.latest : null
  const remove = async () => {
    const res = await fetch(url(contactId), { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) return void toast.error('The visits weren’t deleted. Try again in a moment.')
    setGot({ count: 0, latest: null, canDelete: true })
    toast.success('Website visits deleted')
  }
  const items: EntityMenuExtraItem[] = latest
    ? [
        { id: 'website-visit', label: 'See their website visits', icon: Footprints, onSelect: () => openTarget({ type: 'website_visit', id: latest }, { from: 'contact' }) },
        { id: 'website-visit-copy', label: 'Download website visits', icon: Download, onSelect: () => void Object.assign(document.createElement('a'), { href: url(contactId), download: 'website-visits.txt' }).click() },
        ...(got?.canDelete ? [{ id: 'website-visit-delete', label: 'Delete website visits', icon: Trash2, danger: true, onSelect: () => setSure(true) }] : []),
      ]
    : []
  const dialog = <ConfirmDialog open={sure} onOpenChange={setSure} title="Delete website visits?" description={`Every visit we kept of ${name || 'this person'} is gone for everyone. The totals and the contact stay.`} onConfirm={() => void remove()} />
  return { items, dialog }
}
