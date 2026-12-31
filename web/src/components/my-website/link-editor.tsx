'use client'

/** Today's booking link editor (Settings, Availability), opened from the Website page on one link or a new one. */
import * as React from 'react'
import { BookingLinkDialog, type LinkMember } from '@/app/account/settings/availability/booking-link-dialog'
import { createBody, draftOf, newDraft, patchBody, type LinkDraft, type SettingsLink } from '@/app/account/settings/availability/booking-link-form'
import { toast } from '@/lib/toast'

/** A link's id, or a new one. */
export type LinkToEdit = string
interface Links {
  links: SettingsLink[]
  handles: { me: string | null; workspace: string | null }
  can_manage: boolean
  user_id: string
}
const URL = '/api/account/booking-links'

async function call<T>(url: string, init?: { method: string; body: unknown }): Promise<{ data: T | null; error?: string }> {
  const res = await fetch(url, init && { method: init.method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(init.body) }).catch(() => null)
  const json = (await res?.json().catch(() => null)) as (T & { error?: string }) | null
  return res?.ok && json ? { data: json } : { data: null, error: json?.error }
}

export function LinkEditor({ edit, onClose, onSaved }: { edit: LinkToEdit | null; onClose: () => void; /** With the new link's id, when one was made. */ onSaved: (made?: string) => Promise<void> }) {
  const [at, setAt] = React.useState<{ edit: LinkToEdit; list: Links; members: LinkMember[] } | null>(null)
  const [busy, setBusy] = React.useState(false)
  const close = React.useRef(onClose)
  React.useEffect(() => {
    close.current = onClose
  })
  React.useEffect(() => {
    if (!edit) return setAt(null)
    let gone = false
    void Promise.all([call<Links>(URL), call<{ members?: Array<{ user_id: string; display_name: string | null }> }>('/api/account/workspace/members')]).then(([links, people]) => {
      if (gone) return
      if (!links.data || (edit !== 'new' && !links.data.links.some((l) => l.id === edit))) {
        toast.error(links.error ?? 'That didn’t open. Try again.')
        return close.current()
      }
      setAt({ edit, list: links.data, members: (people.data?.members ?? []).map((m) => ({ userId: m.user_id, name: m.display_name?.trim() || 'A teammate' })) })
    })
    return () => {
      gone = true
    }
  }, [edit])
  if (!at || at.edit !== edit) return null
  const link = at.list.links.find((l) => l.id === at.edit)
  const base = (h: string | null, fallback: string) => `${window.location.host}/book/${h || fallback}/`
  const save = async (draft: LinkDraft) => {
    const body = link ? patchBody(link, draft) : createBody(draft)
    if (link && !Object.keys(body).length) return onClose()
    setBusy(true)
    const out = await call<{ link: SettingsLink }>(link ? `${URL}/${link.id}` : URL, { method: link ? 'PATCH' : 'POST', body })
    setBusy(false)
    if (!out.data) return void toast.error(out.error ?? 'That didn’t save. Try again.')
    onClose()
    await onSaved(link ? undefined : out.data.link.id)
  }
  return (
    <BookingLinkDialog
      key={at.edit}
      open
      onOpenChange={(o) => !o && onClose()}
      initial={link ? draftOf(link) : newDraft(at.list.user_id)}
      editing={!!link}
      addressBase={{ me: base(link ? link.profile : at.list.handles.me, 'your-name'), team: base(at.list.handles.workspace, 'team') }}
      members={at.members}
      canTeam={at.list.can_manage}
      busy={busy}
      onSave={(d) => void save(d)}
    />
  )
}
