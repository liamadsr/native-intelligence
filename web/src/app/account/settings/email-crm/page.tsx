'use client'

import { useEffect, useState } from 'react'
import { ThinkingOrb } from 'thinking-orbs'
import { Button } from '@/components/ui/button'
import { RefreshCw } from 'lucide-react'
import { toast } from '@/lib/toast'
import { MailSettings } from '@/components/email/lanes/mail-settings'
import { mailLanesOn } from '@/lib/email/mail-lanes-flag'
import { CompanyStagesSettings } from '@/components/crm/company-stages-settings'
import { cn } from '@/lib/utils'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { SettingsAnchor, SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

/**
 * Settings → Email and CRM: sync your mail threads and contacts, and see the
 * counts.
 *
 * There are no draft settings (Liam, 2026-10-17). "Auto-generate drafts",
 * "Default tone" and "Auto-sync contacts from email" were never saved or read
 * by anything, so they are gone: drafts are always on, and write the way you
 * do, from what Native Intelligence learns of how you write (Settings → Memory shows it).
 */
/** Companies page size: the companies route caps `limit` at 200. */
const COMPANY_PAGE = 200

/**
 * Contact and company counts. Contacts come back with a `total`; companies do
 * not (and `limit=0` returns no rows), so they are counted page by page.
 */
async function fetchCounts(): Promise<{ contacts: number; companies: number }> {
  const contactsRes = await fetch('/api/account/contacts?limit=0')
  if (!contactsRes.ok) throw new Error('contacts count failed')
  const contactsData = await contactsRes.json()
  let companies = 0
  for (let offset = 0; ; offset += COMPANY_PAGE) {
    const res = await fetch(`/api/account/companies?limit=${COMPANY_PAGE}&offset=${offset}`)
    if (!res.ok) throw new Error('companies count failed')
    const page = ((await res.json()).companies ?? []) as unknown[]
    companies += page.length
    if (page.length < COMPANY_PAGE) break
  }
  return { contacts: contactsData.total || 0, companies }
}

export default function EmailCrmSettingsPage() {
  const { name } = useAssistantName()
  const [loading, setLoading] = useState(true)
  const [syncing, setSyncing] = useState(false)

  const [contactCount, setContactCount] = useState(0)
  const [companyCount, setCompanyCount] = useState(0)
  const [lastSynced, setLastSynced] = useState<string | null>(null)

  useEffect(() => {
    fetchCounts().then(({ contacts, companies }) => {
      setContactCount(contacts)
      setCompanyCount(companies)
    }).catch(() => {}).finally(() => setLoading(false))
  }, [])

  const handleSync = async () => {
    setSyncing(true)
    try {
      const syncRes = await fetch('/api/account/contacts/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_sync: true }),
      })
      const participantsRes = await fetch('/api/account/contacts/sync-from-participants', { method: 'POST' })
      if (!syncRes.ok || !participantsRes.ok) throw new Error('sync failed')

      // Refresh stats
      const { contacts, companies } = await fetchCounts()
      setContactCount(contacts)
      setCompanyCount(companies)
      setLastSynced(new Date().toLocaleTimeString())
    } catch {
      toast.error("Couldn't sync contacts")
    } finally {
      setSyncing(false)
    }
  }

  const handleSyncEmail = async () => {
    setSyncing(true)
    try {
      const res = await fetch('/api/account/email/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ full_sync: true }),
      })
      if (!res.ok) throw new Error('sync failed')
    } catch {
      toast.error("Couldn't sync email")
    } finally {
      setSyncing(false)
    }
  }

  return (
    <SettingsPage title="Email and CRM" line="Your inbox, and the people and companies that come from it.">
      {mailLanesOn() && <MailSettings />}

      <SettingsGroup title="Bring in what you have">
        <SettingsRow
          label="Bring in your email threads"
          hint={
            <>
              So {name} writes replies the way you do. See what it has learned in{' '}
              <SettingsAnchor className="underline underline-offset-2 hover:text-foreground" href="/account/settings/memory">
                Memory
              </SettingsAnchor>
              .
            </>
          }
        >
          <Button variant="secondary" size="sm" aria-label="Sync now: email threads" onClick={handleSyncEmail} disabled={syncing}>
            <RefreshCw aria-hidden className={cn('mr-2 h-3.5 w-3.5', syncing && 'animate-spin')} />
            Sync now
          </Button>
        </SettingsRow>
        <SettingsRow
          label="Bring in your contacts"
          hint={
            loading ? (
              <ThinkingOrb state="working" size={20} theme="auto" />
            ) : (
              <>
                Contacts imported: {contactCount}. Companies created: {companyCount}.
                {lastSynced && ` Last synced: ${lastSynced}.`}
              </>
            )
          }
        >
          <Button variant="secondary" size="sm" aria-label="Sync now: contacts" onClick={handleSync} disabled={syncing}>
            <RefreshCw aria-hidden className={cn('mr-2 h-3.5 w-3.5', syncing && 'animate-spin')} />
            {syncing ? 'Syncing...' : 'Sync now'}
          </Button>
        </SettingsRow>
      </SettingsGroup>

      {/* Its own card (components/crm), at this page's shape. */}
      <div className="mt-10 [&>div]:rounded-3xl [&>div]:border-0 [&>div]:bg-[color:var(--st-card)] [&>div]:shadow-[var(--st-lift)]">
        <CompanyStagesSettings />
      </div>
    </SettingsPage>
  )
}
