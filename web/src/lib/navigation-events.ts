/**
 * Lightweight custom event system for cross-component navigation.
 * Used by DeepLinkHandler (root layout) to communicate with
 * SettingsOverlayProvider (dashboard layout) without hard navigations.
 */
import type { SlackInstallResult } from '@/lib/slack/install-result'

export interface OAuthCallbackDetail {
  success: boolean
  provider: string
  capability: string
  error?: string
}

export interface SoftNavigateDetail {
  path: string
}

/** Fire when an OAuth integration callback completes (desktop deep link) */
export function emitOAuthCallback(detail: OAuthCallbackDetail) {
  window.dispatchEvent(new CustomEvent('ni:oauth-callback', { detail }))
}

/** Fire to request soft navigation (avoids window.location.href) */
export function emitSoftNavigate(detail: SoftNavigateDetail) {
  window.dispatchEvent(new CustomEvent('ni:soft-navigate', { detail }))
}

/** Subscribe to OAuth callbacks */
export function onOAuthCallback(handler: (detail: OAuthCallbackDetail) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<OAuthCallbackDetail>).detail)
  window.addEventListener('ni:oauth-callback', listener)
  return () => window.removeEventListener('ni:oauth-callback', listener)
}

/**
 * A desktop MCP connector connect this window started: its claim began
 * ('claiming', the deep link arrived), or it ended ('done', with the claim's
 * answer). `state` names the flow, so a listener acts on its own only.
 */
export type McpOAuthCallbackDetail =
  | { state: string; phase: 'claiming' }
  | {
      state: string
      phase: 'done'
      success: boolean
      /** The connector's name, on success. */
      name?: string
      error?: string
    }

/** Fire when a desktop MCP connect's claim settles (desktop-oauth-claims.ts). */
export function emitMcpOAuthCallback(detail: McpOAuthCallbackDetail) {
  window.dispatchEvent(new CustomEvent('ni:mcp-oauth-callback', { detail }))
}

/** Subscribe to desktop MCP connect outcomes. */
export function onMcpOAuthCallback(handler: (detail: McpOAuthCallbackDetail) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<McpOAuthCallbackDetail>).detail)
  window.addEventListener('ni:mcp-oauth-callback', listener)
  return () => window.removeEventListener('ni:mcp-oauth-callback', listener)
}

/**
 * A desktop Slack install this window started ended: the claim's result, or
 * the deep link's error result (desktop-oauth-claims.ts claimDesktopSlackInstall).
 * `state` names the install.
 */
export interface SlackInstallCallbackDetail {
  state: string
  result: SlackInstallResult
}

/** Fire when a desktop Slack install settles. */
export function emitSlackInstallCallback(detail: SlackInstallCallbackDetail) {
  window.dispatchEvent(new CustomEvent('ni:slack-install-callback', { detail }))
}

/** Subscribe to desktop Slack install outcomes. */
export function onSlackInstallCallback(handler: (detail: SlackInstallCallbackDetail) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<SlackInstallCallbackDetail>).detail)
  window.addEventListener('ni:slack-install-callback', listener)
  return () => window.removeEventListener('ni:slack-install-callback', listener)
}

/** Subscribe to soft navigation requests */
export function onSoftNavigate(handler: (detail: SoftNavigateDetail) => void): () => void {
  const listener = (e: Event) => handler((e as CustomEvent<SoftNavigateDetail>).detail)
  window.addEventListener('ni:soft-navigate', listener)
  return () => window.removeEventListener('ni:soft-navigate', listener)
}

const OPEN_PAGE_EVENT = 'ni:open-page'

/**
 * Open one of the app's pages from outside React (a pop-up's button): settings
 * over the page that is up, so what was typed there stays. In a floating
 * window (the call, a HUD) the page opens in the main window.
 */
export function openAppPage(path: string) {
  if (window.location.pathname.startsWith('/hud/')) {
    // The main window's DeepLinkHandler hears it, as the tray's Settings.
    void import('@tauri-apps/api/event').then(({ emit }) => emit('navigate', path)).catch(() => undefined)
    return
  }
  const handled = !window.dispatchEvent(new CustomEvent<SoftNavigateDetail>(OPEN_PAGE_EVENT, { detail: { path }, cancelable: true }))
  if (!handled) window.location.assign(path)
}

/** The window's one opener (settings-overlay.tsx, settings-shell.tsx). */
export function onOpenAppPage(open: (path: string) => void): () => void {
  const listener = (e: Event) => {
    if (e.defaultPrevented) return
    e.preventDefault()
    open((e as CustomEvent<SoftNavigateDetail>).detail.path)
  }
  window.addEventListener(OPEN_PAGE_EVENT, listener)
  return () => window.removeEventListener(OPEN_PAGE_EVENT, listener)
}
