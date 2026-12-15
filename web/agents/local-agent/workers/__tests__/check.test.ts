/**
 * The setup's checks (LOCAL_AGENT_CHECK, run.ts; the desktop's setup.rs):
 * the sign-in check of each link against its stand-in CLI, the driver's
 * check steps against a scripted link, and the one line each check answers.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { AuthRequiredError, type AgentLink, type LinkEvents, type LinkFactory, type StopReason } from '../lib/agent-link'
import { claudeStreamLink } from '../lib/claude-stream'
import { codexAppServerLink } from '../lib/codex-app-server'
import { PROMPT_LEAD, copilotAcpLink } from '../lib/copilot-acp'
import { WorkerDriver } from '../lib/driver'
import { WorkerLaunchError, checkFromEnv } from '../lib/env'
import { BACKGROUND_MANAGER_TOOLS } from '../lib/manager-tools'
import { loadRegistry } from '../lib/registry'
import { CHECK_MESSAGE, runCheck, type CheckLine } from '../lib/run'
import { linkHarness } from './fixtures/links'

const REGISTRY = loadRegistry()
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

describe('LOCAL_AGENT_CHECK', () => {
  it('is signin or turn, none when unset or empty, and refused otherwise', () => {
    expect(checkFromEnv(undefined)).toBeNull()
    expect(checkFromEnv('')).toBeNull()
    expect(checkFromEnv('signin')).toBe('signin')
    expect(checkFromEnv('turn')).toBe('turn')
    expect(() => checkFromEnv('TURN')).toThrow(WorkerLaunchError)
    expect(() => checkFromEnv('anything')).toThrow('unreadable LOCAL_AGENT_CHECK')
  })
})

describe('the sign-in check of each link', () => {
  it('Claude Code: the handshake of a new session, refused when it found no login', async () => {
    const make = async (opts: Record<string, unknown>) => {
      const h = await linkHarness('fake-claude.mjs', opts)
      cleanups.push(h.close)
      return { ...h, link: claudeStreamLink(h.launchers, h.events, { label: 'Claude Code', setupTimeoutMs: 5000, restricted: true }) }
    }
    const ok = await make({})
    await ok.link.checkSignIn!({ ...ok.params, restricted: true })
    expect(ok.text()).toBe('') // no message sent
    const out = await make({ signedOut: true })
    await expect(out.link.checkSignIn!({ ...out.params, restricted: true })).rejects.toBeInstanceOf(AuthRequiredError)
  })

  it('Codex: account/read after initialize, with no thread; restricted too', async () => {
    const make = async (opts: Record<string, unknown>, restricted = false) => {
      const h = await linkHarness('fake-codex.mjs', opts)
      cleanups.push(h.close)
      return { ...h, link: codexAppServerLink(h.launchers, h.events, { label: 'Codex', setupTimeoutMs: 5000, ...(restricted ? { restricted } : {}) }) }
    }
    const ok = await make({})
    await ok.link.initialize()
    await ok.link.checkSignIn!(ok.params)
    expect(ok.requests().some((r) => r.method === 'account/read')).toBe(true)
    expect(ok.requests().some((r) => r.method === 'thread/start')).toBe(false)
    const out = await make({ signedOut: true })
    await out.link.initialize()
    await expect(out.link.checkSignIn!(out.params)).rejects.toBeInstanceOf(AuthRequiredError)
    // The setup runs it restricted, as it does Claude Code's.
    const restricted = await make({}, true)
    await restricted.link.initialize()
    await restricted.link.checkSignIn!({ ...restricted.params, restricted: true })
    expect(restricted.requests().some((r) => r.method === 'account/read')).toBe(true)
    expect(restricted.requests().some((r) => r.method === 'thread/start')).toBe(false)
    const signedOut = await make({ signedOut: true }, true)
    await signedOut.link.initialize()
    await expect(signedOut.link.checkSignIn!({ ...signedOut.params, restricted: true })).rejects.toBeInstanceOf(AuthRequiredError)
  })

  it('GitHub Copilot: a session with no tools, closed again, no message; restricted too', async () => {
    const make = async (opts: Record<string, unknown>, restricted = false) => {
      const h = await linkHarness('fake-copilot.mjs', opts)
      cleanups.push(h.close)
      return { ...h, link: copilotAcpLink(h.launchers, h.events, { label: 'GitHub Copilot', setupTimeoutMs: 5000, mcpTools: ['report', 'finish'], ...(restricted ? { restricted } : {}) }) }
    }
    for (const restricted of [false, true]) {
      const ok = await make({}, restricted)
      await ok.link.initialize()
      await ok.link.checkSignIn!({ ...ok.params, restricted })
      expect(ok.requests().find((r) => r.method === 'session/new')!.params).toEqual({ cwd: ok.cwd, mcpServers: [] })
      expect(ok.requests().some((r) => r.method === 'session/prompt')).toBe(false)
      const out = await make({ signedOut: true }, restricted)
      await out.link.initialize()
      await expect(out.link.checkSignIn!({ ...out.params, restricted })).rejects.toBeInstanceOf(AuthRequiredError)
    }
  })
})

interface Script {
  signIn?: Error
  startError?: Error
  /** What the test message says, and how its turn ends. */
  says?: string
  stop?: StopReason
  turnError?: Error
  /** A link with no sign-in check. */
  noCheck?: boolean
}

