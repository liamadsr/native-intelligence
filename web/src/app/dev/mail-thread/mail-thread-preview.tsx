'use client'

/**
 * The thread pane on a made-up thread (see page.tsx). Every request under
 * /api/account/ is answered here: the thread, its labels, its shares, the
 * scheduled list, and Send (which only waits a moment and says it sent).
 * Made-up people and addresses only (`.example`).
 */
import { useEffect, useRef, useState } from 'react'
import { AppToaster } from '@/components/toast/app-toaster'
import { EmailThreadDetail, type ThreadKeyActions } from '@/components/email/email-thread-detail'
import type { UnsubscribeOffer } from '@/lib/email/unsubscribe-offer'
import { MarketingSky } from '@/components/sky/marketing-sky'

const ME = 'jordan@northwind.example'

const THREAD = {
  threadId: 'preview-thread',
  accountId: 'preview-account',
  mailboxEmail: ME,
  indexId: null,
  subject: 'Pilot scope for the Harborline rollout',
  contact: null,
  drafts: [],
  metadata: { needs_reply: true, auto_classified: 'important', linked_capture_id: null },
  messages: [
    {
      id: 'm1',
      threadId: 'preview-thread',
      from: { name: 'Sam Rivera', email: 'sam@harborline.example' },
      to: [{ name: 'Jordan Vale', email: ME }],
      cc: [{ name: 'Priya Natarajan', email: 'priya@harborline.example' }],
      subject: 'Pilot scope for the Harborline rollout',
      date: '2026-09-08T16:12:00Z',
      bodyHtml: null,
      bodyText: 'Hi Jordan, sharing the first cut of the pilot scope. Three sites, six weeks, and a weekly check-in with our ops lead.',
      isUnread: false,
      isStarred: false,
      hasAttachments: false,
      attachments: [],
    },
    {
      id: 'm2',
      threadId: 'preview-thread',
      from: { name: 'Jordan Vale', email: ME },
      to: [{ name: 'Sam Rivera', email: 'sam@harborline.example' }],
      cc: [{ name: 'Priya Natarajan', email: 'priya@harborline.example' }],
      subject: 'Re: Pilot scope for the Harborline rollout',
      date: '2026-09-08T18:40:00Z',
      bodyHtml: null,
      bodyText: 'Thanks Sam. Six weeks works. Could we start with the Portside site?',
      isUnread: false,
      isStarred: false,
      hasAttachments: false,
      attachments: [],
    },
    {
      id: 'm3',
      threadId: 'preview-thread',
      from: { name: 'Sam Rivera', email: 'sam@harborline.example' },
      to: [{ name: 'Jordan Vale', email: ME }],
      cc: [{ name: 'Priya Natarajan', email: 'priya@harborline.example' }],
      subject: 'Re: Pilot scope for the Harborline rollout',
      date: '2026-09-09T09:05:00Z',
      bodyHtml:
        '<div><p>Hi Jordan,</p><p>Portside first makes sense. I’ve attached the revised plan with the site order and the check-in calendar. Two open questions on our side:</p><ul><li>Do you want the ops dashboard live in week one, or after the first check-in?</li><li>Who on your team should get the weekly summary?</li></ul><p>If it helps, Priya can walk your team through the plan on Thursday.</p><p>Best,<br>Sam</p></div><div class="gmail_quote"><p>On Mon, Sep 8, Jordan Vale wrote:</p><blockquote>Thanks Sam. Six weeks works. Could we start with the Portside site?</blockquote></div>',
      bodyText: null,
      isUnread: false,
      isStarred: false,
      hasAttachments: true,
      attachments: [
        { name: 'Harborline pilot plan v2.pdf', size: 482_133, mimeType: 'application/pdf' },
        { name: 'Check-in calendar.xlsx', size: 38_420, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
      ],
    },
  ],
}

/**
 * `?mail=list`: a mailing list's email, for its Unsubscribe. `&way=` one_click
 * (the default), mailto or link; `&answer=` what the tap gets: ok (the
 * default), no_answer, permission, changed or dropped; `&done=1`: already
 * unsubscribed; `&trust=suspicious`: it looks like phishing.
 */
function listThread(params: URLSearchParams) {
  const kind = (params.get('way') ?? 'one_click') as UnsubscribeOffer['kind']
  const suspicious = params.get('trust') === 'suspicious'
  const from = { name: 'Deskhouse', email: 'news@deskhouse.example' }
  return {
    ...THREAD,
    subject: 'Your January member perks',
    metadata: { needs_reply: false, auto_classified: suspicious ? null : 'newsletter', linked_capture_id: null },
    trust: suspicious ? 'suspicious' : null,
    unsubscribe: suspicious
      ? null
      : {
          kind,
          key: '0'.repeat(32),
          host: 'deskhouse.example',
          ...(kind === 'link' ? { url: 'https://deskhouse.example/preferences' } : {}),
          sender: from,
          done: params.get('done') ? { way: kind === 'mailto' ? 'mailto' : 'one_click', at: '2026-12-28T15:00:00Z' } : null,
        },
    messages: [
      {
        ...THREAD.messages[0],
        from,
        cc: [],
        subject: 'Your January member perks',
        date: '2026-12-28T14:40:00Z',
        bodyText:
          'Hi Jordan,\n\nHere’s what’s new at Deskhouse in January.\n\nFree coffee tastings on Thursdays, two new phone rooms on the fourth floor, and 20% off meeting rooms booked before the 15th.\n\nSee you around the building,\nThe Deskhouse team',
      },
    ],
  }
}

function unsubscribeAnswer(params: URLSearchParams): Response {
  const answer = params.get('answer') ?? 'ok'
  if (answer === 'dropped') throw new TypeError('Failed to fetch')
  if (answer === 'ok') return json({ ok: true, way: params.get('way') === 'mailto' ? 'mailto' : 'one_click', at: new Date().toISOString() })
  return json({
    ok: false,
    reason: answer,
    ...(answer === 'permission' ? { provider: 'microsoft', mailbox: ME } : {}),
    ...(answer === 'changed' ? { offer: { kind: 'mailto', key: '1'.repeat(32), host: 'deskhouse.example' } } : {}),
  })
}

const LIST = [
  { id: 'preview-thread', from: 'Sam Rivera', subject: 'Pilot scope for the Harborline rollout', snippet: 'Portside first makes sense. I’ve attached…', when: 'Sep 9', unread: false, selected: true },
  { id: 't2', from: 'Lee Park', subject: 'Invoice 2041', snippet: 'Attached is the invoice for September…', when: 'Sep 8', unread: true },
  { id: 't3', from: 'Maya Chen', subject: 'Coffee next week?', snippet: 'I’m around Tuesday or Wednesday…', when: 'Sep 7', unread: false },
  { id: 't4', from: 'Ops Weekly', subject: 'Your weekly summary', snippet: 'Three sites on track, one waiting…', when: 'Sep 6', unread: false },
]

const SNIPPETS = [
  { id: 'snip-1', name: 'Meeting follow-up', shortcut: 'followup', body: 'Hi {{first_name}}, thanks for the call on {{date}}. Next steps:\n\n- Send the proposal\n- Book a demo', visibility: 'workspace', mine: false, canEdit: false, updatedAt: '2026-11-23T00:00:00Z' },
  { id: 'snip-2', name: 'Signature', shortcut: 'sig', body: 'Best,\n\n**Rosa**', visibility: 'personal', mine: true, canEdit: true, updatedAt: '2026-11-23T00:00:00Z' },
]

const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

function useFixtureRoutes() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const real = window.fetch
    const params = new URLSearchParams(window.location.search)
    window.fetch = async (input, init) => {
      const url = String(input instanceof Request ? input.url : input)
      const path = new URL(url, window.location.origin).pathname
      if (!path.startsWith('/api/')) return real(input, init)
      if (path === '/api/account/email/send') {
        await new Promise((r) => setTimeout(r, 500))
        return json({ message_id: 'preview-sent', thread_id: 'preview-thread', rfc_message_id: null })
      }
      if (path === '/api/account/email/save-draft') return json({ draft_id: 'preview-draft', thread_id: 'preview-thread' })
      if (path.startsWith('/api/account/email/scheduled')) return json({ scheduled: [] })
      if (path.endsWith('/labels')) return json({ labels: [] })
      if (path === '/api/account/email/threads/preview-thread') return json(params.get('mail') === 'list' ? listThread(params) : THREAD)
      if (path.endsWith('/unsubscribe')) {
        await new Promise((r) => setTimeout(r, 800))
        return unsubscribeAnswer(params)
      }
      if (path.startsWith('/api/account/email/shares')) return json({ shares: [], links: [] })
      // `;` in the composer (docs/plans/snippets.md): two made-up snippets.
      if (path === '/api/account/snippets') return json({ snippets: SNIPPETS, me: { name: 'Jordan Reyes' } })
      // Anything else under /api answers empty: this page talks to no server.
      return json({})
    }
    setReady(true)
    return () => {
      window.fetch = real
    }
  }, [])
  return ready
}

