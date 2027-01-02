/** The frame's page and its headers. Pure. */
import { inkOn, type SiteChat } from './types'

const esc = (v: string) => v.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)
/** Bumped with public/site-chat-ui, so a browser never runs an old script on a new page. */
const V = '1'

export function chatPage(site: Pick<SiteChat, 'key' | 'origins' | 'look'>): Response {
  const { look } = site
  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content">
<meta name="robots" content="noindex">
<title>${esc(look.name)}, chat</title>
<link rel="stylesheet" href="/site-chat-ui/chat.css?v=${V}">
<style>:root{--accent:${/^#[0-9a-f]{6}$/i.test(look.color) ? look.color : '#22452f'};--on-accent:${inkOn(look.color)}}</style>
</head>
<body data-key="${esc(site.key)}">
<div id="chat"></div>
<script src="/site-chat-ui/chat.js?v=${V}"></script>
</body>
</html>`
  return new Response(html, {
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      'Cache-Control': 'private, no-store',
      // Photos come from storage by a signed link; nothing else is loaded from anywhere.
      'Content-Security-Policy': `default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: http://localhost:* blob: data:; connect-src 'self'; font-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'self' ${site.origins.join(' ')}`,
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
      'X-Robots-Tag': 'noindex, nofollow',
      'Permissions-Policy': 'microphone=(), camera=(), geolocation=()',
      'Strict-Transport-Security': 'max-age=63072000; includeSubDomains; preload',
    },
  })
}
