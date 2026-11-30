/**
 * A share link's video made on this Mac (../share-render-local.ts): the person's own export, uploaded for sharing,
 * and never a server export (Liam, 11-30: "I don't even think we should have a backend export option, it's too
 * heavy"). A computer that can't make the video says why and queues nothing; a refusal for the computer is not
 * retried on the server; a start the app refuses cancels the job. Made-up data.
 */
import { describe, expect, it, vi } from 'vitest'
import { STUDIO_RENDER_VERSION } from '@/lib/studio/engine/render-version'
import { startShareRender } from '../share-render-local'

const project = { id: 'video-1', title: 'Tour', layers: [] } as never
const ready = { available: true, renderVersion: STUDIO_RENDER_VERSION, platform: 'macos', components: {} }

function deps(over: { status?: unknown; request?: (path: string, body?: unknown) => Promise<unknown>; start?: () => Promise<void>; pick?: () => Promise<unknown> } = {}) {
  const request = vi.fn(over.request ?? (async (path: string) => (path.endsWith('/export') ? { job: { id: 'job-1' }, local: { token: 'tok' } } : {})))
  const start = vi.fn(over.start ?? (async () => undefined))
  return {
    request,
    start,
    deps: {
      request: request as never,
      bridge: { status: async () => (over.status ?? ready) as never, start, pickDestination: vi.fn(over.pick ?? (async () => ({ destinationId: 'dest-1', name: 'Tour.mp4' }))) as never },
    },
  }
}

describe('startShareRender', () => {
  it('queues a computer export and starts it with the upload for sharing', async () => {
    const d = deps()
    expect(await startShareRender(project, d.deps)).toEqual({ jobId: 'job-1' })
    expect(d.request).toHaveBeenCalledWith('/api/account/studio/export', { project, where: 'computer', renderVersion: STUDIO_RENDER_VERSION })
    expect(d.start).toHaveBeenCalledWith({ jobId: 'job-1', token: 'tok', destinationId: 'dest-1', upload: true })
  })

  it('a refusal for the computer is said, never retried on our server', async () => {
    const d = deps({ request: async () => { throw Object.assign(new Error('This video has code scenes.'), { code: 'CODE_SCENES' }) } })
    expect(await startShareRender(project, d.deps)).toEqual({ error: 'This video has code scenes.' })
    expect(d.request).toHaveBeenCalledTimes(1)
  })

  it('a computer that is not ready, or a browser, queues nothing', async () => {
    const d = deps({ status: { available: false, reason: 'No encoder.' } })
    expect(await startShareRender(project, d.deps)).toEqual({ error: 'No encoder.' })
    expect(d.request).not.toHaveBeenCalled()
  })

  it('a closed save panel is null, with nothing queued', async () => {
    const d = deps({ pick: async () => null })
    expect(await startShareRender(project, d.deps)).toBeNull()
    expect(d.request).not.toHaveBeenCalled()
  })

  it('an app that refuses to start cancels the job', async () => {
    const d = deps({ start: async () => { throw new Error('busy: Another export is running.') } })
    expect(await startShareRender(project, d.deps)).toEqual({ error: 'Another export is running.' })
    expect(d.request).toHaveBeenCalledWith('/api/account/studio/jobs/job-1/cancel', {})
  })
})