export default function MailThreadPreview() {
  const ready = useFixtureRoutes()
  const keys = useRef<ThreadKeyActions | null>(null)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('theme') === 'dark') document.documentElement.classList.add('dark')
    if (params.get('theme') === 'light') document.documentElement.classList.remove('dark')
  }, [])
  useEffect(() => {
    if (!ready) return
    const mode = new URLSearchParams(window.location.search).get('compose')
    if (!mode) return
    const t = setTimeout(() => {
      if (mode === 'replyAll') keys.current?.replyAll()
      else if (mode === 'forward') keys.current?.forward()
      else keys.current?.reply()
    }, 800)
    return () => clearTimeout(t)
  }, [ready])
  if (!ready) return null
  return (
    <>
      <MarketingSky />
      <AppToaster topBar={false} />
      <main className="relative flex h-dvh gap-3 p-4">
        <section className="hidden w-[340px] shrink-0 flex-col overflow-hidden rounded-3xl bg-background/80 shadow-sm backdrop-blur-xl md:flex">
          <div className="px-4 pb-2 pt-4 text-sm font-semibold">Inbox</div>
          {LIST.map((t) => (
            <div key={t.id} className={`mx-2 rounded-2xl px-3 py-2.5 ${t.selected ? 'bg-foreground/[0.06]' : ''}`}>
              <div className="flex items-baseline gap-2">
                <span className={`truncate text-sm ${t.unread ? 'font-semibold' : 'font-medium'}`}>{t.from}</span>
                <span className="ml-auto shrink-0 text-xs text-muted-foreground">{t.when}</span>
              </div>
              <div className="truncate text-sm">{t.subject}</div>
              <div className="truncate text-xs text-muted-foreground">{t.snippet}</div>
            </div>
          ))}
        </section>
        <section className="min-w-0 flex-1 overflow-hidden rounded-3xl bg-background/80 shadow-sm backdrop-blur-xl">
          <EmailThreadDetail threadId="preview-thread" ownAddresses={[ME]} keyActionsRef={keys} onPrev={() => {}} onNext={() => {}} />
        </section>
      </main>
    </>
  )
}
