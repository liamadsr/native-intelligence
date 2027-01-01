'use client'

/**
 * One connected MCP server's page under Settings › Connectors
 * (`connectors/mcp/{id}`), laid out like Claude's per-connector page:
 *
 *   ‹ Connectors
 *   [icon] Name  label                       Disconnect  ⋯ (Refresh tools, Turn off/on)
 *   what it is, where it lives
 *   Tool permissions   Read-only / Write & delete groups, each collapsible,
 *                      with a menu that sets the whole group; every tool row
 *                      has a one-click ✓ Always allow / ✋ Needs approval /
 *                      ⊘ Blocked switch (lib/mcp-client/tool-permissions.ts).
 *                      A tool the server added since is New (and Blocked)
 *                      until the person picks a permission.
 *
 * Reads `GET /api/account/mcp-servers` (the row is in the list; again on
 * window focus, so a change made elsewhere shows), writes `PATCH
 * /api/account/mcp-servers/{id}`. A permission change is sent as the change
 * itself (`tool_permission`), which the route applies to the row as it is
 * then, never as lists computed from this page's copy. Writes are shown at
 * once, sent one after another, and only the last one's answer is kept; a
 * failed write re-reads. Refresh is `POST …/refresh-tools`, Disconnect is `DELETE`.
 * An OAuth server whose sign-in expired (GEN-1171) says so in an amber box
 * with Reconnect: the MCP OAuth flow again, which renews this row in place
 * (its tool permissions kept).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Ellipsis, Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { mcpCause } from '@/lib/integrations/connections'
import { useConnectProvider } from '@/lib/integrations/use-connect-provider'
import { startMcpOAuth } from '@/lib/integrations/start-mcp-oauth'
import { suggestedMcpServerFor } from '@/lib/mcp-client/suggested'
import type { McpToolAnnotations } from '@/lib/mcp-client/approval-policy'
import { isNewMcpTool } from '@/lib/mcp-client/tool-access'
import {
  canAlwaysAllow,
  groupPermission,
  groupToolsByType,
  toolDisplayName,
  toolPermission,
  withToolPermission,
  type ToolPermission,
} from '@/lib/mcp-client/tool-permissions'
import { ToolPermissionGroup, type ToolPermissionRow } from '@/components/tool-permissions/tool-permission-controls'
import { RowIcon } from '../../(dashboard)/side-panels/connections-section'
import { useSettingsNavigate } from '../settings-shell'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

interface McpTool {
  name: string
  description?: string
  annotations?: McpToolAnnotations
}

interface McpServer {
  id: string
  display_name: string
  server_url: string
  transport: 'streamable_http' | 'sse'
  auth_type: 'none' | 'bearer' | 'oauth2'
  is_enabled: boolean
  disabled_tools: string[]
  require_approval_tools: string[]
  approval_free_tools?: string[]
  allowed_tools?: string[] | null
  tools_cache: McpTool[] | null
  last_error: string | null
  token_expires_at: string | null
  /** Its sign-in expired for good (migration 451; absent before it). */
  reauth_required_at?: string | null
  created_at: string
}

/** What the page writes: the on/off switch, or one permission change. */
type ServerWrite = { is_enabled: boolean } | { tool_permission: { tools: string[]; permission: ToolPermission } }

const AUTH_LABEL: Record<McpServer['auth_type'], string> = { none: 'No sign-in', bearer: 'Bearer token', oauth2: 'OAuth' }

const ALWAYS_ASKS = 'It can publish, schedule or delete for you, so it always asks.'

