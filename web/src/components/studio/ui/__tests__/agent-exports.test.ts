// @vitest-environment jsdom
/**
 * The agent's exports waiting for this computer (../agent-exports.ts), with exports on our server off: offered once,
 * withdrawn when the server stops listing them; run here (the download first when needed, the save panel, a token,
 * the app's start with uploading on); stopped when this computer can't, or when starting fails; left waiting when
 * the panel is closed. The app is stubbed; made-up titles.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { STUDIO_RENDER_VERSION } from '@/lib/studio/engine/render-version'
import { declineAgentExport, newOffers, runAgentExport, waitingOf, type AgentExportDeps, type WaitingExport } from '../agent-exports'
import { destinationOf } from '../local-export'

const JOB = 'bbbbbbbb-1111-4222-8333-444444444444'
const item: WaitingExport = { jobId: JOB, title: 'Spring launch', videoId: null, queuedAt: '2026-11-30T10:00:00Z', takeBy: '2026-11-30T10:15:00Z' }
const ready = { available: true, platform: 'macos', arch: 'arm64', components: { runtime: 'ready', chrome: 'ready', ffmpeg: 'ready' }, downloadBytes: 0, renderVersion: STUDIO_RENDER_VERSION }

let deps: AgentExportDeps & { request: ReturnType<typeof vi.fn> }
beforeEach(() => {
  localStorage.clear()
  deps = {
    request: vi.fn(async (path: string) => (path.endsWith('/local-token') ? { token: 'made-up-token' } : {})) as never,
    bridge: { status: vi.fn(async () => ready) as never, start: vi.fn(async () => undefined), prepare: vi.fn(async () => undefined) },
    pick: vi.fn(async (name: string) => ({ destinationId: 'd1', name })),
  }
})
const paths = () => deps.request.mock.calls.map((c) => c[0])

describe('what is offered', () => {
  it('reads only well-formed entries', () => {
    expect(waitingOf({ exports: [item, { jobId: 3 }, null] })).toEqual([item])
    expect(waitingOf(null)).toEqual([])
  })

  it('offers each once, and withdraws what the server stopped listing', () => {
    const offered = new Set<string>()
    expect(newOffers([item], offered)).toEqual({ offer: [item], withdraw: [] })
    expect(newOffers([item], offered)).toEqual({ offer: [], withdraw: [] })
    expect(newOffers([], offered)).toEqual({ offer: [], withdraw: [JOB] })
    expect(offered.size).toBe(0)
  })
})

describe('Save on this computer', () => {
  it('asks where, takes a token and starts it here with uploading on', async () => {
    expect(await runAgentExport(item, deps)).toEqual({ kind: 'started', name: 'Spring launch.mp4' })
    expect(deps.pick).toHaveBeenCalledWith('Spring launch.mp4')
    expect(paths()).toEqual([`/api/account/studio/jobs/${JOB}/local-token`])
    expect(deps.bridge.start).toHaveBeenCalledWith({ jobId: JOB, token: 'made-up-token', destinationId: 'd1', upload: true })
    expect(deps.bridge.prepare).not.toHaveBeenCalled()
    expect(destinationOf(JOB)).toEqual({ destinationId: 'd1', name: 'Spring launch.mp4' })
  })

  it('downloads what this computer needs first, once a place is chosen', async () => {
    deps.bridge.status = vi.fn(async () => ({ ...ready, components: { ...ready.components, ffmpeg: 'missing' }, downloadBytes: 9_000_000 })) as never
    expect((await runAgentExport(item, deps)).kind).toBe('started')
    expect(deps.bridge.prepare).toHaveBeenCalledOnce()
  })

  it('a closed panel leaves it waiting: no token, nothing stopped', async () => {
    deps.pick = vi.fn(async () => null)
    expect(await runAgentExport(item, deps)).toEqual({ kind: 'closed' })
    expect(paths()).toEqual([])
  })

  it('a computer that can’t export stops it, saying what fixes it, never the server', async () => {
    deps.bridge.status = vi.fn(async () => ({ ...ready, available: false, reason: 'FFmpeg is not available for this version yet, so this video exports on our server.' })) as never
    const outcome = await runAgentExport(item, deps)
    expect(outcome).toEqual({ kind: 'failed', message: 'FFmpeg is not available for this version yet.' })
    expect(paths()).toEqual([`/api/account/studio/jobs/${JOB}/cancel`])
    expect(deps.pick).not.toHaveBeenCalled()
  })

  it('an app older than the computer export: update the app', async () => {
    deps.bridge.status = vi.fn(async () => { throw new Error('Command studio_local_status not found') }) as never
    const outcome = await runAgentExport(item, deps)
    expect(outcome.kind === 'failed' && outcome.message).toMatch(/Update the app to export/)
  })

  it('a start the app refuses stops it, with the app’s sentence', async () => {
    deps.bridge.start = vi.fn(async () => { throw new Error('busy: An export is already running on this computer.') })
    expect(await runAgentExport(item, deps)).toEqual({ kind: 'failed', message: 'An export is already running on this computer.' })
    expect(paths()).toContain(`/api/account/studio/jobs/${JOB}/cancel`)
  })

  it('Not now stops it; a failed stop is left to the server’s time limit', async () => {
    await declineAgentExport(JOB, deps.request)
    expect(paths()).toEqual([`/api/account/studio/jobs/${JOB}/cancel`])
    await expect(declineAgentExport(JOB, vi.fn(async () => { throw new Error('offline') }) as never)).resolves.toBeUndefined()
  })
})
