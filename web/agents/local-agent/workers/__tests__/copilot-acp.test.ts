/**
 * The `copilot-acp` link against a stand-in Copilot CLI
 * (fixtures/fake-copilot.mjs, the Agent Client Protocol shapes of Copilot
 * 1.0.124) run as a real process, with the real manager tools' MCP server:
 * usual jobs and background (restricted) ones.
 */
import { mkdirSync, mkdtempSync, realpathSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { AuthRequiredError, SentenceError, type Launchers } from '../lib/agent-link'
import { ALWAYS_ARGS, PROMPT_LEAD, composePrompt, copilotAcpLink, copilotArgs, restrictedConfigRefusal, restrictedUpdateRefusal, restrictedVersionOk, toolName } from '../lib/copilot-acp'
import { copilotDistDir, copilotPackageVersion } from '../lib/copilot-dist'
import { BACKGROUND_MANAGER_TOOLS } from '../lib/manager-tools'
import { linkHarness } from './fixtures/links'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
const TOOLS = BACKGROUND_MANAGER_TOOLS.map((t) => t.name)
const STOP = 'GitHub Copilot tried to use one of its own tools, so the job was stopped.'
const cleanups: (() => Promise<void>)[] = []
/** What a first prompt of a launch is, and a later one. */
const firstPrompt = (instructions: string, text: string) => `${PROMPT_LEAD}: the job's instructions, then the message.\n\n${instructions}\n\n---\n\nMessage:\n${text}`
const laterPrompt = (text: string) => `${PROMPT_LEAD}: the message.\n\nMessage:\n${text}`
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c()
})

async function setup(opts: Record<string, unknown> = {}, restricted = false, mcpTools: readonly string[] = TOOLS) {
  const h = await linkHarness('fake-copilot.mjs', opts)
  cleanups.push(h.close)
  const fatal: string[] = []
  const argv: string[][] = []
  const launchers: Launchers = { ...h.launchers, spawn: (args) => (argv.push([...args]), h.launchers.spawn(args)) }
  const make = () => copilotAcpLink(launchers, { ...h.events, fatal: (m) => fatal.push(m) }, { label: 'GitHub Copilot', setupTimeoutMs: 5000, mcpTools, ...(restricted ? { restricted: true } : {}) })
  return { ...h, link: make(), make, fatal, argv }
}

