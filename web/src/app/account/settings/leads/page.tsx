'use client'

import type * as React from 'react'
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { toast } from '@/lib/toast'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { openTarget } from '@/lib/chat-cards/open-card'
import { Button } from '@/components/ui/button'
import { useOptionalSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'
import { FOLLOWUP_CHOICES, NUDGE_CHOICES, waitedFor, type LeadSettings, type LeadSource, type LeadWays } from '@/lib/leads/types'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

/** Settings › Leads: every way in and its state, and when the person is told. Everything starts on. */

const NEVER = 'never'
const minutesLabel = (m: number) => {
  const words = waitedFor(new Date(0).toISOString(), m * 60_000)
  return `After ${words.replace(/ h\b/, m === 60 ? ' hour' : ' hours')}`
}
export const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`

/** "today at 7:43 AM", "Dec 12". */
function lastLead(at: string): string {
  const d = new Date(at)
  if (d.toDateString() === new Date().toDateString()) return `today at ${d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' })}`
  return d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}

export default function LeadsSettingsPage() {
  const { name } = useAssistantName()
  const [settings, setSettings] = useState<LeadSettings | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [ways, setWays] = useState<LeadWays | null>(null)
  const [testing, setTesting] = useState(false)
  // No overlay when this page is opened by its own address.
  const overlay = useOptionalSettingsOverlay()
  const router = useRouter()
  /** The website's forms are managed in one place, the Website page. */
  const openWebsite = () => {
    if (!overlay) return router.push('/account?page=website')
    overlay.closeSettings()
    openTarget({ type: 'page', slug: 'website' }, { from: 'settings' })
  }
  const openSettings = (path: string) => (overlay ? overlay.openSettings(path) : router.push(`/account/settings/${path}`))
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/account/leads/settings')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('settings failed'))))
      .then((d: { settings: LeadSettings; can_edit: boolean; ways?: LeadWays | null }) => {
        setSettings(d.settings)
        setCanEdit(d.can_edit)
        setWays(d.ways ?? null)
      })
      .catch(() => setFailed(true))
  }, [])

  const change = async (patch: Partial<LeadSettings>) => {
    if (!settings) return
    const before = settings
    setSettings({ ...settings, ...patch })
    try {
      const res = await fetch('/api/account/leads/settings', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(patch) })
      const json = (await res.json().catch(() => ({}))) as { settings?: LeadSettings; error?: string }
      if (!res.ok || !json.settings) throw new Error(json.error ?? 'Your change wasn’t saved')
      setSettings(json.settings)
    } catch (err) {
      setSettings(before)
      toast.error(err instanceof Error ? err.message : 'Your change wasn’t saved')
    }
  }

  const row = (title: string, line: string | null, control: React.ReactNode) => (
    <SettingsRow label={title} hint={line}>
      {control}
    </SettingsRow>
  )
  /** One way in: what it is, its last lead, and its switch, or what sets it up. */
  const way = (source: Exclude<LeadSource, 'manual' | 'chat'>, title: string, line: string, setUp: React.ReactNode = null) => {
    const last = ways?.last[source]
    return row(
      title,
      last ? `${line} Last lead ${lastLead(last)}.` : line,
      <>
        {setUp}
        <Switch aria-label={title} checked={settings![source]} onCheckedChange={(v) => void change({ [source]: v })} disabled={!canEdit} />
      </>,
    )
  }
  const connect = (label: string, path: string) => (
    <Button size="sm" variant="secondary" onClick={() => openSettings(path)}>
      {label}
    </Button>
  )
  const canTest = !!settings?.booking && !!ways && !ways.last.booking
  const test = (kind: 'lead' | 'booking', label: string) => (
    <Button size="sm" variant="secondary" disabled={testing} onClick={() => void sendTest(kind)}>
      {label}
    </Button>
  )
  const sendTest = async (kind: 'lead' | 'booking') => {
    setTesting(true)
    try {
      const res = await fetch('/api/account/leads/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ kind }) })
      if (!res.ok) throw new Error()
      toast.success(kind === 'lead' ? 'Your test lead is on Leads' : 'Your test booking is on Leads, under Booked')
    } catch {
      toast.error('The test didn’t work. Try again')
    } finally {
      setTesting(false)
    }
  }
  const pick = (label: string, value: string, options: Array<[string, string]>, onPick: (v: string) => void) => (
    <Select value={value} onValueChange={onPick} disabled={!canEdit}>
      <SelectTrigger aria-label={label} className="w-auto min-w-28">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([v, l]) => (
          <SelectItem key={v} value={v}>
            {l}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
  /** The choices, and the value in use when it is none of them. */
  const withOwn = (choices: readonly number[], own: number | null) => (own !== null && !choices.includes(own) ? [...choices, own].sort((a, b) => a - b) : choices)

  return (
    <div data-leads-settings="">
      <SettingsPage title="Leads" line="Every way people reach you, and how you hear about a new one.">
      {failed && <p role="alert" className="st-note is-warn !mt-0">These settings didn’t load. Open the page again.</p>}
      {!settings && !failed && <Skeleton className="h-96 w-full rounded-3xl" />}
      {settings && (
        <>
          {!canEdit && <p className="st-note !mt-0">Only workspace admins can change these.</p>}
          <SettingsGroup title="Where leads come from" line="A new person from any of these goes on Leads.">
              {way('email', 'Email', ways?.mailbox ? `${ways.mailbox}. New people who write to you about work.` : 'New people who write to you about work.', ways && !ways.mailbox ? connect('Connect email', 'integrations') : null)}
              {way('phone', 'Calls your phone service takes', 'Reads the alert it emails after each call. Spam calls are skipped.')}
              {way('form', 'Website form', 'Your website’s forms, the emails it sends you, and forms you mark “Brings in work”.', <Button size="sm" variant="secondary" onClick={openWebsite}>Your forms</Button>)}
              {way('booking', 'Bookings', 'Reads the booking email your site sends you, and your booking links in Calendar.', canTest ? test('booking', 'Send a test booking') : null)}
              {way('text', 'Texts to your business number', ways?.number ? `${ways.number}. ${name} writes the answer, and it goes out on your yes.` : `${name} writes the answer, and it goes out on your yes.`, ways && !ways.number ? connect('Set up a number', 'phone') : null)}
              {row('Added by hand', `The plus on Leads, or tell ${name}.`, <span className="st-hint !mt-0">Always on</span>)}
          </SettingsGroup>
          <SettingsGroup title="See it work">
              {row('Send a test lead', 'Makes a pretend lead from you, marked as a test, so you can watch it arrive.', test('lead', 'Send one'))}
          </SettingsGroup>
          <SettingsGroup title="When to tell you">
              {row('When a lead comes in', 'In the app, right away.', <Switch aria-label="When a lead comes in" checked={settings.notify_new} onCheckedChange={(v) => void change({ notify_new: v })} disabled={!canEdit} />)}
              {row(
                'By text too',
                ways?.my_phone ? `To ${ways.my_phone}. Reply YES and the drafted reply goes out.` : 'Reply YES to a lead’s text and the drafted reply goes out.',
                ways && !ways.my_phone ? (
                  connect('Add your phone', 'phone')
                ) : (
                  <Switch aria-label="Also by text" checked={settings.text_me} onCheckedChange={(v) => void change({ text_me: v })} disabled={!canEdit || !settings.notify_new} />
                ),
              )}
              {row(
                'When nobody has answered',
                'Starts at 2 hours.',
                pick(
                  'When nobody has answered',
                  settings.nudge_minutes === null ? NEVER : String(settings.nudge_minutes),
                  [...withOwn(NUDGE_CHOICES, settings.nudge_minutes).map((m): [string, string] => [String(m), minutesLabel(m)]), [NEVER, 'Never']],
                  (v) => void change({ nudge_minutes: v === NEVER ? null : Number(v) }),
                ),
              )}
              {row(
                'Follow up',
                'The date set on a lead once you have answered.',
                pick(
                  'Follow up',
                  settings.followup_days === null ? NEVER : String(settings.followup_days),
                  [...withOwn(FOLLOWUP_CHOICES, settings.followup_days).map((d): [string, string] => [String(d), d === 1 ? 'After 1 day' : `After ${d} days`]), [NEVER, 'No date']],
                  (v) => void change({ followup_days: v === NEVER ? null : Number(v) }),
                ),
              )}
              {row(
                'Hours',
                'You hear about leads between these, on your own clock.',
                <>
                  {pick('From', String(settings.hours_start), Array.from({ length: settings.hours_end }, (_, h): [string, string] => [String(h), hourLabel(h)]), (v) => void change({ hours_start: Number(v) }))}
                  <span className="st-hint !mt-0">to</span>
                  {pick('To', String(settings.hours_end), Array.from({ length: 24 - settings.hours_start }, (_, i): [string, string] => [String(settings.hours_start + 1 + i), hourLabel(settings.hours_start + 1 + i)]), (v) => void change({ hours_end: Number(v) }))}
                </>,
              )}
          </SettingsGroup>
          <SettingsGroup title="If you’ve been away" line="After 14 days without using the app or answering a text.">
              {row('Keep catching leads', 'Forms, bookings, texts and call alerts still land on Leads.', <span className="st-hint !mt-0">Always on</span>)}
              {row('Reading new email and writing replies', 'One text tells you, and a word back starts it again.', <span className="st-hint !mt-0">Pauses after 14 days</span>)}
          </SettingsGroup>
        </>
      )}
      </SettingsPage>
    </div>
  )
}
