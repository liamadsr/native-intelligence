/**
 * Where customers' websites live. The app knows four things to do with a
 * host, and nothing about which one it is:
 *
 *   putVersion   one version's files, in a folder of their own that never
 *                changes; it returns only once every file is there
 *   setOnline    one line per address says which version visitors get: going
 *                online and going back are the same write
 *   takeOffline  the same line, saying the site is closed
 *   status       what that line says now, and the visits counted
 *
 * two more for moving to another host (../move.ts): keepClosed, waiting; and
 * two for the names a site is found at (../own): setName, dropName.
 *
 * Local files are the default (./local.ts, served by scripts/site-host.ts);
 * another machine when SITES_HOST_URL is set (./remote.ts): Cloudflare or our
 * own server, deploy/sites/. All serve through ./serve.ts. Nothing here is
 * the only copy of a site: its versions, photos and address are in our own
 * database, and any host can be filled from it.
 */
import type { SiteFile } from '../render'

/** The one line kept for an address. */
export interface LiveLine {
  siteId: string
  versionId: string
  state: 'online' | 'closed'
  at: string
}

/** What a host knows of one whole name: a customer's own, or a free address that sends people on. */
export interface NameLine {
  siteId: string
  /** The free address whose line says which version visitors get. */
  address: string
  /** The name visitors are sent on to; null when the site is shown here. */
  to: string | null
  /** The old website's addresses, and the page each leads to now (null: gone). */
  links: Record<string, string | null>
}

export interface HostStatus {
  line: LiveLine | null
  /** Pages opened per day (YYYY-MM-DD). No cookie, no IP address: a count. */
  visits: Record<string, number>
  /** Form posts waiting for the app. */
  held: number
}

export interface SiteHosting {
  putVersion(args: { siteId: string; versionId: string; files: readonly SiteFile[] }): Promise<void>
  setOnline(args: { address: string; siteId: string; versionId: string }): Promise<void>
  /** Only a line that is this site's: the address may be somebody else's by now. */
  takeOffline(args: { address: string; siteId: string }): Promise<void>
  /** A line that says closed, also on a host that never had this site. */
  keepClosed(args: { address: string; siteId: string; versionId: string }): Promise<void>
  status(args: { address: string }): Promise<HostStatus>
  /** Form posts waiting here for the app, of every site. */
  waiting(): Promise<number>
  setName(args: { host: string; line: NameLine }): Promise<void>
  /** Only a name that is this site's. */
  dropName(args: { host: string; siteId: string }): Promise<void>
}

/** One form post, as the host hands it to the app (POST /api/sites/form). */
export interface FormPost {
  /** Made from the site, the day and the words: the same post twice is one request. */
  id: string
  siteId: string
  sentAt: string
  /** How many times the app was asked before. */
  tries: number
  fields: { name: string; contact: string; message: string; date?: string }
  /** From the Book page: which thing (a booking link's id), and the time they had picked. The app has the names of both. */
  ask?: { what: string | null; at: string | null }
}

/** What ./serve.ts reads and writes: folders of files and lines, wherever they are kept. */
export interface SiteStore {
  live(address: string): Promise<LiveLine | null>
  setLive(address: string, line: LiveLine): Promise<void>
  name(host: string): Promise<NameLine | null>
  /** Null takes it away. */
  setName(host: string, line: NameLine | null): Promise<void>
  file(key: FileKey): Promise<{ type: string; body: Uint8Array } | null>
  putFile(key: FileKey, file: { type: string; body: Uint8Array }): Promise<void>
  hasFile(key: FileKey): Promise<boolean>
  hold(post: FormPost): Promise<void>
  held(): Promise<FormPost[]>
  heldCount(siteId: string): Promise<number>
  drop(post: FormPost): Promise<void>
  count(siteId: string, day: string): Promise<void>
  visits(siteId: string): Promise<Record<string, number>>
}
export interface FileKey {
  siteId: string
  versionId: string
  path: string
}