function driverWith(script: Script) {
  const seen = { prompts: [] as string[], starts: 0, checks: 0 }
  const written: unknown[] = []
  const factory: LinkFactory = (_launchers, events: LinkEvents) => {
    const link: AgentLink = {
      initialize: async () => ({ version: '9.9.9' }),
      start: async () => {
        seen.starts += 1
        if (script.startError) throw script.startError
        return 'sess-1'
      },
      resume: async () => {},
      prompt: async (text) => {
        seen.prompts.push(text)
        if (script.turnError) throw script.turnError
        if (script.says) events.text(script.says, 'm1')
        return script.stop ?? 'end_turn'
      },
      cancel: () => {},
      ...(script.noCheck
        ? {}
        : {
            checkSignIn: async () => {
              seen.checks += 1
              if (script.signIn) throw script.signIn
            },
          }),
    }
    return link
  }
  const driver = new WorkerDriver(
    { entry: REGISTRY['claude-code'], mode: 'read', cwd: '/x/scratch', mcp: { url: 'http://127.0.0.1:1/mcp', token: 't' }, setupTimeoutMs: 2000, restricted: true },
    { write: (m) => written.push(m), log: () => {}, fatal: (m) => written.push({ fatal: m }) },
    { launchers: { spawn: () => { throw new Error('no process here') }, run: async () => ({ code: 0, signal: null, stdout: '', stderr: '' }) }, link: factory },
  )
  return { driver, seen, written }
}

