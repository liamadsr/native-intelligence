/**
 * "Update access" from outside Settings: opens Settings › Connectors with the
 * connector that was refused first and lit, and its button asking for the very
 * account that was refused (the row alone would renew the first account that
 * needs it). Kept in memory only, and forgotten once access is updated or the
 * page is left.
 */
import { useEffect, useSyncExternalStore } from 'react'
import { emitSoftNavigate } from '@/lib/navigation-events'
import type { ConnectionRow } from './connections'

export interface ConnectorFix {
  /** The ConnectionRow's key, such as 'google:email'. */
  key: string
  /** The account that was refused; null when it isn't known. */
  account: string | null
}

let current: ConnectorFix | null = null
let viewers = 0
const listeners = new Set<() => void>()

function set(fix: ConnectorFix | null) {
  if (current === fix) return
  current = fix
  listeners.forEach((l) => l())
}

export function openConnectorFix(fix: ConnectorFix) {
  set(fix)
  // The settings overlay listens (settings-overlay.tsx): callable from outside React.
  emitSoftNavigate({ path: '/account/settings/connectors' })
}

export const clearConnectorFix = () => set(null)

/** The connector to fix, for the page that shows it. */
export function useConnectorFix(): ConnectorFix | null {
  useEffect(() => {
    viewers++
    return () => {
      viewers--
      // Not on React's own remount in development.
      setTimeout(() => {
        if (viewers === 0) clearConnectorFix()
      }, 0)
    }
  }, [])
  return useSyncExternalStore(
    (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    () => current,
    () => null,
  )
}

/**
 * Your connectors with the one to fix first. It says Update access even where
 * its status reads fine: the provider has just refused it.
 */
export function withConnectorFix(rows: ConnectionRow[], fix: ConnectorFix | null): ConnectionRow[] {
  const row = fix && rows.find((r) => r.key === fix.key)
  if (!row) return rows
  const more = row.detail?.match(/ \+\d+$/)?.[0] ?? ''
  const fixed: ConnectionRow = {
    ...row,
    group: 'attention',
    cause: 'missing_scopes',
    statusText: 'Update access',
    action: 'update',
    ...(fix.account ? { detail: `${fix.account}${more}`, loginHint: fix.account } : {}),
  }
  return [fixed, ...rows.filter((r) => r !== row)]
}
