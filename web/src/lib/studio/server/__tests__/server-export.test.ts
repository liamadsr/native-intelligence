/**
 * Exports on our server switched off (STUDIO_SERVER_EXPORT=off, server-export.ts): a person's export runs on their own
 * computer only. The editor's server export and "Finish on the server" are refused; the agent's export goes to the
 * person's computer when their app is open there (a local export the app offers), and says the app is needed
 * otherwise; the worker's other jobs are untouched. On (empty), everything is as before. Made-up people and videos.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('@/lib/work/recorder', () => ({ startWork: async () => ({ inert: true, finish: async () => undefined, fail: async () => undefined }) }))
vi.mock('@/lib/work/agent-run-mirror', () => ({ resolveMemberId: async () => 'member-ava' }))

import { createBlankVideo } from '../blank'
import { queueJob } from '../jobs'
import { localToken, moveToServer, waitingAgentExports } from '../local-jobs'
import { agentExport, APP_ONLINE_MS, CODE_SCENES_REFUSAL_LOCAL, NEEDS_APP_REFUSAL, personAppOnline, RENDER_VERSION_REFUSAL_LOCAL, startExport } from '../media'
import { SERVER_EXPORT_OFF, serverExportOn } from '../server-export'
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
const off = () => vi.stubEnv('STUDIO_SERVER_EXPORT', 'off')
const appOpen = (msAgo = 10_000) => env.tables.user_device!.push({ id: 'd1', user_id: AVA, removed_at: null, last_seen_at: seen(msAgo) })

describe('the setting', () => {
  it('is on unless it says off', () => {
    expect(serverExportOn({})).toBe(true)
    expect(serverExportOn({ STUDIO_SERVER_EXPORT: '' })).toBe(true)
    expect(serverExportOn({ STUDIO_SERVER_EXPORT: 'on' })).toBe(true)
    expect(serverExportOn({ STUDIO_SERVER_EXPORT: 'off' })).toBe(false)
    expect(serverExportOn({ STUDIO_SERVER_EXPORT: ' OFF ' })).toBe(false)
  })

  it('reaches the editor through bootstrap', async () => {
    expect((await bootstrap(env.ctx)).capabilities.serverExport).toBe(true)
    off()
    expect((await bootstrap(env.ctx)).capabilities.serverExport).toBe(false)
  })

  it('counts an app as open on the local agent’s own window', () => {
    expect(APP_ONLINE_MS).toBe(ONLINE_WINDOW_MS)
  })
})

describe('the editor with exports on our server off', () => {
  it('refuses a server export and queues nothing; an export on this computer goes on as before', async () => {
    off()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(startExport(env.ctx, video)).rejects.toMatchObject({ status: 409, code: 'SERVER_EXPORT_OFF', message: SERVER_EXPORT_OFF })
    expect(rows().filter((j) => j.kind === 'export')).toHaveLength(0)
    const local = await startExport(env.ctx, video, { where: 'computer', renderVersion: STUDIO_RENDER_VERSION })
    expect(local.local?.token).toBeTruthy()
    expect(rows().map((j) => j.kind)).toEqual(['local-export'])
  })

  it('says what fixes a refusal for this computer, never the server', async () => {
    off()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(startExport(env.ctx, video, { where: 'computer', renderVersion: '1999-01-01.1' })).rejects.toMatchObject({ code: 'RENDER_VERSION', message: RENDER_VERSION_REFUSAL_LOCAL })
    expect(RENDER_VERSION_REFUSAL_LOCAL).not.toMatch(/instead/)
    expect(CODE_SCENES_REFUSAL_LOCAL).not.toMatch(/exported on our server/)
  })

  it('refuses "Finish on the server", leaving the export on this computer', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    const { job } = await startExport(env.ctx, video, { where: 'computer', renderVersion: STUDIO_RENDER_VERSION })
    off()
    await expect(moveToServer(env.ctx, job.id)).rejects.toMatchObject({ code: 'SERVER_EXPORT_OFF' })
    expect(rows().find((j) => j.id === job.id)).toMatchObject({ kind: 'local-export', status: 'queued' })
  })

  it('leaves the worker’s other jobs alone', async () => {
    off()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(queueJob(env.ctx, 'stills', { project: video, times: [0], scale: 0.5 })).resolves.toBeTruthy()
  })
})

describe('the agent’s export', () => {
  it('on: rendered on the server, as before, app or not', async () => {
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    const { row, where } = await agentExport(env.ctx, video)
    expect(where).toBe('server')
    expect(row.kind).toBe('export')
  })

  it('off, the app open: queued for the person’s computer, offered there, and taken with the editor’s own token', async () => {
    off()
    appOpen()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    const { row, where } = await agentExport(env.ctx, video)
    expect(where).toBe('computer')
    expect(rows().find((j) => j.id === row.id)).toMatchObject({ kind: 'local-export', status: 'queued', created_by: AVA, input: { source: 'agent', renderVersion: STUDIO_RENDER_VERSION } })
    const { exports } = await waitingAgentExports(env.ctx)
    expect(exports).toEqual([expect.objectContaining({ jobId: row.id, title: 'Spring launch' })])
    await expect(localToken(env.ctx, row.id)).resolves.toMatchObject({ token: expect.any(String) })
  })

  it('off, no app open (never seen, or seen too long ago): NEEDS_APP, nothing queued', async () => {
    off()
    const video = await createBlankVideo(env.ctx, { title: 'Spring launch', seconds: 2, fps: 30 })
    await expect(agentExport(env.ctx, video)).rejects.toMatchObject({ status: 409, code: 'NEEDS_APP', message: NEEDS_APP_REFUSAL })
    appOpen(APP_ONLINE_MS + 60_000)
    expect(await personAppOnline(env.ctx)).toBe(false)
    await expect(agentExport(env.ctx, video)).rejects.toMatchObject({ code: 'NEEDS_APP' })
    expect(rows()).toHaveLength(0)
  })

  it('the waiting list holds only the agent’s, untaken, in time, of this person', async () => {
    off()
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