describe('the driver’s check steps', () => {
  it('sign-in: passes, or says the registry’s sign-in sentence, or why it couldn’t start', async () => {
    const ok = driverWith({})
    await ok.driver.checkSignIn()
    expect(ok.seen).toMatchObject({ checks: 1, starts: 0, prompts: [] })
    await driverWith({ noCheck: true }).driver.checkSignIn() // a link that can't say: not checked here
    await expect(driverWith({ signIn: new AuthRequiredError() }).driver.checkSignIn()).rejects.toThrow(REGISTRY['claude-code'].signInHint)
    await expect(driverWith({ signIn: new Error('spawn EACCES') }).driver.checkSignIn()).rejects.toThrow('Claude Code could not start: spawn EACCES')
  })

  it('test message: one session, one message, and its text', async () => {
    const ok = driverWith({ says: 'OK' })
    expect(await ok.driver.testTurn(CHECK_MESSAGE, 2000)).toBe('OK')
    expect(ok.seen.prompts).toEqual([CHECK_MESSAGE])
    expect(ok.seen.starts).toBe(1)
    expect(ok.written.filter((m) => (m as { type?: string }).type === 'session')).toEqual([]) // no session line for the desktop
  })

  it('test message: refused when it isn’t signed in, ends otherwise, says nothing, fails or never answers', async () => {
    await expect(driverWith({ turnError: new AuthRequiredError() }).driver.testTurn(CHECK_MESSAGE, 2000)).rejects.toThrow(REGISTRY['claude-code'].signInHint)
    await expect(driverWith({ startError: new AuthRequiredError() }).driver.testTurn(CHECK_MESSAGE, 2000)).rejects.toThrow(REGISTRY['claude-code'].signInHint)
    await expect(driverWith({ says: 'OK', stop: 'max_tokens' }).driver.testTurn(CHECK_MESSAGE, 2000)).rejects.toThrow('Claude Code ended the turn (max_tokens).')
    await expect(driverWith({}).driver.testTurn(CHECK_MESSAGE, 2000)).rejects.toThrow('Claude Code answered with no text.')
    await expect(driverWith({ turnError: new Error('overloaded') }).driver.testTurn(CHECK_MESSAGE, 2000)).rejects.toThrow('Claude Code failed the test message: overloaded')
    const never = driverWith({})
    // A turn that never ends.
    ;(never.driver as unknown as { link: AgentLink }).link.prompt = () => new Promise(() => {})
    await expect(never.driver.testTurn(CHECK_MESSAGE, 50)).rejects.toThrow('Claude Code did not answer within 0 seconds')
  })
})

describe('GitHub Copilot’s test message', () => {
  it.each(['!date', '  !date', '/allow-all', '@file', '', CHECK_MESSAGE])('starts with our own words, in one text block: %j', async (message) => {
    const h = await linkHarness('fake-copilot.mjs')
    cleanups.push(h.close)
    const driver = new WorkerDriver(
      { entry: REGISTRY.copilot, mode: 'read', cwd: h.cwd, mcp: { url: h.mcp.url, token: h.mcp.token }, setupTimeoutMs: 5000, restricted: true, mcpTools: BACKGROUND_MANAGER_TOOLS.map((t) => t.name) },
      { write: () => {}, log: () => {}, fatal: () => {} },
      { launchers: h.launchers },
    )
    await driver.initialize()
    // The stand-in calls `finish` after its text, so the driver hears no answer: only what was sent is checked here.
    await driver.testTurn(message, 5000).catch(() => {})
    const prompts = h.requests().filter((r) => r.method === 'session/prompt').map((r) => r.params!.prompt as { type: string; text: string }[])
    expect(prompts).toHaveLength(1)
    expect(prompts[0]).toHaveLength(1)
    expect(prompts[0][0].text.startsWith(`${PROMPT_LEAD}: `)).toBe(true)
    expect(prompts[0][0].text.endsWith(`\nMessage:\n${message}`)).toBe(true)
  })
})

describe('the check’s one line', () => {
  const run = async (step: 'signin' | 'turn', script: Script) => {
    const lines: CheckLine[] = []
    await runCheck(step, driverWith(script).driver, { worker: 'claude-code', version: '9.9.9', label: 'Claude Code', log: () => {}, done: (l) => lines.push(l) })
    return lines
  }

  it('says ok, or why not, once', async () => {
    expect(await run('signin', {})).toEqual([{ type: 'check', ok: true, step: 'signin', worker: 'claude-code', workerVersion: '9.9.9' }])
    expect(await run('turn', { says: 'OK' })).toEqual([{ type: 'check', ok: true, step: 'turn', worker: 'claude-code', workerVersion: '9.9.9' }])
    expect(await run('signin', { signIn: new AuthRequiredError() })).toEqual([
      { type: 'check', ok: false, step: 'signin', worker: 'claude-code', message: REGISTRY['claude-code'].signInHint },
    ])
    expect(await run('turn', { stop: 'refusal', says: 'no' })).toEqual([
      { type: 'check', ok: false, step: 'turn', worker: 'claude-code', message: 'Claude Code ended the turn (refusal).' },
    ])
  })
})
