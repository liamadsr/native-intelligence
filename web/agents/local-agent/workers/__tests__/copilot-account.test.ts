/** GitHub Copilot's signed-in account, copied by name into a job's own settings (copilot-account.ts). */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { copilotAccounts, seedCopilotAccount } from '../lib/copilot-account'

const made: string[] = []
function homes(config?: unknown) {
  const root = mkdtempSync(join(tmpdir(), 'copilot-account-'))
  made.push(root)
  const real = join(root, 'real')
  mkdirSync(join(real, '.copilot'), { recursive: true })
  if (config !== undefined) writeFileSync(join(real, '.copilot', 'config.json'), typeof config === 'string' ? config : JSON.stringify(config))
  return { real, job: join(root, 'job', '.copilot') }
}
afterEach(() => {
  for (const d of made.splice(0)) rmSync(d, { recursive: true, force: true })
})

const user = { host: 'https://github.com', login: 'ada-fernhill', kind: 'user' }

describe('copilot-account', () => {
  it("copies the account's name and nothing else of the person's settings", () => {
    const { real, job } = homes({ firstLaunchAt: 'x', trustedFolders: ['/Users/ada/secret'], loggedInUsers: [user], lastLoggedInUser: { host: user.host, login: user.login }, token: 'never' })
    expect(seedCopilotAccount(real, job)).toBe(true)
    expect(JSON.parse(readFileSync(join(job, 'config.json'), 'utf8'))).toEqual({ loggedInUsers: [user], lastLoggedInUser: { host: user.host, login: user.login } })
  })

  it("keeps what the job's own Copilot wrote, and replaces the account each launch", () => {
    const { real, job } = homes({ loggedInUsers: [user] })
    mkdirSync(job, { recursive: true })
    writeFileSync(join(job, 'config.json'), JSON.stringify({ firstLaunchAt: 'then', loggedInUsers: [{ host: 'https://github.com', login: 'old' }] }))
    expect(seedCopilotAccount(real, job)).toBe(true)
    expect(JSON.parse(readFileSync(join(job, 'config.json'), 'utf8'))).toEqual({ firstLaunchAt: 'then', loggedInUsers: [user] })
  })

  it('reads a settings file with comment lines', () => {
    const { real } = homes(`// Copilot\n${JSON.stringify({ loggedInUsers: [user] })}`)
    expect(copilotAccounts(real).users).toEqual([user])
  })

  it.each([
    ['no file', undefined],
    ['not JSON', '{'],
    ['no accounts', { loggedInUsers: [] }],
    ['a host that is no https address', { loggedInUsers: [{ host: 'file:///etc', login: 'ada' }] }],
    ['a login with a path in it', { loggedInUsers: [{ host: 'https://github.com', login: '../ada' }] }],
    ['a kind that is no word', { loggedInUsers: [{ host: 'https://github.com', login: 'ada', kind: { a: 1 } }] }],
  ])('writes nothing with %s', (_name, config) => {
    const { real, job } = homes(config)
    expect(seedCopilotAccount(real, job)).toBe(false)
    expect(() => readFileSync(join(job, 'config.json'))).toThrow()
  })
})