describe('copilot-acp', () => {
  it('starts `copilot --acp` with its own extras off, speaks JSON-RPC 2.0, and reads the version from agentInfo', async () => {
    const t = await setup()
    expect(await t.link.initialize()).toEqual({ version: '9.9.9' })
    expect(t.argv).toEqual([[...ALWAYS_ARGS, '--allow-all-tools', '--allow-all-paths', '--allow-all-urls']])
    const init = t.requests().find((r) => r.method === 'initialize')!
    expect(init.params).toMatchObject({ protocolVersion: 1, clientCapabilities: { fs: { readTextFile: false, writeTextFile: false }, terminal: false }, clientInfo: { name: 'native-intelligence' } })
    expect(t.requests().some((r) => r.unexpected)).toBe(false)
  })

  it('starts a session with our MCP server, puts the instructions before the first message only, and runs two turns', async () => {
    const t = await setup()
    await t.link.initialize()
    const id = await t.link.start(t.params)
    expect(id).toMatch(UUID)
    expect(t.requests().find((r) => r.method === 'session/new')!.params).toEqual({
      cwd: t.cwd,
      mcpServers: [{ type: 'http', name: 'ni', url: t.mcp.url, headers: [{ name: 'Authorization', value: `Bearer ${t.mcp.token}` }] }],
    })
    expect(await t.link.prompt('TOOLS')).toBe('end_turn')
    expect(await t.link.prompt('hello')).toBe('end_turn')
    const prompts = t.requests().filter((r) => r.method === 'session/prompt').map((r) => (r.params!.prompt as { text: string }[])[0].text)
    expect(prompts).toEqual([firstPrompt(t.params.instructions, 'TOOLS'), laterPrompt('hello')])
    // Text once, thoughts never; tools by kind, ours by server and tool.
    expect(t.text()).toBe(`Looking. Done ${'w'.repeat(100_000)}got: hello`)
    expect(t.seen.toolStarts.map((s) => [s.callId, s.name])).toEqual([
      ['call-1', 'edit'],
      ['call-2', 'shell'],
      [expect.stringMatching(/^call_/), 'mcp__ni__finish'],
      [expect.stringMatching(/^call_/), 'mcp__ni__finish'],
    ])
    expect(t.seen.toolEnds.slice(0, 2).map((e) => [e.callId, e.ok, e.output])).toEqual([
      ['call-1', true, expect.stringContaining('+++ big.txt')],
      ['call-2', false, 'exit 1'],
    ])
    expect(t.calls).toEqual([
      { kind: 'finish', summary: 'Tools done.' },
      { kind: 'finish', summary: 'Done.' },
    ])
    expect(t.seen.logs.filter((l) => l.includes('turn usage'))).toHaveLength(2)
    expect(t.seen.models).toEqual([])
  })

  it('loads a session of an earlier launch without showing its history again, and fails for one it does not know', async () => {
    const first = await setup()
    await first.link.initialize()
    const id = await first.link.start(first.params)
    await first.link.prompt('hello')
    first.children[0].stdin!.end()
    await new Promise((r) => first.children[0].once('close', r))
    const shown = first.text()

    const again = first.make()
    await again.initialize()
    await again.resume(id, first.params)
    expect(first.text()).toBe(shown) // the replay is not shown
    expect(first.requests().find((r) => r.method === 'session/load')!.params).toMatchObject({ sessionId: id, cwd: first.cwd })
    expect(await again.prompt('go on')).toBe('end_turn')
    // A new launch: its instructions again, before its first message.
    expect((first.requests().filter((r) => r.method === 'session/prompt').at(-1)!.params!.prompt as { text: string }[])[0].text).toBe(firstPrompt(first.params.instructions, 'go on'))
    expect(first.text()).toBe(`${shown}got: go on`)

    const unknown = await setup()
    await unknown.link.initialize()
    await expect(unknown.link.resume('01a1dbfc-62c6-7540-995b-2f8c9a20c505', unknown.params)).rejects.toThrow(/^Resource not found: Session 01a1dbfc/)
  })

  it('starts every prompt with our own words, one text block: a message is never read as one of its shortcuts', async () => {
    const MESSAGES = ['!date', '  !date', '/allow-all', '@file', '']
    const sent = (t: Awaited<ReturnType<typeof setup>>) =>
      t.requests().filter((r) => r.method === 'session/prompt').map((r) => r.params!.prompt as { type: string; text: string }[])
    const check = (t: Awaited<ReturnType<typeof setup>>, want: string[]) => {
      const got = sent(t)
      for (const blocks of got) {
        expect(blocks).toHaveLength(1)
        expect(blocks[0].type).toBe('text')
        expect(blocks[0].text.startsWith(`${PROMPT_LEAD}: `)).toBe(true)
      }
      expect(got.map((b) => b[0].text)).toEqual(want)
    }
    for (const m of MESSAGES) {
      // A first turn and a later one in the same launch.
      const t = await setup()
      await t.link.initialize()
      const id = await t.link.start(t.params)
      await t.link.prompt(m)
      await t.link.prompt(m)
      check(t, [firstPrompt(t.params.instructions, m), laterPrompt(m)])
      t.children[0].stdin!.end()
      await new Promise((r) => t.children[0].once('close', r))
      // A resumed launch: its first turn, then a later one.
      const again = t.make()
      await again.initialize()
      await again.resume(id, t.params)
      await again.prompt(m)
      await again.prompt(m)
      check(t, [firstPrompt(t.params.instructions, m), laterPrompt(m), firstPrompt(t.params.instructions, m), laterPrompt(m)])
      // A restricted session's turns too.
      const r = await setup({}, true)
      await r.link.initialize()
      await r.link.start(r.params)
      await r.link.prompt(m)
      await r.link.prompt(m)
      check(r, [firstPrompt(r.params.instructions, m), laterPrompt(m)])
      // No instructions at all: still our words first.
      const bare = await setup()
      await bare.link.initialize()
      await bare.link.start({ ...bare.params, instructions: '' })
      await bare.link.prompt(m)
      check(bare, [laterPrompt(m)])
    }
    for (const m of MESSAGES) {
      expect(composePrompt(null, m).startsWith(`${PROMPT_LEAD}: `)).toBe(true)
      expect(composePrompt('x', m).startsWith(`${PROMPT_LEAD}: `)).toBe(true)
    }
  })

  it('cancels a turn with session/cancel: the turn ends as cancelled', async () => {
    const t = await setup()
    await t.link.initialize()
    await t.link.start(t.params)
    const turn = t.link.prompt('SLOW')
    while (!t.text().includes('working')) await new Promise((r) => setTimeout(r, 10))
    t.link.cancel()
    expect(await turn).toBe('cancelled')
    expect(t.requests().find((r) => r.method === 'session/cancel')!.params).toEqual({ sessionId: expect.any(String) })
  })

  it('says it is not signed in at the session and at a turn; the sign-in check opens and closes a session with no tools', async () => {
    const out = await setup({ signedOut: true })
    await out.link.initialize()
    await expect(out.link.checkSignIn!(out.params)).rejects.toBeInstanceOf(AuthRequiredError)
    await expect(out.link.start(out.params)).rejects.toBeInstanceOf(AuthRequiredError)

    const t = await setup()
    await t.link.initialize()
    await t.link.checkSignIn!(t.params)
    await new Promise((r) => setTimeout(r, 100))
    expect(t.requests().find((r) => r.method === 'session/new')!.params).toEqual({ cwd: t.cwd, mcpServers: [] })
    expect(t.requests().some((r) => r.method === 'session/close')).toBe(true)
    expect(t.requests().some((r) => r.method === 'session/prompt')).toBe(false)
    await t.link.start(t.params)
    await expect(t.link.prompt('AUTHFAIL')).rejects.toBeInstanceOf(AuthRequiredError)
    await expect(t.link.prompt('FAIL')).rejects.toThrow(/^boom$/)
  })

  it('allows a permission request once (logged) and refuses anything else', async () => {
    const t = await setup()
    await t.link.initialize()
    await t.link.start(t.params)
    expect(await t.link.prompt('APPROVAL')).toBe('end_turn')
    expect(t.text()).toBe('approvals: [{"outcome":{"outcome":"selected","optionId":"yes-once"}},{"code":-32601,"message":"elicitation/create is not supported by this client"}]')
    expect(t.seen.logs).toContain('[worker] GitHub Copilot asked for permission (rm -rf build): allowed once')
  })

  it('fails a turn whose process died, and every later one', async () => {
    const t = await setup()
    await t.link.initialize()
    await t.link.start(t.params)
    const turn = t.link.prompt('SLOW')
    while (!t.text().includes('working')) await new Promise((r) => setTimeout(r, 10))
    t.children[0].kill('SIGKILL')
    await expect(turn).rejects.toThrow(/^it exited \(SIGKILL\)/)
    await expect(t.link.prompt('hello')).rejects.toThrow(/^it exited/)
  })
})

