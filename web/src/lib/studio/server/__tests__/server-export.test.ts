/**
 * A person's export never runs on our server (server-export.ts): there is no switch. The editor's server export is
 * refused and "Finish on the server" is gone; the agent's export goes to the person's computer when their app is open
 * there (a local export the app offers), and says the app is needed otherwise; the worker's other jobs are untouched.
 * A STUDIO_SERVER_EXPORT left in a server's settings changes nothing. Made-up people and videos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/work/recorder', () => ({ startWork: async () => ({ inert: true, finish: async () => undefined, fail: async () => undefined }) }))
vi.mock('@/lib/work/agent-run-mirror', () => ({ resolveMemberId: async () => 'member-ava' }))

import { createBlankVideo } from '../blank'
import { queueJob } from '../jobs'
import { localToken, waitingAgentExports } from '../local-jobs'
import { agentExport, APP_ONLINE_MS, CODE_SCENES_REFUSAL, NEEDS_APP_REFUSAL, personAppOnline, RENDER_VERSION_REFUSAL, startExport } from '../media'
import { mediaRoutes } from '../routes/media'
import { SERVER_EXPORT_OFF } from '../server-export'
import { bootstrap } from '../videos'
import { STUDIO_RENDER_VERSION } from '../../engine/render-version'
import { ONLINE_WINDOW_MS } from '@/lib/local-agent/store'
import { AVA, fakeContext, WS } from './fake'

const SECRET_ENV = 'LOCAL_AGENT_TOKEN_SECRET'
let env: ReturnType<typeof fakeContext>
const rows = () => env.tables.studio_job ?? []
const seen = (msAgo: number) => new Date(Date.now() - msAgo).toISOString()

beforeEach(() => {
  vi.stubEnv(SECRET_ENV, 'made-up-local-export-secret-0123456789')
  env = fakeContext({ member: [{ id: 'm-ava', workspace_id: WS, user_id: AVA, role: 'member' }], user_device: [] })
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
})
afterEach(() => { vi.unstubAllEnvs() })
const appOpen = (msAgo = 10_000) => env.tables.user_device!.push({ id: 'd1', user_id: AVA, removed_at: null, last_seen_at: seen(msAgo) })

describe('no switch', () => {
  it('the editor is told nothing about our server: bootstrap has no such capability', async () => {
    expect((await bootstrap(env.ctx)).capabilities).not.toHaveProperty('serverExport')
  })

  it('an old setting left on the server changes nothing', async () => {
    vi.stubEnv('STUDIO_SERVER_EXPORT', '')
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(startExport(env.ctx, video)).rejects.toMatchObject({ code: 'SERVER_EXPORT_OFF' })
    await expect(agentExport(env.ctx, video)).rejects.toMatchObject({ code: 'NEEDS_APP' })
    expect(rows()).toHaveLength(0)
  })

  it('"Finish on the server" is gone', () => {
    expect(mediaRoutes.map((r) => r.pattern).filter((p) => /to-server/.test(p))).toEqual([])
  })

  it('counts an app as open on the local agent’s own window', () => {
    expect(APP_ONLINE_MS).toBe(ONLINE_WINDOW_MS)
  })
})

describe('the editor', () => {
  it('refuses a server export and queues nothing; an export on this computer goes on', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(startExport(env.ctx, video)).rejects.toMatchObject({ status: 409, code: 'SERVER_EXPORT_OFF', message: SERVER_EXPORT_OFF })
    expect(rows().filter((j) => j.kind === 'export')).toHaveLength(0)
    const local = await startExport(env.ctx, video, { where: 'computer', renderVersion: STUDIO_RENDER_VERSION })
    expect(local.local?.token).toBeTruthy()
    expect(rows().map((j) => j.kind)).toEqual(['local-export'])
  })

  it('says what fixes a refusal for this computer, never the server', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(startExport(env.ctx, video, { where: 'computer', renderVersion: '1999-01-01.1' })).rejects.toMatchObject({ code: 'RENDER_VERSION', message: RENDER_VERSION_REFUSAL })
    for (const sentence of [RENDER_VERSION_REFUSAL, CODE_SCENES_REFUSAL, NEEDS_APP_REFUSAL]) {
      expect(sentence).not.toMatch(/instead/)
      expect(sentence).not.toMatch(/our server/)
    }
    expect(rows()).toHaveLength(0)
  })

  it('leaves the worker’s other jobs alone', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(queueJob(env.ctx, 'stills', { project: video, times: [0], scale: 0.5 })).resolves.toBeTruthy()
  })
})

describe('the agent’s export', () => {
  it('the app open: queued for the person’s computer, offered there, and taken with the editor’s own token', async () => {
    appOpen()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    const { row, where } = await agentExport(env.ctx, video)
    expect(where).toBe('computer')
    expect(rows().find((j) => j.id === row.id)).toMatchObject({ kind: 'local-export', status: 'queued', created_by: AVA, input: { source: 'agent', renderVersion: STUDIO_RENDER_VERSION } })
    const { exports } = await waitingAgentExports(env.ctx)
    expect(exports).toEqual([expect.objectContaining({ jobId: row.id, title: 'Spring launch' })])
    await expect(localToken(env.ctx, row.id)).resolves.toMatchObject({ token: expect.any(String) })
  })

  it('no app open (never seen, or seen too long ago): NEEDS_APP, nothing queued, never the server', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(agentExport(env.ctx, video)).rejects.toMatchObject({ status: 409, code: 'NEEDS_APP', message: NEEDS_APP_REFUSAL })
    appOpen(APP_ONLINE_MS + 60_000)
    expect(await personAppOnline(env.ctx)).toBe(false)
    await expect(agentExport(env.ctx, video)).rejects.toMatchObject({ code: 'NEEDS_APP' })
    expect(rows()).toHaveLength(0)
  })

  it('the waiting list holds only the agent’s, untaken, in time, of this person', async () => {
    appOpen()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await startExport(env.ctx, video, { where: 'computer', renderVersion: STUDIO_RENDER_VERSION })
    const { row } = await agentExport(env.ctx, video)
    expect((await waitingAgentExports(env.ctx)).exports.map((e) => e.jobId)).toEqual([row.id])
    // Past the time to take it: no longer offered.
    const queuedAt = Date.parse(String(rows().find((j) => j.id === row.id)!.updated_at))
    expect((await waitingAgentExports(env.ctx, queuedAt + 16 * 60_000)).exports).toEqual([])
    expect((await waitingAgentExports(env.ctx, queuedAt + 14 * 60_000)).exports).toHaveLength(1)
    // Taken (an attempt), or stopped: no longer offered.
    rows().find((j) => j.id === row.id)!.attempts = 1
    expect((await waitingAgentExports(env.ctx)).exports).toEqual([])
  })
})
