'use client'

import { useCallback, useEffect, useState } from 'react'
import { ThinkingOrb } from 'thinking-orbs'
import { Monitor, Loader2, UserPlus, Plus, X } from 'lucide-react'
import { SettingsGroup, SettingsPage, SettingsRow } from '../../../settings-parts'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { isDesktopApp } from '@/lib/platform'
import { isLocalExchangeEnabledForWorkspace, setEnabledWorkspaceIds } from '@/lib/integrations/calendar-local'
import type { LocalCalendarStatus, ExchangeCalendarInfo } from '@/lib/tauri-bridge'

const STORAGE_KEY_DISABLED_CALENDARS = 'ni:local-exchange:disabled-calendars'
const STORAGE_KEY_SYNC_CONTACTS = 'ni:local-exchange:sync-contacts'
const STORAGE_KEY_ENABLED_WORKSPACES = 'ni:local-exchange:enabled-workspaces'

interface Workspace {
  id: string
  name: string
}

function getDisabledCalendarIds(): Set<string> {
  try {
    const stored = localStorage.getItem(STORAGE_KEY_DISABLED_CALENDARS)
    return stored ? new Set(JSON.parse(stored)) : new Set()
  } catch {
    return new Set()
  }
}

function setDisabledCalendarIds(ids: Set<string>) {
  localStorage.setItem(STORAGE_KEY_DISABLED_CALENDARS, JSON.stringify([...ids]))
}

function getSyncContactsEnabled(): boolean {
  try {
    return localStorage.getItem(STORAGE_KEY_SYNC_CONTACTS) === 'true'
  } catch {
    return false
  }
}

