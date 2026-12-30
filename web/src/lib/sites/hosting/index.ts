/** Which host this app uses, from its settings. Server only. */
import { DEFAULT_APP_URL } from '@/lib/app-url'
import path from 'node:path'
import { hostingOver, localStore } from './local'
import type { SiteHosting } from './types'
import { workerHosting } from './worker'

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

export function siteHosting(): SiteHosting {
  const url = env('SITES_HOST_URL')
  if (!url) return hostingOver(localStore(localSitesDir()))
  const key = sitesKey()
  if (!key) throw new Error('SITES_HOST_KEY is not set')
  return workerHosting({ url, key })
}
