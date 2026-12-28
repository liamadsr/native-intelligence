// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { GET } from '../route'

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
  delete (window as { __TAURI__?: unknown }).__TAURI__
})

/** The card's page, run against a stand-in for the desktop app. */
async function open(isAutoRecord: boolean) {
  vi.useFakeTimers()
  const invoke = vi.fn(async (cmd: string, _args?: unknown): Promise<unknown> => {
    if (cmd === 'get_cached_calendar_events') return []
    if (cmd === 'get_meeting_detection_state') {
      return { state: 'detected', isAutoRecord, detectedApp: { displayName: 'Zoom', bundleId: 'us.zoom.xos' } }
    }
    return false
  })
  Object.assign(window, { __TAURI__: { core: { invoke }, event: { listen: async () => () => {} } } })
  const page = new DOMParser().parseFromString(await (await GET()).text(), 'text/html')
  const script = page.body.querySelector('script')!
  script.remove()
  document.body.innerHTML = page.body.innerHTML
  new Function(script.textContent!)()
  await vi.advanceTimersByTimeAsync(0)
  const started = () => invoke.mock.calls.filter(([cmd]) => cmd === 'request_capture_from_hud').length
  return { invoke, started }
}

it('reminds the person on the card, in a window tall enough for it, and one click still starts', async () => {
  const { invoke, started } = await open(false)
  expect(document.querySelector('.reminder')?.textContent).toBe('Make sure everyone knows, and is okay with it.')
  const size = invoke.mock.calls.find(([cmd]) => cmd === 'resize_meeting_hud')?.[1] as { height: number }
  expect(size.height).toBeGreaterThan(86)

  document.getElementById('captureBtn')!.click()
  expect(started()).toBe(1)
})

it('auto-record still starts by itself after ten seconds', async () => {
  const { started } = await open(true)
  await vi.advanceTimersByTimeAsync(9_000)
  expect(started()).toBe(0)
  await vi.advanceTimersByTimeAsync(1_500)
  expect(started()).toBe(1)
})
