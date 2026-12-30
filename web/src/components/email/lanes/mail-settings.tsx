'use client'

/**
 * Settings › Email & CRM › Mail: the person's lanes, when an unanswered email
 * comes back, and what leaves the inbox by itself. Theirs in every workspace.
 */
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { Plus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import type { Lane, MailSettings as Settings } from '@/lib/email/lanes'
import { toast } from '@/lib/toast'

type LaneLine = Lane & { rule: string | null; always: number }
interface Loaded {
  settings: Settings
  lanes: LaneLine[]
  team_domain: string | null
}
type Fit = { id: string; account?: string }

const LANES_URL = '/api/account/email/lanes'
const send = async (url: string, method: string, body?: unknown) => {
  const res = await fetch(url, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
  const json = (await res.json().catch(() => ({}))) as Record<string, unknown> & { error?: string }
  if (!res.ok) throw new Error(json.error ?? 'Your change wasn’t saved')
  return json
}
const say = (err: unknown) => toast.error(err instanceof Error ? err.message : 'Your change wasn’t saved')

/** What a lane holds, in one line. */
export function laneLine(lane: Pick<LaneLine, 'id' | 'rule'>, teamDomain: string | null): string {
  if (lane.id === 'needs') return 'Someone is waiting on you, nobody answered you, or a snooze is up'
  if (lane.id === 'customers') return 'Anyone at a company in Contacts'
  if (lane.id === 'team') return teamDomain ? `Anyone at ${teamDomain}` : 'Everyone in your workspace'
  return lane.rule ?? ''
}

function Row({ title, line, children }: { title: string; line: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3 first:pt-0 last:pb-0">
      <div className="min-w-0">
        <p className="text-sm font-medium">{title}</p>
        <p className="text-sm text-muted-foreground">{line}</p>
      </div>
      <div className="flex shrink-0 items-center gap-2">{children}</div>
    </div>
  )
}

/** A new lane, or a change to one. Null `lane`: new. */
function LaneForm({ lane, onClose, onSaved }: { lane: LaneLine | null; onClose: () => void; onSaved: () => void }) {
  const own = !lane || lane.own
  const [name, setName] = useState(lane?.name ?? '')
  const [rule, setRule] = useState(lane?.rule ?? '')
  const [always, setAlways] = useState<string | null>(lane ? null : '')
  const [busy, setBusy] = useState(false)
  const [fit, setFit] = useState<{ of: string; fits: Fit[]; who: string[] } | 'counting' | null>(null)
  const asked = useRef(0)

  useEffect(() => {
    if (!lane) return
    let live = true
    fetch(`${LANES_URL}/${lane.id}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((d: { lane: { always: string[] } }) => live && setAlways(d.lane.always.join('\n')))
      .catch(() => live && say(new Error('This lane didn’t load')))
    return () => {
      live = false
    }
  }, [lane])

  const words = `${name.trim()}\n${rule.trim()}`
  /** Counts what would go in it, once the person has written what does. */
  const count = async () => {
    if (lane || !name.trim() || !rule.trim() || (fit && fit !== 'counting' && fit.of === words)) return
    const turn = ++asked.current
    setFit('counting')
    const got = await send(`${LANES_URL}/fit`, 'POST', { name, rule }).catch(() => null)
    if (turn === asked.current) setFit(got ? { of: words, fits: got.fits as Fit[], who: (got.who as string[] | undefined) ?? [] } : null)
  }

  const save = async () => {
    setBusy(true)
    try {
      if (!lane) await send(LANES_URL, 'POST', { name, rule, threads: fit && fit !== 'counting' && fit.of === words ? fit.fits : [] })
      else await send(`${LANES_URL}/${lane.id}`, 'PATCH', { ...(own ? { name, rule } : {}), ...(always === null ? {} : { always: always.split(/[\s,]+/).filter(Boolean) }) })
      onSaved()
    } catch (err) {
      say(err)
      setBusy(false)
    }
  }
  const remove = async () => {
    setBusy(true)
    try {
      await send(`${LANES_URL}/${lane!.id}`, 'DELETE')
      onSaved()
    } catch (err) {
      say(err)
      setBusy(false)
    }
  }

  const n = fit && fit !== 'counting' && fit.of === words ? fit.fits.length : null
  const who = n && fit && fit !== 'counting' ? fit.who : []
  const from = who.length ? `, from ${who.length > 1 ? `${who.slice(0, -1).join(', ')} and ${who.at(-1)}` : who[0]}` : ''
  return (
    <form
      className="space-y-3 py-3"
      data-lane-form=""
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      {own && (
        <>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Name</span>
            <Input value={name} onChange={(e) => setName(e.target.value)} onBlur={() => void count()} maxLength={40} required autoFocus />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Who or what goes in it</span>
            <Textarea value={rule} onChange={(e) => setRule(e.target.value)} onBlur={() => void count()} maxLength={300} rows={2} required placeholder="Suppliers, and anything about an order we placed" />
          </label>
        </>
      )}
      {lane && (
        <label className="block space-y-1 text-sm">
          <span className="font-medium">Always goes here</span>
          <Textarea value={always ?? ''} onChange={(e) => setAlways(e.target.value)} disabled={always === null} rows={3} placeholder={'name@company.com\ncompany.com'} />
        </label>
      )}
      {!lane && (fit === 'counting' || n !== null) && (
        <p className="text-sm text-muted-foreground" role="status">
          {n === null ? 'Looking at last month’s email' : n === 0 ? 'No email from the last month fits.' : n === 1 ? `1 email from the last month fits${from}.` : `${n} emails from the last month fit${from}.`}
        </p>
      )}
      <div className="flex items-center gap-2">
        <Button type="submit" size="sm" disabled={busy || (own && (!name.trim() || !rule.trim()))}>
          {lane ? 'Save' : 'Add lane'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
        {lane?.own && (
          <Button type="button" size="sm" variant="ghost" className="ml-auto" disabled={busy} onClick={() => void remove()}>
            Remove lane
          </Button>
        )}
      </div>
    </form>
  )
}

export function MailSettings() {
  const [data, setData] = useState<Loaded | null>(null)
  const [failed, setFailed] = useState(false)
  const [editing, setEditing] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/account/email/mail-settings')
      if (!res.ok) throw new Error()
      const got = (await res.json()) as Loaded
      setData(got)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => void load(), [load])

  const change = async (patch: Partial<Settings>) => {
    if (!data) return
    const before = data.settings
    const put = (settings: Settings) => setData((d) => d && { ...d, settings })
    put({ ...before, ...patch })
    try {
      put((await send('/api/account/email/mail-settings', 'PATCH', patch)).settings as Settings)
    } catch (err) {
      put(before)
      say(err)
    }
  }
  const saved = () => {
    setEditing(null)
    void load()
  }

  if (failed && !data) return <p className="text-sm text-muted-foreground">Your mail settings didn’t load. Open the page again.</p>
  if (!data) return null
  const shown = data.lanes.filter((l) => l.id !== 'other')
  return (
    <>
      <div>
        <h2 className="text-xl font-semibold">Mail</h2>
        <p className="text-sm text-muted-foreground">Your lanes, and what happens to email you don’t need to see.</p>
      </div>
      <Card data-mail-settings="">
        <CardHeader>
          <CardTitle className="text-base">Lanes</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          {shown.map((lane) =>
            editing === lane.id ? (
              <LaneForm key={lane.id} lane={lane} onClose={() => setEditing(null)} onSaved={saved} />
            ) : (
              <Row key={lane.id} title={lane.name} line={laneLine(lane, data.team_domain)}>
                {lane.id === 'needs' ? (
                  <span className="text-sm text-muted-foreground">Always first</span>
                ) : (
                  <Button size="sm" variant="ghost" aria-label={`Change ${lane.name}`} onClick={() => setEditing(lane.id)}>
                    Change
                  </Button>
                )}
              </Row>
            ),
          )}
          {editing === 'new' ? (
            <LaneForm lane={null} onClose={() => setEditing(null)} onSaved={saved} />
          ) : (
            <div className="pt-3">
              <Button size="sm" variant="secondary" onClick={() => setEditing('new')}>
                <Plus aria-hidden className="mr-1.5 h-4 w-4" />
                Add a lane
              </Button>
            </div>
          )}
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Following up</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          <Row title="Bring an email back if nobody answers" line="Only when you asked something. The follow-up is written for you">
            <Select value={String(data.settings.followup_days ?? 0)} onValueChange={(v) => void change({ followup_days: Number(v) || null })}>
              <SelectTrigger className="w-auto gap-2" aria-label="Bring an email back if nobody answers">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {[...new Set([1, 2, 3, 5, 7, data.settings.followup_days ?? 3])].sort((a, b) => a - b).map((n) => (
                  <SelectItem key={n} value={String(n)}>{n === 7 ? 'After a week' : n === 1 ? 'After a day' : `After ${n} days`}</SelectItem>
                ))}
                <SelectItem value="0">Never</SelectItem>
              </SelectContent>
            </Select>
          </Row>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Clearing the inbox</CardTitle>
        </CardHeader>
        <CardContent className="divide-y divide-border">
          <Row title="Archive receipts and updates" line="You can undo it from Needs you">
            <Switch aria-label="Archive receipts and updates" checked={data.settings.tidy} onCheckedChange={(v) => void change({ tidy: v })} />
          </Row>
          <Row title="Move junk to Spam" line="Junk stays there for 30 days, with the reason next to it">
            <Switch aria-label="Move junk to Spam" checked={data.settings.junk} onCheckedChange={(v) => void change({ junk: v })} />
          </Row>
        </CardContent>
      </Card>
    </>
  )
}
