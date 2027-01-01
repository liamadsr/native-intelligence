'use client'

/**
 * Devices settings — manage long-lived API tokens for hardware devices
 * (the XIAO ESP32S3 capture device) and other headless clients.
 *
 * A device token is minted here, shown ONCE, and pasted into the device's
 * config. The plaintext is never recoverable afterward — only revoke + remint.
 * Modeled on the inbound-MCP "connected clients" section.
 */

import { useCallback, useEffect, useState } from 'react'
import { copyTextToClipboard } from '@/lib/clipboard'
import { Check, Copy } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

interface DeviceToken {
  id: string
  name: string
  token_prefix: string
  created_at: string
  last_used_at: string | null
  expires_at: string | null
  is_expired: boolean
}

export function DevicesSettingsView() {
  const [tokens, setTokens] = useState<DeviceToken[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // The freshly-minted plaintext token, shown once until dismissed.
  const [newToken, setNewToken] = useState<{ name: string; token: string } | null>(null)
  const [copied, setCopied] = useState(false)

  const fetchTokens = useCallback(() => {
    setLoading(true)
    fetch('/api/account/device-tokens')
      .then((r) => r.json())
      .then((d) => setTokens(d.tokens || []))
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    fetchTokens()
  }, [fetchTokens])

  async function handleCreate() {
    const trimmed = name.trim()
    if (!trimmed) return
    setCreating(true)
    setError(null)
    try {
      const res = await fetch('/api/account/device-tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: trimmed }),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error || 'Failed to create token')
        return
      }
      setNewToken({ name: data.name, token: data.token })
      setName('')
      fetchTokens()
    } catch {
      setError('Failed to create token')
    } finally {
      setCreating(false)
    }
  }

  async function handleRevoke(id: string) {
    setRevoking(id)
    const res = await fetch(`/api/account/device-tokens/${id}`, { method: 'DELETE' })
    if (res.ok) {
      setTokens((prev) => prev.filter((t) => t.id !== id))
    }
    setRevoking(null)
  }

  async function copyToken() {
    if (!newToken) return
    await copyTextToClipboard(newToken.token)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  return (
    <SettingsPage
      title="Devices"
      line="Buttons, displays and other hardware that connect to this workspace with their own token."
    >
      <SettingsGroup
        title="Add a device"
        line="Name it, then paste the token into its configuration. The token can do everything you can in this workspace, so treat it like a password."
      >
        <div className="flex items-center gap-2.5 py-4">
          <Input
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreate()
            }}
            aria-label="Device name"
            placeholder="e.g. XIAO on my desk"
            maxLength={100}
            disabled={creating}
          />
          <Button className="rounded-full" onClick={handleCreate} disabled={creating || !name.trim()}>
            {creating ? 'Making…' : 'Make a token'}
          </Button>
        </div>
      </SettingsGroup>
      {error && <p role="alert" className="st-foot !text-destructive">{error}</p>}

      {/* One-time reveal of the freshly-minted token */}
      {newToken && (
        <div className="st-note is-warn !mt-5">
          <p className="font-medium">Copy the token for “{newToken.name}” now</p>
          <p className="text-[14px] leading-5">
            It won’t be shown again. If you lose it, turn the device off and make a new one.
          </p>
          <div className="mt-3 flex items-center gap-2">
            <pre className="min-w-0 flex-1 overflow-x-auto rounded-xl bg-background px-3 py-2 font-mono text-[13px]">
              {newToken.token}
            </pre>
            <Button variant="secondary" size="sm" className="rounded-full" onClick={copyToken}>
              {copied ? (
                <>
                  <Check className="mr-1 h-3.5 w-3.5" /> Copied
                </>
              ) : (
                <>
                  <Copy className="mr-1 h-3.5 w-3.5" /> Copy
                </>
              )}
            </Button>
          </div>
          <Button variant="ghost" size="sm" className="-ml-3 mt-2 rounded-full" onClick={() => setNewToken(null)}>
            I’ve saved it
          </Button>
        </div>
      )}

      <SettingsGroup title="Your devices">
        {loading ? (
          <SettingsRow label={<span className="font-normal">Loading…</span>} />
        ) : tokens.length === 0 ? (
          <SettingsRow label={<span className="font-normal">No devices yet.</span>} hint="Make a token above to connect one." />
        ) : (
          tokens.map((t) => (
            <SettingsRow
              key={t.id}
              icon={
                <span
                  aria-hidden
                  className={`inline-block h-2 w-2 shrink-0 rounded-full ${t.is_expired ? 'bg-red-400' : 'bg-emerald-400'}`}
                />
              }
              label={t.name}
              hint={
                <>
                  <span className="font-mono text-[13px]">{t.token_prefix}…</span>,{' '}
                  {t.last_used_at ? `used ${formatRelative(t.last_used_at)}` : 'never used'}
                  {t.is_expired && '. Expired.'}
                </>
              }
            >
              <Button
                variant="secondary"
                size="sm"
                onClick={() => handleRevoke(t.id)}
                disabled={revoking === t.id}
                title="Turn off this device"
                aria-label={`Turn off ${t.name}`}
              >
                Turn off
              </Button>
            </SettingsRow>
          ))
        )}
      </SettingsGroup>
    </SettingsPage>
  )
}

function formatRelative(dateStr: string): string {
  const date = new Date(dateStr)
  const now = new Date()
  const diffMs = now.getTime() - date.getTime()
  const diffMins = Math.floor(diffMs / 60000)
  const diffHours = Math.floor(diffMs / 3600000)
  const diffDays = Math.floor(diffMs / 86400000)
  if (diffMins < 1) return 'just now'
  if (diffMins < 60) return `${diffMins}m ago`
  if (diffHours < 24) return `${diffHours}h ago`
  if (diffDays < 7) return `${diffDays}d ago`
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })
}
