/** Which host this app uses, from its settings. Server only. */
import { DEFAULT_APP_URL } from '@/lib/app-url'
import path from 'node:path'
import { hostingOver, localStore } from './local'
import { remoteHosting } from './remote'
import type { SiteHosting } from './types'

/** On a person's own machine: `*.localhost` is this machine in every browser. */
export const LOCAL_SITES_DOMAIN = 'localhost:4480'

const env = (name: string) => process.env[name]?.trim() || null

/**
 * The domain customers' websites are on. Never the app's own domain or a name
 * under it: a page anyone can write must not share the app's sign-in.
 */
export function sitesDomain(): string {
  const domain = (env('SITES_DOMAIN') ?? LOCAL_SITES_DOMAIN).toLowerCase()
  const app = env('NEXT_PUBLIC_APP_URL')
  const appHost = app ? new URL(app).hostname.replace(/^www\./, '') : null
  for (const own of [appHost, new URL(DEFAULT_APP_URL).hostname, 'dial8.ai']) {
    if (own && own !== 'localhost' && (domain === own || domain.endsWith(`.${own}`) || own.endsWith(`.${domain}`))) throw new Error('SITES_DOMAIN must not be the app’s own domain or a name under it')
  }
  return domain
}
export const siteHostName = (address: string) => `${address}.${sitesDomain()}`
export const siteUrl = (address: string) => `${/^localhost(?::|$)/.test(sitesDomain()) ? 'http' : 'https'}://${siteHostName(address)}`

/** The folder of the local host; the site host process reads the same one. */
export const localSitesDir = () => env('SITES_LOCAL_DIR') ?? path.join(process.cwd(), '.sites')

/** The secret the host and the app share. Without one there is no form and no host call. */
export const sitesKey = () => env('SITES_HOST_KEY')

/** Whether this app can put sites online: the local host only on a person's own machine, or where a folder was named. */
export function hostingReady(): boolean {
  if (env('SITES_HOST_URL')) return !!sitesKey() && !!env('SITES_DOMAIN')
  return process.env.NODE_ENV !== 'production' || !!env('SITES_LOCAL_DIR')
}

/** The host visitors are on, and the one we are moving to or have just left (SITES_SECOND_HOST_URL). */
export type WhichHost = 'current' | 'second'

export function hostOf(which: WhichHost): SiteHosting | null {
  const url = env(which === 'current' ? 'SITES_HOST_URL' : 'SITES_SECOND_HOST_URL')
  if (!url) return which === 'current' ? hostingOver(localStore(localSitesDir())) : null
  const key = sitesKey()
  if (!key) throw new Error('SITES_HOST_KEY is not set')
  return remoteHosting({ url, key })
}

/**
 * Two hosts kept the same while visitors move from one to the other: every
 * change goes to both, and counts only when both took it. One that didn't
 * answer never keeps the other from closing a site.
 */
export function bothHosts(current: SiteHosting, second: SiteHosting): SiteHosting {
  const both = async (ask: (host: SiteHosting) => Promise<void>) => {
    for (const done of await Promise.allSettled([ask(current), ask(second)])) if (done.status === 'rejected') throw done.reason
  }
  return {
    putVersion: (a) => both((h) => h.putVersion(a)),
    setOnline: (a) => both((h) => h.setOnline(a)),
    takeOffline: (a) => both((h) => h.takeOffline(a)),
    keepClosed: (a) => both((h) => h.keepClosed(a)),
    setName: (a) => both((h) => h.setName(a)),
    dropName: (a) => both((h) => h.dropName(a)),
    status: (a) => current.status(a),
    waiting: async () => (await current.waiting()) + (await second.waiting()),
  }
}

export function siteHosting(): SiteHosting {
  const current = hostOf('current')!
  const second = hostOf('second')
  return second ? bothHosts(current, second) : current
}
