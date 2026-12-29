'use client'

import { useEffect, useState } from 'react'
import { toast } from '@/lib/toast'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { FOLLOWUP_CHOICES, NUDGE_CHOICES, waitedFor, type LeadSettings } from '@/lib/leads/types'

/** Settings › Leads: who counts as a lead, and when the person is told about one. Everything starts on. */

const NEVER = 'never'
const minutesLabel = (m: number) => {
  const words = waitedFor(new Date(0).toISOString(), m * 60_000)
  return `After ${words.replace(/ h\b/, m === 60 ? ' hour' : ' hours')}`
}
export const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12} ${h < 12 || h === 24 ? 'AM' : 'PM'}`

export default function LeadsSettingsPage() {
  const [settings, setSettings] = useState<LeadSettings | null>(null)
  const [canEdit, setCanEdit] = useState(false)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    fetch('/api/account/leads/settings')
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error('settings failed'))))
      .then((d: { settings: LeadSettings; can_edit: boolean }) => {
        setSettings(d.settings)
        setCanEdit(d.can_edit)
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
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        {line && <p className="text-sm text-muted-foreground">{line}</p>}
      </div>
      <div className="flex shrink-0 items-center gap-2">{control}</div>
    </div>
  )
  const pick = (label: string, value: string, options: Array<[string, string]>, onPick: (v: string) => void) => (
    <Select value={value} onValueChange={onPick} disabled={!canEdit}>
      <SelectTrigger aria-label={label} className="h-8 w-auto min-w-28 text-sm">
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
    <div className="mx-auto max-w-2xl space-y-6 p-6" data-leads-settings="">
      <div>
        <h1 className="text-xl font-semibold">Leads</h1>
        <p className="text-sm text-muted-foreground">Who counts as a lead, and when to tell you about one.</p>
      </div>
      {failed && <p className="text-sm text-muted-foreground">These settings didn’t load. Open the page again.</p>}
      {settings && (
        <>
          {!canEdit && <p className="text-sm text-muted-foreground">Only workspace admins can change these.</p>}
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Where leads come from</CardTitle>
              <CardDescription>A new person from any of these goes into Leads.</CardDescription>
            </CardHeader>
            <CardContent className="divide-y divide-border">
              {row('Email', 'Someone new writes to your mailbox about work', <Switch aria-label="Email" checked={settings.email} onCheckedChange={(v) => void change({ email: v })} disabled={!canEdit} />)}
              {row(
                'Phone service',
                'Reads the alert it emails after each call. Spam calls are skipped.',
                <Switch aria-label="Phone service" checked={settings.phone} onCheckedChange={(v) => void change({ phone: v })} disabled={!canEdit} />,
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle className="text-base">When to tell you</CardTitle>
            </CardHeader>
            <CardContent className="divide-y divide-border">
              {row('When a lead comes in', null, <Switch aria-label="When a lead comes in" checked={settings.notify_new} onCheckedChange={(v) => void change({ notify_new: v })} disabled={!canEdit} />)}
              {row(
                'When nobody has answered',
                'Starts at 2 hours',
                pick(
                  'When nobody has answered',
                  settings.nudge_minutes === null ? NEVER : String(settings.nudge_minutes),
                  [...withOwn(NUDGE_CHOICES, settings.nudge_minutes).map((m): [string, string] => [String(m), minutesLabel(m)]), [NEVER, 'Never']],
                  (v) => void change({ nudge_minutes: v === NEVER ? null : Number(v) }),
                ),
              )}
              {row(
                'Follow up',
                'The date set on a lead once you have answered',
                pick(
                  'Follow up',
                  settings.followup_days === null ? NEVER : String(settings.followup_days),
                  [...withOwn(FOLLOWUP_CHOICES, settings.followup_days).map((d): [string, string] => [String(d), d === 1 ? 'After 1 day' : `After ${d} days`]), [NEVER, 'No date']],
                  (v) => void change({ followup_days: v === NEVER ? null : Number(v) }),
                ),
              )}
              {row(
                'Hours',
                'You hear about leads between these, on your own clock',
                <>
                  {pick('From', String(settings.hours_start), Array.from({ length: settings.hours_end }, (_, h): [string, string] => [String(h), hourLabel(h)]), (v) => void change({ hours_start: Number(v) }))}
                  <span className="text-sm text-muted-foreground">to</span>
                  {pick('To', String(settings.hours_end), Array.from({ length: 24 - settings.hours_start }, (_, i): [string, string] => [String(settings.hours_start + 1 + i), hourLabel(settings.hours_start + 1 + i)]), (v) => void change({ hours_end: Number(v) }))}
                </>,
              )}
            </CardContent>
          </Card>
        </>
      )}
    </div>
  )
}
