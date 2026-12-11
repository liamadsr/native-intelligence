/**
 * Which account GitHub Copilot is signed in as. `copilot login` saves the
 * token in the Mac's keychain and the account's name in
 * `~/.copilot/config.json` (`loggedInUsers`, `lastLoggedInUser`); Copilot
 * 1.0.124 looks in the keychain only for an account its settings name. A job's
 * private home has none of the person's settings, so with nothing more Copilot
 * there says it isn't signed in.
 *
 * So the account's name, and only that, is copied into the job's own
 * `config.json` before each launch, outside the fence: host, login and kind,
 * each checked. No token is in that file, and nothing else of it (the
 * person's trusted folders, their plugins) is carried over. The job's file is
 * a copy: what Copilot writes there never reaches the person's own.
 */
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

export interface CopilotAccount {
  readonly host: string
  readonly login: string
  readonly kind?: string
}

const HOST = /^https:\/\/[a-z0-9.-]{1,200}$/i
const LOGIN = /^[a-z0-9][a-z0-9_-]{0,99}$/i
const KIND = /^[a-z][a-z0-9_-]{0,39}$/i
/** A settings file is a few hundred bytes; more is not read. */
const MAX_BYTES = 256 * 1024

function parse(file: string): Record<string, unknown> | null {
  try {
    const text = readFileSync(file, 'utf8')
    if (text.length > MAX_BYTES) return null
    // Copilot's own file may carry `//` comment lines.
    const value: unknown = JSON.parse(text.replace(/^\s*\/\/.*$/gm, ''))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function account(value: unknown): CopilotAccount | null {
  if (!value || typeof value !== 'object') return null
  const { host, login, kind } = value as Record<string, unknown>
  if (typeof host !== 'string' || !HOST.test(host)) return null
  if (typeof login !== 'string' || !LOGIN.test(login)) return null
  if (kind !== undefined && (typeof kind !== 'string' || !KIND.test(kind))) return null
  return { host, login, ...(kind !== undefined ? { kind } : {}) }
}

/** The accounts the person's own Copilot settings name: the last one signed in first. Empty when there is none. */
export function copilotAccounts(realHome: string): { users: CopilotAccount[]; last: CopilotAccount | null } {
  const config = parse(join(realHome, '.copilot', 'config.json'))
  if (!config) return { users: [], last: null }
  const users = (Array.isArray(config.loggedInUsers) ? config.loggedInUsers : []).map(account).filter((u): u is CopilotAccount => u !== null).slice(0, 8)
  const last = account(config.lastLoggedInUser)
  return { users, last: last ? { host: last.host, login: last.login } : null }
}

/**
 * Put the signed-in account's name into the job's `<copilotHome>/config.json`,
 * keeping what the job's Copilot wrote there itself. Whether an account was
 * found: with none the file is left alone and Copilot answers that it isn't
 * signed in.
 */
export function seedCopilotAccount(realHome: string, copilotHome: string): boolean {
  const { users, last } = copilotAccounts(realHome)
  if (!users.length) return false
  mkdirSync(copilotHome, { recursive: true, mode: 0o700 })
  const file = join(copilotHome, 'config.json')
  const own = parse(file) ?? {}
  const next = { ...own, loggedInUsers: users, ...(last ? { lastLoggedInUser: last } : {}) }
  const tmp = `${file}.${process.pid}.tmp`
  writeFileSync(tmp, JSON.stringify(next, null, 2), { mode: 0o600 })
  renameSync(tmp, file)
  return true
}
