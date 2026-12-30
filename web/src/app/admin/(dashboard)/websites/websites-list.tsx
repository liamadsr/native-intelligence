'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import type { AdminSite } from '@/lib/sites/reports'
import { toast } from '@/lib/toast'

const STATUS: Record<AdminSite['status'], string> = { new: 'Not made yet', making: 'Being made', draft: 'Not online', online: 'Online', offline: 'Offline', taken_down: 'Taken offline by us' }

export function WebsitesList({ sites }: { sites: AdminSite[] }) {
  const router = useRouter()
  const [asking, setAsking] = useState<AdminSite | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const act = async (siteId: string, action: 'take_down' | 'allow' | 'settle') => {
    setBusy(siteId)
    const res = await fetch('/api/admin/websites', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ siteId, action }) }).catch(() => null)
    setBusy(null)
    // Also after a no: a site can be off here while its host hasn't answered yet.
    router.refresh()
    if (!res?.ok) return void toast.error(((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? 'That didn’t work. Try again.')
  }
  if (!sites.length) return <p className="mt-6 text-sm text-muted-foreground">No websites yet.</p>
  return (
    <ul className="mt-6 divide-y divide-border">
      {sites.map((s) => (
        <li key={s.id} className="flex flex-wrap items-start gap-3 py-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-medium">{s.name}</p>
            <p className="text-sm text-muted-foreground">
              <a href={s.url} target="_blank" rel="noreferrer nofollow" className="underline-offset-4 hover:underline">{s.url.replace(/^https?:\/\//, '')}</a> · {STATUS[s.status]}
            </p>
            {s.reports.map((r) => (
              <p key={r.id} className="mt-1 text-sm">
                {r.from === 'owner' ? 'Its owner says our check is wrong' : r.reason}
                {r.words && `: ${r.words}`}
                {r.contact && <span className="text-muted-foreground"> ({r.contact})</span>}
              </p>
            ))}
          </div>
          {s.reports.length > 0 && <Button size="sm" variant="ghost" disabled={busy === s.id} onClick={() => void act(s.id, 'settle')}>Mark as read</Button>}
          {s.status === 'taken_down' ? (
            <Button size="sm" variant="secondary" disabled={busy === s.id} onClick={() => void act(s.id, 'allow')}>Allow again</Button>
          ) : (
            <Button size="sm" variant="destructive" disabled={busy === s.id} onClick={() => setAsking(s)}>Take offline</Button>
          )}
        </li>
      ))}
      <ConfirmDialog
        open={!!asking}
        onOpenChange={(open) => !open && setAsking(null)}
        title={`Take ${asking?.name ?? 'this website'} offline?`}
        description="Visitors see that it's closed, and its owner can't put it back until you allow it again."
        confirmLabel="Take it offline"
        onConfirm={() => asking && void act(asking.id, 'take_down')}
      />
    </ul>
  )
}