describe('copilot-acp, restricted', () => {
  it('names our tools and nothing else on the command line, denies its own kinds, and needs tool names to start', () => {
    expect(copilotArgs(true, 'ni', ['report', 'finish'])).toEqual([
      ...ALWAYS_ARGS,
      '--available-tools',
      'ni-report',
      'ni-finish',
      '--allow-tool',
      'ni',
      '--deny-tool',
      'shell',
      '--deny-tool',
      'write',
      '--deny-tool',
      'read',
      '--deny-tool',
      'url',
      '--deny-tool',
      'memory',
      '--disallow-temp-dir',
    ])
    expect(copilotArgs(true, 'ni', [])).toBeNull()
    expect(copilotArgs(false, 'ni', [])).not.toContain('--available-tools')
  })

  it('takes only a Copilot from the version these limits were found on', () => {
    for (const v of ['1.0.124', '1.0.200', '1.1.0', '2.0.0']) expect(restrictedVersionOk(v)).toBe(true)
    for (const v of ['1.0.123', '1.0.124-beta.1', '0.9.999', '', null, 'x']) expect(restrictedVersionOk(v)).toBe(false)
  })

  it('checks the session’s permissions: asking, not autopilot', () => {
    const opts = (allow: string, mode = 'https://agentclientprotocol.com/protocol/session-modes#agent') => [
      { id: 'mode', currentValue: mode },
      { id: 'allow_all', currentValue: allow },
    ]
    expect(restrictedConfigRefusal(opts('off'), true)).toBeNull()
    expect(restrictedConfigRefusal(opts('on'), true)).toBe('permissions "on"')
    expect(restrictedConfigRefusal(opts('auto'), true)).toBe('permissions "auto"')
    expect(restrictedConfigRefusal(opts('off', 'x#autopilot'), true)).toBe('autopilot mode')
    expect(restrictedConfigRefusal([], true)).toBe('permissions null')
    expect(restrictedConfigRefusal([{ id: 'mode', currentValue: 'x#plan' }], false)).toBeNull()
  })

  it('lets through text, bookkeeping and our tools; nothing else', () => {
    const tools = new Set(['report', 'finish'])
    const ours = new Map()
    const check = (u: Record<string, unknown>) => restrictedUpdateRefusal(u, 'ni', tools, ours)
    expect(check({ sessionUpdate: 'agent_message_chunk', content: { type: 'text', text: 'x' } })).toBeNull()
    expect(check({ sessionUpdate: 'usage_update', used: 1 })).toBeNull()
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'a', title: 'ni-finish', kind: 'other' })).toBeNull()
    expect(check({ sessionUpdate: 'tool_call_update', toolCallId: 'a', status: 'completed' })).toBeNull()
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'b', title: 'date', kind: 'execute' })).toBe('a execute tool call (date)')
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'b', title: 'ni-ask_manager', kind: 'other' })).toBe('a call to ni-ask_manager')
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'b', title: 'github-search', kind: 'other' })).toBe('a call to github-search')
    expect(check({ sessionUpdate: 'tool_call_update', toolCallId: 'b', status: 'completed' })).toMatch(/not ours/)
    expect(check({ sessionUpdate: 'tool_call_update', toolCallId: 'a', kind: 'edit' })).toBe('a tool call that became edit')
    expect(check({ sessionUpdate: 'config_option_update', configOptions: [{ id: 'allow_all', currentValue: 'on' }] })).toBe('permissions "on"')
    expect(check({ sessionUpdate: 'current_mode_update', currentModeId: 'x#autopilot' })).toBe('autopilot mode')
    expect(check({ sessionUpdate: 'something_new' })).toBe('a something_new update')
    expect(check({})).toBe('an update with no kind')
    expect(toolName('ni-finish', 'other', 'ni')).toBe('mcp__ni__finish')
    expect(toolName('ls', 'execute', 'ni')).toBe('shell')
    expect(toolName('Viewing README.md', 'read', 'ni')).toBe('read')
    expect(toolName('ni-finish', 'execute', 'ni')).toBe('shell')
    expect(toolName('github-search', 'other', 'ni')).toBe('github-search')
  })

  it('takes our tools whatever kind Copilot guesses from their names, and still no command', () => {
    // As the real Copilot (1.0.124 and 1.0.129) names the kinds of our own tools.
    const seen: Array<[string, string]> = [
      ['get_job_brief', 'read'],
      ['list_captures', 'read'],
      ['create_action', 'edit'],
      ['update_capture', 'edit'],
      ['delete_vocabulary_word', 'delete'],
      ['rename_bot', 'move'],
      ['search_tools', 'search'],
      ['run_prospect_discovery', 'execute'],
      ['call_tool', 'other'],
    ]
    const tools = new Set(seen.map(([name]) => name))
    const ours = new Map()
    const check = (u: Record<string, unknown>) => restrictedUpdateRefusal(u, 'ni', tools, ours)
    for (const [name, kind] of seen) {
      expect(check({ sessionUpdate: 'tool_call', toolCallId: name, title: `ni-${name}`, kind })).toBeNull()
      expect(check({ sessionUpdate: 'tool_call_update', toolCallId: name, kind, status: 'completed' })).toBeNull()
      expect(toolName(`ni-${name}`, kind, 'ni', tools)).toBe(`mcp__ni__${name}`)
    }
    // A command wearing one of our names, a file of its own, a call that turns into a command or another tool.
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'ni-get_job_brief', kind: 'execute' })).toBe('a execute tool call (ni-get_job_brief)')
    expect(check({ sessionUpdate: 'tool_call', toolCallId: 'x', title: 'Viewing notes.md', kind: 'read' })).toBe('a read tool call (Viewing notes.md)')
    expect(check({ sessionUpdate: 'tool_call_update', toolCallId: 'get_job_brief', kind: 'execute' })).toBe('a tool call that became execute')
    expect(check({ sessionUpdate: 'tool_call_update', toolCallId: 'get_job_brief', title: 'ni-create_action' })).toBe('a tool call renamed ni-create_action')
  })

  it('starts with our tools only and runs a turn that calls them', async () => {
    const t = await setup({}, true)
    await t.link.initialize()
    expect(t.argv).toEqual([copilotArgs(true, 'ni', TOOLS)])
    await t.link.start(t.params)
    expect(await t.link.prompt('hello')).toBe('end_turn')
    expect(t.calls.map((c) => c.kind)).toContain('finish')
    expect(t.fatal).toEqual([])
  })

  it('is not started with no tool names, nor when the session allows everything', async () => {
    const none = await setup({}, true, [])
    await expect(none.link.initialize()).rejects.toThrow(new SentenceError('GitHub Copilot could not be started with its own tools limited, so the job was not started.'))
    expect(none.argv).toEqual([])

    const t = await setup({ allowAll: true }, true)
    await t.link.initialize()
    await expect(t.link.start(t.params)).rejects.toThrow(new SentenceError('GitHub Copilot did not start with its own tools limited, so the job was not started.'))
    expect(t.seen.logs).toContain('[worker] restricted session not started: GitHub Copilot answered permissions "on"')
    expect(t.requests().some((r) => r.method === 'session/prompt')).toBe(false)
  })

  it('refuses a restricted session on a process started for a usual job', async () => {
    const t = await setup({}, false)
    await t.link.initialize()
    await expect(t.link.start({ ...t.params, restricted: true })).rejects.toThrow('GitHub Copilot was not started for a background job, so this one was not started.')
    expect(t.requests().some((r) => r.method === 'session/new')).toBe(false)
  })

  it('stops the job at a tool of its own: nothing after it is shown', async () => {
    const t = await setup({}, true)
    await t.link.initialize()
    await t.link.start(t.params)
    await expect(t.link.prompt('TOOLS')).rejects.toThrow()
    expect(t.fatal).toEqual([STOP])
    expect(t.seen.logs).toContain('[worker] restricted session stopped: a edit tool call (Editing big.txt)')
    expect(t.seen.toolStarts).toEqual([])
    expect(t.text()).toBe('Looking. ')
    expect(t.children[0].killed).toBe(true)
  })

  it.each([
    ['a command first', { strayTool: true }, 'a execute tool call (date)'],
    ['another session', { otherSession: true }, 'an update of another session'],
    ['a permission request for its shell', { askOther: true }, 'a permission request for date'],
    ['a file system request', { askFs: true }, 'a fs/write_text_file request'],
  ])('stops the job for %s', async (_what, opts, logged) => {
    const t = await setup(opts, true)
    await t.link.initialize()
    await t.link.start(t.params)
    await expect(t.link.prompt('TOOLS')).rejects.toThrow()
    expect(t.fatal).toEqual([STOP])
    expect(t.seen.logs).toContain(`[worker] restricted session stopped: ${logged}`)
  })

  it('not restricted: none of these checks', async () => {
    const t = await setup({ strayTool: true, otherSession: true }, false)
    await t.link.initialize()
    await t.link.start(t.params)
    expect(await t.link.prompt('TOOLS')).toBe('end_turn')
    expect(t.fatal).toEqual([])
    expect(t.text()).not.toContain('SUBAGENT')
  })

  it('refuses a Copilot older than the one these limits were found on, before any session', async () => {
    const t = await setup({ agentVersion: '1.0.100' }, true)
    await expect(t.link.initialize()).rejects.toThrow(
      new SentenceError('GitHub Copilot 1.0.100 on this Mac is too old to run background jobs: update GitHub Copilot on this Mac (for example `npm install -g @github/copilot@latest`), then try again.'),
    )
    expect(t.requests().some((r) => r.method === 'session/new')).toBe(false)
    const usual = await setup({ agentVersion: '1.0.100' }, false)
    await expect(usual.link.initialize()).resolves.toEqual({ version: '1.0.100' })
  })
})

