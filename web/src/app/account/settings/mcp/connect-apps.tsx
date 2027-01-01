'use client'

/**
 * Settings › Other AI apps' "Add an app": the server URL to copy, a tile per
 * AI app, and the picked app's own way in: its one-click install link, the
 * command to paste, or the steps in its settings. What each app takes lives
 * in lib/mcp/connect-clients.ts; this only draws it.
 */

import { useMemo, useRef, useState, useSyncExternalStore, type KeyboardEvent } from 'react'
import { ArrowUpRight, Check, Copy, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { copyTextToClipboard } from '@/lib/clipboard'
import { SYSTEM_BROWSER_PROPS } from '@/lib/open-external'
import {
  CONNECT_CLIENTS,
  OTHER_APP_HINT,
  connectClient,
  connectServer,
  unreachableFrom,
  type ConnectClient,
  type ConnectClientId,
  type ConnectServer,
} from '@/lib/mcp/connect-clients'
import { cn } from '@/lib/utils'
import { SettingsRow } from '../settings-parts'
import { ConnectAppIcon } from './connect-app-icon'
import { APP_PAGE_ORIGINS, appUrl, isAppPageHost } from '@/lib/app-url'

// The origin the apps add. SSR and the first client render both use the app's
// address (no hydration mismatch); on a local dev server, or on the hosted
// app's other domain, a later commit swaps in the page's own origin. Nothing
// changes the hostname mid-session, so subscribe is a no-op.
const PROD_ORIGIN = appUrl()
/** The hosted app itself: anything else (a local dev server, a deploy whose address is its own) is added under the dev name, so it never replaces the hosted entry in an app's config. */
const isHosted = (origin: string) => APP_PAGE_ORIGINS.includes(origin)
function subscribeToHostname() {
  return () => {}
}
function getServerOrigin() {
  return PROD_ORIGIN
}
function getClientOrigin() {
  if (typeof window === 'undefined') return PROD_ORIGIN
  const host = window.location.hostname
  return host === 'localhost' || host === '127.0.0.1' || isAppPageHost(host) ? window.location.origin : PROD_ORIGIN
}

const PANEL_ID = 'ni-mcp-app-panel'
const tabId = (id: ConnectClientId) => `ni-mcp-app-${id}`

export function ConnectApps() {
  const origin = useSyncExternalStore(subscribeToHostname, getClientOrigin, getServerOrigin)
  const server = useMemo(() => connectServer(origin, !isHosted(origin)), [origin])
  const [picked, setPicked] = useState<ConnectClientId>(CONNECT_CLIENTS[0].id)
  const client = connectClient(picked)
  const tabs = useRef<Partial<Record<ConnectClientId, HTMLButtonElement | null>>>({})

  // The tiles are tabs: arrows, Home and End move between apps (and pick one).
  function onTabKey(e: KeyboardEvent) {
    const at = CONNECT_CLIENTS.findIndex((c) => c.id === picked)
    const last = CONNECT_CLIENTS.length - 1
    const next =
      e.key === 'ArrowRight' || e.key === 'ArrowDown' ? (at === last ? 0 : at + 1)
      : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? (at === 0 ? last : at - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? last
      : null
    if (next === null) return
    e.preventDefault()
    const id = CONNECT_CLIENTS[next].id
    setPicked(id)
    tabs.current[id]?.focus()
  }

  return (
    <>
      <section aria-labelledby="ni-mcp-url" className="st-sec">
        <div className="st-sh">
          <h2 id="ni-mcp-url">The address to give them</h2>
        </div>
        <div className="st-rows">
          <SettingsRow label="Server URL" hint={<code className="break-all font-mono">{server.url}</code>}>
            <CopyButton text={server.url} label="Copy URL" what="the server URL" />
          </SettingsRow>
        </div>
        <p className="st-foot">Every app signs in with your Native Intelligence account. No API key to make or paste.</p>
      </section>

      <section aria-labelledby="ni-mcp-apps" className="st-sec">
        <div className="st-sh">
          <h2 id="ni-mcp-apps">Add an app</h2>
        </div>
        <div className="st-rows">
          {/* One row at the page's full width, wrapping in a narrow pane. */}
          <div
            role="tablist"
            aria-labelledby="ni-mcp-apps"
            onKeyDown={onTabKey}
            className="grid grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-1 py-4"
          >
            {CONNECT_CLIENTS.map((c) => (
              <AppTile
                key={c.id}
                ref={(el) => {
                  tabs.current[c.id] = el
                }}
                client={c}
                picked={c.id === picked}
                onPick={() => setPicked(c.id)}
              />
            ))}
          </div>
          {/* Keyed: a new app starts with fresh Copy buttons. */}
          <AppPanel key={client.id} client={client} server={server} />
        </div>
        <p className="st-foot">{OTHER_APP_HINT}</p>
      </section>
    </>
  )
}

function AppTile({
  ref,
  client,
  picked,
  onPick,
}: {
  ref: (el: HTMLButtonElement | null) => void
  client: ConnectClient
  picked: boolean
  onPick: () => void
}) {
  return (
    <button
      ref={ref}
      type="button"
      role="tab"
      id={tabId(client.id)}
      aria-selected={picked}
      aria-controls={PANEL_ID}
      tabIndex={picked ? 0 : -1}
      data-connect-tile={client.id}
      onClick={onPick}
      className={cn(
        'flex flex-col items-center gap-2 rounded-2xl px-1 pb-2.5 pt-3 text-center transition-colors',
        'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
        picked ? 'bg-[var(--st-fill2)]' : 'hover:bg-[var(--st-fill)]',
      )}
    >
      <ConnectAppIcon id={client.id} />
      <span className="min-w-0">
        <span className="block truncate text-[13px] font-medium">{client.name}</span>
        <span className="block text-xs text-muted-foreground">{client.how}</span>
      </span>
    </button>
  )
}

/** The picked app's way in: install link, steps, what to paste, and a note. */
function AppPanel({ client, server }: { client: ConnectClient; server: ConnectServer }) {
  const snippets = client.snippets?.(server) ?? []
  const local = unreachableFrom(client, server)
  return (
    <div
      role="tabpanel"
      id={PANEL_ID}
      aria-labelledby={tabId(client.id)}
      data-connect-app={client.id}
      className="st-line space-y-4 py-5"
    >
      <div className="flex items-center gap-3">
        <ConnectAppIcon id={client.id} />
        <h3 className="text-base font-medium">Add Native Intelligence to {client.name}</h3>
      </div>

      {local && (
        <p className="flex gap-2 rounded-2xl bg-[var(--st-warnbg)] px-4 py-3 text-sm">
          <TriangleAlert aria-hidden className="mt-px h-3.5 w-3.5 shrink-0" />
          {client.name} connects from its own servers, so it can&apos;t reach this local dev server. Use the hosted app, or a
          public tunnel to this machine.
        </p>
      )}

      {client.install && (
        <div>
          <Button asChild size="sm" className="rounded-full">
            <a href={client.install.href(server)} target="_blank" rel="noopener noreferrer" {...SYSTEM_BROWSER_PROPS}>
              {client.install.label}
              <ArrowUpRight aria-hidden className="ml-1 h-3.5 w-3.5" />
            </a>
          </Button>
          <p className="mt-2 text-sm text-muted-foreground">
            Opens {client.name}, which asks you to confirm. Then sign in with your Native Intelligence account when it asks.
          </p>
        </div>
      )}

      {client.steps && (
        <ol className="list-decimal space-y-1.5 pl-5 text-[15px] leading-[22px] marker:text-muted-foreground">
          {client.steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
      )}

      {client.open && (
        <Button asChild variant="secondary" size="sm" className="rounded-full">
          <a href={client.open.href} target="_blank" rel="noopener noreferrer" {...SYSTEM_BROWSER_PROPS}>
            {client.open.label}
            <ArrowUpRight aria-hidden className="ml-1 h-3.5 w-3.5" />
          </a>
        </Button>
      )}

      {snippets.map((snippet) => (
        <div key={snippet.label}>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm text-muted-foreground">{snippet.label}</span>
            <CopyButton text={snippet.text} label="Copy" what={snippet.label} />
          </div>
          <pre className="mt-1.5 overflow-x-auto whitespace-pre-wrap break-all rounded-2xl bg-[var(--st-fill)] p-4 font-mono text-[13px]">
            {snippet.text}
          </pre>
        </div>
      ))}

      {client.note && <p className="text-sm text-muted-foreground">{client.note}</p>}
    </div>
  )
}

/** Copy, with what it copies in its name: a panel can hold two. */
function CopyButton({ text, label, what }: { text: string; label: string; what: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <Button
      variant="ghost"
      size="sm"
      className="shrink-0 rounded-full"
      aria-label={copied ? 'Copied' : `Copy ${what}`}
      onClick={async () => {
        if (!(await copyTextToClipboard(text))) return
        setCopied(true)
        setTimeout(() => setCopied(false), 2000)
      }}
    >
      {copied ? <Check aria-hidden className="mr-1 h-3 w-3" /> : <Copy aria-hidden className="mr-1 h-3 w-3" />}
      {copied ? 'Copied' : label}
    </Button>
  )
}