export function McpConnectorView({ id }: { id: string }) {
  const settingsNavigate = useSettingsNavigate()
  const [server, setServer] = useState<McpServer | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [disconnecting, setDisconnecting] = useState(false)

  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])
  /** The write queue's tail, the newest write's number, and how many are still out. */
  const queueRef = useRef<Promise<void>>(Promise.resolve())
  const writeSeqRef = useRef(0)
  const inFlightRef = useRef(0)

  const backToConnectors = useCallback(() => settingsNavigate('/account/settings/connectors'), [settingsNavigate])
  const [reconnectError, setReconnectError] = useState<string | null>(null)

  const fetchServer = useCallback(async () => {
    try {
      const res = await fetch('/api/account/mcp-servers')
      if (!res.ok || !mountedRef.current) return
      const json = (await res.json()) as { servers?: McpServer[] }
      if (mountedRef.current) setServer(json.servers?.find((s) => s.id === id) ?? null)
    } finally {
      if (mountedRef.current) setLoading(false)
    }
  }, [id])

  useEffect(() => {
    setLoading(true)
    void fetchServer()
  }, [fetchServer])

  // Back from another window or tab: show what changed there (not mid-write, whose answer is on its way).
  useEffect(() => {
    const onFocus = () => {
      if (inFlightRef.current === 0) void fetchServer()
    }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [fetchServer])

  /** Send one write after the ones before it; keep only the newest answer; re-read when one fails. */
  const write = useCallback(
    (body: ServerWrite) => {
      const seq = ++writeSeqRef.current
      inFlightRef.current++
      const send = async () => {
        let ok = false
        try {
          const res = await fetch(`/api/account/mcp-servers/${id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (res.ok) {
            const json = (await res.json()) as { server?: McpServer }
            ok = true
            if (json.server && mountedRef.current && seq === writeSeqRef.current) setServer(json.server)
          }
        } catch {
          // Offline, or the app slept mid-write: the re-read below shows what was saved.
        } finally {
          inFlightRef.current--
        }
        if (!ok && mountedRef.current) await fetchServer()
      }
      queueRef.current = queueRef.current.then(send)
    },
    [id, fetchServer],
  )

  const setPermission = useCallback(
    (tools: McpTool[], permission: ToolPermission) => {
      // Shown at once from this page's copy; the route applies the same change to the row as it is.
      setServer((prev) => {
        if (!prev) return prev
        const { allowed_tools, ...lists } = withToolPermission(prev, tools, permission)
        return { ...prev, ...lists, allowed_tools: allowed_tools ?? prev.allowed_tools }
      })
      write({ tool_permission: { tools: tools.map((t) => t.name), permission } })
    },
    [write],
  )

  const setEnabled = useCallback(
    (enabled: boolean) => {
      setServer((prev) => (prev ? { ...prev, is_enabled: enabled } : prev))
      write({ is_enabled: enabled })
    },
    [write],
  )

  async function refreshTools() {
    setRefreshing(true)
    try {
      const res = await fetch(`/api/account/mcp-servers/${id}/refresh-tools`, { method: 'POST' })
      // A non-JSON body (a proxy's 502 page) still surfaces as an error on the page.
      let json: { server?: McpServer; error?: string } = {}
      try {
        json = await res.json()
      } catch {
        json = { error: `Refresh failed (HTTP ${res.status})` }
      }
      if (!mountedRef.current) return
      if (json.server) setServer(json.server)
      else if (json.error) {
        const message = json.error
        setServer((prev) => (prev ? { ...prev, last_error: message } : prev))
      } else await fetchServer()
    } finally {
      if (mountedRef.current) setRefreshing(false)
    }
  }

  async function disconnect() {
    setDisconnecting(true)
    try {
      const res = await fetch(`/api/account/mcp-servers/${id}`, { method: 'DELETE' })
      if (res.ok) {
        setConfirmOpen(false)
        backToConnectors()
      }
    } finally {
      if (mountedRef.current) setDisconnecting(false)
    }
  }

  const { connectWithUrl, connectingId } = useConnectProvider({
    origin: 'settings',
    onReturn: (result) => {
      setReconnectError(result.success ? null : (result.error ?? "Didn't reconnect. Try again when you're ready."))
      void fetchServer()
    },
  })

  const suggested = server ? (suggestedMcpServerFor(server.server_url) ?? null) : null
  const tools = useMemo(() => server?.tools_cache ?? [], [server])
  const groups = useMemo(() => (server ? groupToolsByType(tools, server) : { readOnly: [], write: [] }), [server, tools])
  const cause = server ? mcpCause(server) : null
  const reconnectKey = `mcp:${id}`
  const reconnecting = connectingId === reconnectKey
  // Its own name and URL, so the OAuth callback renews this very row (a path or query the person set stays).
  const reconnect = () => {
    if (!server) return
    setReconnectError(null)
    void connectWithUrl(reconnectKey, () => startMcpOAuth({ display_name: server.display_name, server_url: server.server_url, transport: server.transport }))
  }
  let host = ''
  try {
    host = server ? new URL(server.server_url).host : ''
  } catch {
    host = server?.server_url ?? ''
  }

  if (loading) {
    return (
      <SettingsPage
        title={
          <>
            <span className="sr-only">Connector</span>
            <Skeleton className="h-8 w-40" />
          </>
        }
        mark={<Skeleton className="size-9 rounded-lg" />}
      >
        <div aria-hidden>
          <Skeleton className="h-40 w-full rounded-3xl" />
        </div>
      </SettingsPage>
    )
  }

  if (!server) {
    return (
      <SettingsPage title="Connector">
        <p className="st-note !mt-0">This connector isn&apos;t connected anymore.</p>
      </SettingsPage>
    )
  }

  return (
    <>
      <SettingsPage
        mark={
          <RowIcon
            size="md"
            row={{
              kind: 'mcp',
              provider: suggested?.id ?? 'mcp',
              capability: 'mcp',
              mcp: { serverId: server.id, serverUrl: server.server_url, suggested },
            }}
          />
        }
        title={
          <>
            {server.display_name}{' '}
            <span className="text-[15px] font-normal tracking-normal text-muted-foreground">{suggested ? 'MCP' : 'Custom MCP'}</span>
          </>
        }
        line={
          <>
            {suggested?.description && <span className="block">{suggested.description}.</span>}
            <span className="select-text">{host}</span> · {AUTH_LABEL[server.auth_type]}
          </>
        }
        action={
          <>
            <Button variant="secondary" onClick={() => setConfirmOpen(true)}>
              Disconnect
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  aria-label={`More for ${server.display_name}`}
                  className="flex w-[38px] shrink-0 items-center justify-center !px-0 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
                >
                  {refreshing ? <Loader2 aria-hidden className="h-4 w-4 animate-spin" /> : <Ellipsis aria-hidden className="h-4 w-4" />}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem disabled={refreshing} onSelect={() => void refreshTools()}>
                  Refresh tools
                </DropdownMenuItem>
                <DropdownMenuItem onSelect={() => setEnabled(!server.is_enabled)}>
                  {server.is_enabled ? 'Turn off' : 'Turn on'}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          </>
        }
      >
        {!server.is_enabled && (
          <SettingsGroup>
            <SettingsRow label="Off" hint={<>The agent sees none of {server.display_name}&apos;s tools.</>}>
              <Button variant="secondary" size="sm" onClick={() => setEnabled(true)}>
                Turn on
              </Button>
            </SettingsRow>
          </SettingsGroup>
        )}

        {cause === 'mcp_expired' && server.auth_type === 'oauth2' ? (
          <div data-mcp-reconnect="" className="st-note is-warn flex items-center gap-4 first:!mt-0">
            <div className="min-w-0 flex-1">
              <p className="font-medium">Sign-in expired</p>
              <p className="mt-0.5 text-sm text-muted-foreground">
                {server.display_name} couldn&apos;t renew its sign-in, so the agent can&apos;t use its tools. Reconnect to sign in again; your tool permissions stay as they are.
              </p>
              {reconnectError && <p className="mt-1 select-text text-sm text-[var(--st-warn)]">{reconnectError}</p>}
            </div>
            <Button size="sm" className="shrink-0 rounded-full" onClick={reconnect} disabled={reconnecting} aria-busy={reconnecting || undefined}>
              {reconnecting && <Loader2 aria-hidden className="mr-1 size-3 animate-spin motion-reduce:animate-none" />}
              Reconnect
            </Button>
          </div>
        ) : (
          server.last_error && <p className="st-note is-warn select-text first:!mt-0">{server.last_error}</p>
        )}

        <SettingsGroup
          id="tool-permissions"
          title="Tool permissions"
          line="Choose when the agent is allowed to use these tools."
          bare
        >
          {/* The shared groups draw a line under their lists: the card's edge is that here. */}
          <div className="st-rows divide-y divide-[var(--st-line)] !py-1.5 [&_ul]:border-b-0">
            {tools.length === 0 ? (
              <p className="py-4 text-[15px] text-muted-foreground">
                No tools found yet.{' '}
                <button
                  type="button"
                  onClick={() => void refreshTools()}
                  disabled={refreshing}
                  className="text-foreground underline underline-offset-2 disabled:opacity-60"
                >
                  Refresh tools
                </button>
              </p>
            ) : (
              <>
                <ToolGroup title="Read-only tools" tools={groups.readOnly} server={server} onSet={setPermission} />
                <ToolGroup title="Write & delete tools" tools={groups.write} server={server} onSet={setPermission} />
              </>
            )}
          </div>
        </SettingsGroup>
      </SettingsPage>

      <ConfirmDialog
        open={confirmOpen}
        onOpenChange={setConfirmOpen}
        title={`Disconnect ${server.display_name}?`}
        description="The agent loses its tools and your permission choices are forgotten. You can connect it again from Add more."
        confirmLabel="Disconnect"
        busy={disconnecting}
        onConfirm={() => void disconnect()}
      />
    </>
  )
}

/** One group (Read-only, Write & delete): the shared Tool permissions group, read from this server's lists. */
function ToolGroup({
  title,
  tools,
  server,
  onSet,
}: {
  title: string
  tools: McpTool[]
  server: McpServer
  onSet: (tools: McpTool[], permission: ToolPermission) => void
}) {
  const value = groupPermission(tools, server)
  if (value === null) return null
  const rows: ToolPermissionRow[] = tools.map((tool) => ({
    name: tool.name,
    label: toolDisplayName(tool),
    title: tool.description ? `${tool.name}: ${tool.description}` : tool.name,
    value: toolPermission(tool, server),
    allowDisabled: !canAlwaysAllow(tool, server),
    allowDisabledReason: ALWAYS_ASKS,
    badge: isNewMcpTool(server, tool.name) ? (
      <span
        className="shrink-0 rounded border px-1 text-[10px] text-muted-foreground"
        title="The server added this tool after you connected it. The agent can't see it until you pick a permission."
      >
        New
      </span>
    ) : undefined,
  }))
  return (
    <ToolPermissionGroup
      title={title}
      rows={rows}
      value={value}
      onSetGroup={(p) => onSet(tools, p)}
      onSetTool={(name, p) => {
        const tool = tools.find((t) => t.name === name)
        if (tool) onSet([tool], p)
      }}
    />
  )
}