describe('copilotDistDir', () => {
  const made = (layout: Record<string, string>) => {
    const root = realpathSync(mkdtempSync(join(tmpdir(), 'la-copilot-dist-')))
    for (const [path, content] of Object.entries(layout)) {
      mkdirSync(dirname(join(root, path)), { recursive: true })
      writeFileSync(join(root, path), content)
    }
    return root
  }
  const pkg = (name: string, version: string) => JSON.stringify({ name, version })
  const cache = (v: string) => `home/Library/Caches/copilot/pkg/darwin-arm64/${v}/package.json`

  it('takes the npm package’s version beside the binary, and only that unpacked copy', () => {
    const r = made({ 'nm/@github/copilot-darwin-arm64/copilot': '', 'nm/@github/copilot-darwin-arm64/package.json': pkg('@github/copilot-darwin-arm64', '1.0.124'), [cache('1.0.124')]: '{}', [cache('1.0.130')]: '{}' })
    const bin = join(r, 'nm/@github/copilot-darwin-arm64/copilot')
    expect(copilotPackageVersion(bin, 'darwin-arm64')).toBe('1.0.124')
    expect(copilotDistDir(bin, join(r, 'home'), 'darwin-arm64')).toBe(join(r, 'home/Library/Caches/copilot/pkg/darwin-arm64/1.0.124'))
    // Its version not unpacked yet: none (never another version's copy).
    const other = made({ 'nm/x/copilot': '', 'nm/x/package.json': pkg('@github/copilot', '1.0.140'), [cache('1.0.124')]: '{}' })
    expect(copilotDistDir(join(other, 'nm/x/copilot'), join(other, 'home'), 'darwin-arm64')).toBeNull()
  })

  it('takes the newest unpacked copy for a binary of another install, and none when there is none', () => {
    const r = made({ 'bin/copilot': '', [cache('1.0.99')]: '{}', [cache('1.0.124')]: '{}', 'home/Library/Caches/copilot/pkg/darwin-arm64/.extracting-1.0.200-1/package.json': '{}' })
    expect(copilotPackageVersion(join(r, 'bin/copilot'))).toBeNull()
    expect(copilotDistDir(join(r, 'bin/copilot'), join(r, 'home'), 'darwin-arm64')).toBe(join(r, 'home/Library/Caches/copilot/pkg/darwin-arm64/1.0.124'))
    expect(copilotDistDir(join(r, 'bin/copilot'), join(r, 'nobody'), 'darwin-arm64')).toBeNull()
  })

  it('takes only the two package names Copilot is installed as, never another with that prefix', () => {
    const at = (name: string) => {
      const r = made({ 'nm/p/copilot': '', 'nm/p/package.json': pkg(name, '1.0.124') })
      return copilotPackageVersion(join(r, 'nm/p/copilot'), 'darwin-arm64')
    }
    expect(at('@github/copilot')).toBe('1.0.124')
    expect(at('@github/copilot-darwin-arm64')).toBe('1.0.124')
    for (const name of ['@github/copilot-evil', '@github/copilot-darwin-x64', '@github/copilotx', '@github/copilot-darwin-arm64-extra', 'copilot']) expect(at(name)).toBeNull()
  })

  it('takes a copy only when it is a folder under the cache, owned by this user', () => {
    const uid = process.getuid!()
    // A link out of the cache: none, even with a package.json there.
    const r = made({ 'bin/copilot': '', 'elsewhere/1.0.124/package.json': '{}', 'home/Library/Caches/copilot/pkg/darwin-arm64/.keep': '' })
    symlinkSync(join(r, 'elsewhere/1.0.124'), join(r, 'home/Library/Caches/copilot/pkg/darwin-arm64/1.0.124'))
    expect(copilotDistDir(join(r, 'bin/copilot'), join(r, 'home'), 'darwin-arm64', uid)).toBeNull()
    // A file, not a folder: none.
    const f = made({ 'bin/copilot': '', 'home/Library/Caches/copilot/pkg/darwin-arm64/1.0.124': '' })
    expect(copilotDistDir(join(f, 'bin/copilot'), join(f, 'home'), 'darwin-arm64', uid)).toBeNull()
    // Someone else's folder: none; ours: taken.
    const o = made({ 'bin/copilot': '', [cache('1.0.124')]: '{}' })
    expect(copilotDistDir(join(o, 'bin/copilot'), join(o, 'home'), 'darwin-arm64', uid + 1)).toBeNull()
    expect(copilotDistDir(join(o, 'bin/copilot'), join(o, 'home'), 'darwin-arm64', uid)).toBe(join(o, 'home/Library/Caches/copilot/pkg/darwin-arm64/1.0.124'))
  })
})