export function LocalExchangeDetailView() {
  const [status, setStatus] = useState<LocalCalendarStatus | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDesktop, setIsDesktop] = useState(false)
  const [disabledCalendars, setDisabledCalendars] = useState<Set<string>>(new Set())
  const [syncContacts, setSyncContacts] = useState(false)
  const [isSyncing, setIsSyncing] = useState(false)
  const [syncResult, setSyncResult] = useState<string | null>(null)
  const [workspaces, setWorkspaces] = useState<Workspace[]>([])
  const [enabledWorkspaceIds, setEnabledWsIds] = useState<Set<string>>(new Set())

  const fetchStatus = useCallback(async () => {
    if (!isDesktopApp()) {
      setIsLoading(false)
      return
    }
    try {
      const { tauriBridge } = await import('@/lib/tauri-bridge')
      const result = await tauriBridge.getLocalCalendarStatus()
      setStatus(result)
    } catch {
      // sidecar not available
    } finally {
      setIsLoading(false)
    }
  }, [])

  useEffect(() => {
    setIsDesktop(isDesktopApp())
    setDisabledCalendars(getDisabledCalendarIds())
    setSyncContacts(getSyncContactsEnabled())
    fetchStatus()

    // Load workspace data
    try {
      const stored = localStorage.getItem(STORAGE_KEY_ENABLED_WORKSPACES)
      if (stored) setEnabledWsIds(new Set(JSON.parse(stored)))
    } catch { /* ignore */ }

    fetch('/api/account/workspace/list')
      .then((r) => r.ok ? r.json() : { workspaces: [] })
      .then((data) => {
        const wsList: Workspace[] = data.workspaces || []
        setWorkspaces(wsList)
        // If no workspace preferences set yet, default to all workspaces
        try {
          const stored = localStorage.getItem(STORAGE_KEY_ENABLED_WORKSPACES)
          if (!stored && wsList.length > 0) {
            const allIds = new Set(wsList.map((w) => w.id))
            setEnabledWsIds(allIds)
            setEnabledWorkspaceIds(allIds)
          }
        } catch { /* ignore */ }
      })
      .catch(() => {})
  }, [fetchStatus])

  const handleConnect = async () => {
    setIsConnecting(true)
    try {
      const { tauriBridge } = await import('@/lib/tauri-bridge')
      const result = await tauriBridge.requestCalendarAccess()
      setStatus(result)

      // If access wasn't granted yet (System Settings was opened),
      // poll until the user grants access or 60s elapse.
      if (!result.hasAccess) {
        let attempts = 0
        const maxAttempts = 30 // 30 × 2s = 60s
        const poll = setInterval(async () => {
          attempts++
          try {
            const updated = await tauriBridge.getLocalCalendarStatus()
            if (updated.hasAccess) {
              clearInterval(poll)
              setStatus(updated)
              setIsConnecting(false)
            } else if (attempts >= maxAttempts) {
              clearInterval(poll)
              setIsConnecting(false)
            }
          } catch {
            clearInterval(poll)
            setIsConnecting(false)
          }
        }, 2000)
        return
      }
    } catch (err) {
      console.error('[calendar-access] failed:', err)
      console.error(`Calendar access error: ${err instanceof Error ? err.message : String(err)}`)
    }
    setIsConnecting(false)
  }

  const toggleCalendar = (calId: string) => {
    setDisabledCalendars((prev) => {
      const next = new Set(prev)
      if (next.has(calId)) {
        next.delete(calId)
      } else {
        next.add(calId)
      }
      setDisabledCalendarIds(next)
      return next
    })
  }

  const handleToggleWorkspace = (wsId: string) => {
    setEnabledWsIds((prev) => {
      const next = new Set(prev)
      if (next.has(wsId)) {
        next.delete(wsId)
      } else {
        next.add(wsId)
      }
      setEnabledWorkspaceIds(next)
      return next
    })
  }

  const handleSyncContactsToggle = (enabled: boolean) => {
    setSyncContacts(enabled)
    localStorage.setItem(STORAGE_KEY_SYNC_CONTACTS, enabled ? 'true' : 'false')
  }

  const handleSyncNow = async () => {
    setIsSyncing(true)
    setSyncResult(null)
    try {
      const { tauriBridge } = await import('@/lib/tauri-bridge')
      const now = new Date()
      const past30Days = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000)
      const events = await tauriBridge.getLocalExchangeEvents({
        timeMin: past30Days.toISOString(),
        timeMax: now.toISOString(),
      })

      // Collect unique attendees with emails
      const attendees = new Map<string, string>() // email -> name
      for (const event of events) {
        for (const attendee of event.attendees) {
          // Attendees may be "Name" or "email@domain.com" or "Name <email>"
          const emailMatch = attendee.match(/[\w.-]+@[\w.-]+\.\w+/)
          if (emailMatch) {
            const email = emailMatch[0].toLowerCase()
            if (!attendees.has(email)) {
              const name = attendee.replace(/<.*>/, '').replace(emailMatch[0], '').trim() || email.split('@')[0]
              attendees.set(email, name)
            }
          }
        }
      }

      if (attendees.size === 0) {
        setSyncResult('No attendees with email addresses found in recent events.')
        return
      }

      // Send to API for contact creation
      const res = await fetch('/api/account/contacts/sync-from-local-calendar', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          attendees: Array.from(attendees.entries()).map(([email, name]) => ({
            email,
            fullName: name,
          })),
        }),
      })

      if (res.ok) {
        const data = await res.json()
        setSyncResult(`${data.created} new contacts created, ${data.existing} already existed.`)
      } else {
        setSyncResult('Failed to sync contacts. Please try again.')
      }
    } catch {
      setSyncResult('Failed to fetch events or sync contacts.')
    } finally {
      setIsSyncing(false)
    }
  }

  const isConnected = status?.hasAccess && (status?.exchangeCalendars?.length ?? 0) > 0
  const hasAccessNoCalendars = status?.hasAccess && (status?.exchangeCalendars?.length ?? 0) === 0

  return (
    <SettingsPage
      title="Exchange, through your Mac"
      line="Some work accounts don’t let other apps sign in, but do sync to your Mac. This reads those events from the Mac’s Calendar app, so they never leave it."
      mark={
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-white ring-1 ring-inset ring-border/70">
          <Monitor className="h-5 w-5 text-orange-500" />
        </div>
      }
      action={
        isConnected ? (
          <Badge variant="outline" className="h-7 border-green-500/30 bg-green-500/10 text-green-600 dark:text-green-500">
            Connected
          </Badge>
        ) : undefined
      }
    >
      {/* Not on desktop */}
      {!isDesktop && <p className="st-note !mt-0">This integration is only available in the Native Intelligence desktop app.</p>}

      {/* Desktop: Loading */}
      {isDesktop && isLoading && (
        <div className="flex items-center gap-2 px-5 text-muted-foreground">
          <ThinkingOrb state="breathing" size={20} theme="auto" />
          <span className="text-[15px]">Checking calendar access...</span>
        </div>
      )}

      {/* Desktop: Content */}
      {isDesktop && !isLoading && (
        <>
          {/* Exchange Calendars with toggles */}
          <SettingsGroup title={isConnected ? 'Exchange calendars' : 'Connection'}>
            {isConnected && status && status.exchangeCalendars.map((cal) => {
              const isEnabled = !disabledCalendars.has(cal.id)
              return (
                <SettingsRow
                  key={cal.id}
                  icon={
                    <div
                      className="h-3 w-3 shrink-0 rounded-full transition-opacity"
                      style={{
                        backgroundColor: cal.color,
                        opacity: isEnabled ? 1 : 0.3,
                      }}
                    />
                  }
                  label={<span className={!isEnabled ? 'text-muted-foreground' : undefined}>{cal.title}</span>}
                  hint={cal.accountName}
                >
                  <Switch
                    checked={isEnabled}
                    onCheckedChange={() => toggleCalendar(cal.id)}
                    aria-label={`Toggle ${cal.title}`}
                  />
                </SettingsRow>
              )
            })}

            {hasAccessNoCalendars && (
              <SettingsRow
                label="No Exchange accounts found"
                hint={
                  <>
                    Calendar access is granted, but no Exchange accounts were detected in macOS Calendar.
                    Add your Exchange account via <strong>System Settings &gt; Internet Accounts &gt; Exchange</strong>.
                  </>
                }
              />
            )}

            {!status?.hasAccess && (
              <SettingsRow
                label="Calendar access"
                hint="Grant Native Intelligence permission to read your macOS Calendar to get started."
              >
                <Button onClick={handleConnect} disabled={isConnecting}>
                  {isConnecting ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  Grant Calendar Access
                </Button>
              </SettingsRow>
            )}
          </SettingsGroup>
          {isConnected && status && (
            <p className="st-foot">Disabled calendars won&apos;t appear in the calendar view or system tray.</p>
          )}

          {/* Setup Instructions */}
          {!isConnected && (
            <SettingsGroup title="Setup">
              <ol className="list-inside list-decimal space-y-2 py-4 text-[15px] text-muted-foreground">
                <li>Open <strong>System Settings &gt; Internet Accounts</strong> on your Mac</li>
                <li>Click <strong>Add Account &gt; Exchange</strong> and sign in with your work email</li>
                <li>Make sure <strong>Calendars</strong> is enabled for the account</li>
                <li>Come back here and click <strong>Grant Calendar Access</strong></li>
              </ol>
            </SettingsGroup>
          )}

          {/* Workspace Visibility */}
          {isConnected && workspaces.length > 1 && (
            <SettingsGroup title="Workspace visibility" line="Choose which workspaces can see your local Exchange calendar events.">
              <div className="flex flex-wrap items-center gap-2 py-4">
                <span className="shrink-0 text-sm text-muted-foreground">Visible in</span>
                {Array.from(enabledWorkspaceIds).map((wsId) => {
                  const ws = workspaces.find((w) => w.id === wsId)
                  return ws ? (
                    <Badge key={wsId} variant="secondary" className="h-7 gap-1 pl-2.5 pr-1 text-[13px] font-normal">
                      {ws.name}
                      <button
                        onClick={() => handleToggleWorkspace(wsId)}
                        aria-label={`Hide from ${ws.name}`}
                        className="rounded-sm p-0.5 transition-colors hover:bg-muted-foreground/20"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </Badge>
                  ) : null
                })}
                {enabledWorkspaceIds.size === 0 && <span className="text-sm text-muted-foreground">No workspaces</span>}
                <Popover>
                  <PopoverTrigger asChild>
                    <Button variant="secondary" size="sm" className="h-7 rounded-full px-3 text-[13px]">
                      <Plus className="h-3 w-3" />
                      Add
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-56 p-2" align="start">
                    <p className="px-2 pb-1.5 text-xs font-medium text-muted-foreground">
                      Select workspaces
                    </p>
                    <div className="space-y-0.5">
                      {workspaces.map((ws) => {
                        const isEnabled = enabledWorkspaceIds.has(ws.id)
                        return (
                          <label
                            key={ws.id}
                            className="flex items-center gap-2.5 rounded-2xl px-2 py-1.5 text-sm cursor-pointer hover:bg-accent transition-colors"
                          >
                            <Checkbox
                              checked={isEnabled}
                              onCheckedChange={() => handleToggleWorkspace(ws.id)}
                            />
                            <span className="truncate">{ws.name}</span>
                          </label>
                        )
                      })}
                    </div>
                  </PopoverContent>
                </Popover>
              </div>
            </SettingsGroup>
          )}

          {/* CRM Contact Sync */}
          {isConnected && (
            <SettingsGroup title="Contacts">
              <SettingsRow
                label="Create contacts from meeting participants"
                labelFor="sync-contacts"
                hint="Automatically add meeting attendees from your Exchange calendar to your CRM as contacts. Existing contacts (matched by email) won’t be duplicated."
              >
                <Switch id="sync-contacts" checked={syncContacts} onCheckedChange={handleSyncContactsToggle} />
              </SettingsRow>
              {syncContacts && (
                <SettingsRow label="Add them now" hint={syncResult ?? 'From the last 30 days of events.'}>
                  <Button variant="secondary" size="sm" onClick={handleSyncNow} disabled={isSyncing}>
                    {isSyncing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserPlus className="h-3.5 w-3.5" />}
                    Sync contacts now
                  </Button>
                </SettingsRow>
              )}
            </SettingsGroup>
          )}

          {/* Capabilities */}
          <SettingsGroup title="What it can do">
            <SettingsRow label="View Exchange events" />
            <SettingsRow label="Show in calendar &amp; tray" />
            <SettingsRow label="Link to meeting notes" />
            <SettingsRow
              label="Edit &amp; move events (drag/drop)"
              hint="Changes made to Exchange events in Native Intelligence are written back to macOS Calendar, which syncs them to your Exchange server. Your organization’s policies still apply: if the server rejects a change, it may revert."
            />
          </SettingsGroup>

          {/* How It Works */}
          <SettingsGroup title="How it works">
            <div className="space-y-2 py-4 text-[15px] leading-[22px] text-muted-foreground">
              <p>
                Some work accounts don&apos;t allow signing in to third-party apps with your Microsoft/Exchange
                credentials, but they <em>do</em> allow syncing to macOS via <strong>System Settings &gt; Internet Accounts</strong>.
              </p>
              <p>
                This integration reads your Exchange calendar events directly from the macOS Calendar app
                using Apple&apos;s EventKit framework. Your events never leave your device; they&apos;re
                merged locally with your other calendar accounts.
              </p>
            </div>
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  )
}
