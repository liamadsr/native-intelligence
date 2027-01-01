'use client'

/**
 * Settings › Other AI apps' body: Native Intelligence as an MCP server.
 *
 * This is the inbound direction — AI apps (Claude, ChatGPT, Cursor, Claude
 * Code, …) connect to Native Intelligence and get our workspace tools. The user picks
 * their app and gets its quickest way in (connect-apps.tsx), and sees the
 * apps currently holding tokens. The page (mcp-settings-view.tsx) carries
 * the heading.
 *
 * The outbound direction (MCP servers the agent connects to) is Settings ›
 * Connectors (connectors/connectors-view.tsx).
 */

import { useCallback, useEffect, useState } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { SettingsRow } from '../settings-parts'
import { ConnectApps } from './connect-apps'

interface ConnectedClient {
  token_id: string
  client_id: string
  client_name: string
  client_host: string | null
  created_at: string
  last_used_at: string | null
  is_expired: boolean
}

export function InboundMcpSection() {
  const [clients, setClients] = useState<ConnectedClient[]>([])
  const [revoking, setRevoking] = useState<string | null>(null)

  const fetchClients = useCallback(() => {
    fetch('/api/mcp/oauth/clients')
      .then((r) => r.json())
      .then((d) => setClients(d.clients || []))
      .catch(() => {})
  }, [])

  useEffect(() => {
    fetchClients()
  }, [fetchClients])

  async function handleRevoke(tokenId: string) {
    setRevoking(tokenId)
    const res = await fetch('/api/mcp/oauth/revoke', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ token_id: tokenId }),
    })
    if (res.ok) {
      setClients((prev) => prev.filter((c) => c.token_id !== tokenId))
    }
    setRevoking(null)
  }

  return (
    <>
      {/* Nothing connected yet: no empty list, the picker is the page. */}
      {clients.length > 0 && (
        <section aria-labelledby="ni-mcp-connected" className="st-sec">
          <div className="st-sh">
            <h2 id="ni-mcp-connected">Signed in</h2>
          </div>
          <div className="st-rows">
            {clients.map((client) => (
              <SettingsRow
                key={client.token_id}
                label={client.client_name}
                hint={
                  [client.client_host, client.last_used_at && `Last used ${formatRelative(client.last_used_at)}`].filter(Boolean).join(', ') ||
                  undefined
                }
              >
                {client.is_expired && (
                  <Badge variant="outline" className="border-red-500/30 text-red-500">
                    Expired
                  </Badge>
                )}
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => handleRevoke(client.token_id)}
                  disabled={revoking === client.token_id}
                  title="Revoke access"
                  aria-label={`Revoke access for ${client.client_name}`}
                >
                  Revoke
                </Button>
              </SettingsRow>
            ))}
          </div>
        </section>
      )}

      <ConnectApps />
    </>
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
