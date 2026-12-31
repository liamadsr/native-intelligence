/**
 * The websites' host on a person's own machine, `npm run sites:local`, and on
 * a server of our own (deploy/sites/server; one file from `npm run sites:build`).
 *
 * A process of its own, so customers' websites stay up while the app is down.
 * It serves what the app wrote to SITES_LOCAL_DIR (default: web/.sites) on
 * http://<address>.localhost:4480, takes the sites' forms, and hands them to
 * the app at NEXT_PUBLIC_APP_URL (default: http://localhost:3000). While the
 * app doesn't answer it keeps them, and asks again every SITES_RETRY_SECONDS
 * (default: 20). Needs SITES_HOST_KEY, the same as the app's.
 *
 * The Cloudflare Worker (deploy/sites/worker.ts) answers with the same code.
 */
import { createServer, type IncomingMessage } from 'node:http'
import path from 'node:path'
import { Readable } from 'node:stream'
import { localStore } from '../src/lib/sites/hosting/local'
import { deliverHeld, hostApi, serveSite, type ServeContext } from '../src/lib/sites/hosting/serve'

const env = (name: string, or = '') => process.env[name]?.trim() || or
const domain = env('SITES_DOMAIN', 'localhost:4480').toLowerCase()
const port = Number(env('SITES_PORT', domain.split(':')[1] ?? '4480'))
const key = env('SITES_HOST_KEY')
// On a server the web server in front does https, so the request itself doesn't say so.
const scheme = /^localhost(?::|$)/.test(domain) ? 'http' : 'https'
if (!key) {
  console.error('Set SITES_HOST_KEY to any long random text, the same for the app and this host.')
  process.exit(1)
}
const ctx: ServeContext = {
  store: localStore(env('SITES_LOCAL_DIR', path.join(process.cwd(), '.sites'))),
  domain,
  app: env('NEXT_PUBLIC_APP_URL', 'http://localhost:3000').replace(/\/+$/, ''),
  key,
}

/**
 * Who asks. The web server in front (deploy/sites/server/Caddyfile) adds the
 * address it was called from at the end of X-Forwarded-For; what a visitor
 * wrote there themselves comes before it, and is never read. Called directly,
 * from anywhere but a private network, the caller is the visitor.
 */
function visitorOf(req: IncomingMessage): string | null {
  const peer = (req.socket.remoteAddress ?? '').replace(/^::ffff:/, '')
  const inside = /^(?:127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|::1$|f[cd])/.test(peer)
  const last = [req.headers['x-forwarded-for']].flat().join(',').split(',').at(-1)?.trim()
  return (inside && last) || peer || null
}

const server = createServer(async (req, res) => {
  try {
    const headers = new Headers()
    for (const [k, v] of Object.entries(req.headers)) if (v !== undefined) headers.set(k, Array.isArray(v) ? v.join(', ') : v)
    const hasBody = req.method !== 'GET' && req.method !== 'HEAD'
    const request = new Request(new URL(req.url ?? '/', `${scheme}://${req.headers.host ?? domain}`), {
      method: req.method,
      headers,
      ...(hasBody ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: 'half' } : {}),
    } as RequestInit)
    const answer = (await hostApi(request, ctx)) ?? (await serveSite(request, { ...ctx, visitor: visitorOf(req) }))
    res.writeHead(answer.status, Object.fromEntries(answer.headers))
    res.end(new Uint8Array(await answer.arrayBuffer()))
  } catch (err) {
    console.error('[sites] request failed:', err instanceof Error ? err.message : err)
    if (!res.headersSent) res.writeHead(500)
    res.end()
  }
})
server.listen(port, env('SITES_BIND', '127.0.0.1'), () => console.log(`Websites are on ${scheme}://<address>.${domain}, and forms go to ${ctx.app}`))

let handing = false
const timer = setInterval(async () => {
  if (handing) return
  handing = true
  try {
    const out = await deliverHeld(ctx)
    if (out.delivered || out.dropped) console.log(`Forms handed over: ${out.delivered}, dropped: ${out.dropped}, waiting: ${out.waiting}`)
  } catch (err) {
    console.error('[sites] handing over failed:', err instanceof Error ? err.message : err)
  } finally {
    handing = false
  }
}, Number(env('SITES_RETRY_SECONDS', '20')) * 1000)

for (const signal of ['SIGINT', 'SIGTERM'] as const)
  process.on(signal, () => {
    clearInterval(timer)
    server.close(() => process.exit(0))
    server.closeAllConnections()
  })
