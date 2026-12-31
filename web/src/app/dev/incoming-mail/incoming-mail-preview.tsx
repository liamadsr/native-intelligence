'use client'

/** Incoming on made-up mail (see page.tsx). Made-up people and addresses only (`.example`). */
import { useEffect, useState } from 'react'
import { InboxView } from '@/components/inbox/inbox-view'
import { AppToaster } from '@/components/toast/app-toaster'
import type { ImportantReason, ThreadIncoming } from '@/lib/email/important'
import { mailItems, type InboxMailRow } from '@/lib/inbox/items'

const ME = 'alex@fernhill.example'

interface Mail {
  id: string
  from: { name: string; email: string }
  subject: string
  text: string
  minutes: number
  reply?: boolean
  category: string
  reason: ImportantReason | null
  kind: ThreadIncoming['kind']
}

const START: Mail[] = [
  { id: 'bank', from: { name: 'Harborline Bank', email: 'alerts@harborline.example' }, subject: 'New sign-in to your account', minutes: 18, category: 'notification', reason: 'security', kind: 'account_or_security', text: 'Hi Alex,\n\nSomeone signed in to your Harborline account today at 10:01 AM, from a Windows computer in Newark.\n\nIf this was you, there’s nothing to do.\n\nIf it wasn’t, open the Harborline app and choose Lock my account.\n\nHarborline Bank' },
  { id: 'rollout', from: { name: 'Hannah Cole', email: 'hannah@larkspur.example' }, subject: 'Re: January rollout dates', minutes: 60, reply: true, category: 'personal', reason: null, kind: 'conversation', text: 'Hi Alex,\n\nJanuary 11 works for the first shop. For the second one we would need to push to the 18th.\n\nThanks,\nHannah' },
  { id: 'flight', from: { name: 'Skyway Air', email: 'trips@skyway.example' }, subject: 'Your 9:40 flight now leaves at 11:15', minutes: 125, category: 'notification', reason: 'plans', kind: 'meeting', text: 'Your flight on Tuesday now leaves at 11:15 AM.' },
  { id: 'payment', from: { name: 'Cloudpost', email: 'billing@cloudpost.example' }, subject: 'Your December payment didn’t go through', minutes: 185, category: 'transactional', reason: 'payment', kind: 'receipt_or_bill', text: 'We couldn’t charge your card for December.' },
  { id: 'parcel', from: { name: 'Tilden Books', email: 'post@tilden.example' }, subject: 'Your order is on its way', minutes: 200, category: 'notification', reason: null, kind: 'delivery', text: 'Your order leaves our shop today.' },
]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

/** Everything under /api is answered here, from one list kept while the page is open. */
function answerer() {
  const mails = START.map((m) => ({ ...m }))
  const now = Date.now()
  const row = (m: Mail) => ({
    id: m.id, provider: 'google', provider_thread_id: m.id, provider_message_id: `${m.id}-1`, account_id: 'box', folder: 'inbox',
    last_message_at: new Date(now - m.minutes * 60_000).toISOString(), is_unread: true, needs_reply: !!m.reply, auto_classified: m.category,
    important_reason: m.reason, subject: m.subject, from_name: m.from.name, from_email: m.from.email, message_count: 1,
  })
  const incoming = (m: Mail): ThreadIncoming => ({ reason: m.reason, kind: m.kind, sender: m.from, rule: null })
  return (path: string, body: Record<string, unknown> | null): Response => {
    if (path === '/api/account/inbox') {
      const rows = mails.map(row).filter((r) => r.needs_reply || r.important_reason)
      return json({ items: mailItems(rows as unknown as InboxMailRow[]), held: [], mail: rows })
    }
    const m = mails.find((x) => path.startsWith(`/api/account/email/threads/${x.id}`))
    if (m && path.endsWith('/incoming')) {
      if (body?.undo) {
        m.reason = body.undo as ImportantReason
        return json({ ok: true })
      }
      const before = m.reason
      m.reason = body?.action === 'show' || body?.action === 'always' ? (m.reason ?? 'other') : null
      return json({ before })
    }
    if (m && path.endsWith('/labels')) return json({ labels: [] })
    if (m && path === `/api/account/email/threads/${m.id}`) {
      const at = new Date(now - m.minutes * 60_000).toISOString()
      return json({
        threadId: m.id, accountId: 'box', mailboxEmail: ME, indexId: null, subject: m.subject, contact: null, drafts: [],
        metadata: { needs_reply: !!m.reply, auto_classified: m.category, linked_capture_id: null },
        incoming: incoming(m),
        messages: [{ id: `${m.id}-1`, threadId: m.id, from: m.from, to: [{ name: 'Alex Rivera', email: ME }], cc: [], subject: m.subject, date: at, bodyHtml: null, bodyText: m.text, isUnread: false, isStarred: false, hasAttachments: false, attachments: [] }],
      })
    }
    return json({})
  }
}

export default function IncomingMailPreview() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const theme = new URLSearchParams(window.location.search).get('theme')
    if (theme) document.documentElement.classList.toggle('dark', theme === 'dark')
    const real = window.fetch
    const answer = answerer()
    window.fetch = async (input, init) => {
      const url = new URL(String(input instanceof Request ? input.url : input), window.location.origin)
      if (!url.pathname.startsWith('/api/')) return real(input, init)
      return answer(url.pathname, typeof init?.body === 'string' ? JSON.parse(init.body) : null)
    }
    setReady(true)
    return () => {
      window.fetch = real
    }
  }, [])
  if (!ready) return null
  return (
    <>
      <AppToaster topBar={false} />
      <main className="h-dvh bg-background">
        <InboxView />
      </main>
    </>
  )
}
