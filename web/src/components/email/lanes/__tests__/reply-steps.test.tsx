// @vitest-environment jsdom
import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { StepResults } from '../reply-steps'

type Props = Parameters<typeof StepResults>[0]
const step = (status: string) => ({ id: 's1', status, title: 'Book the call', detail: 'Wed', done: 'Booked', problem: 'Try later.' })
const props = (status: string) => ({ going: [], model: { settled: [step(status)], trying: null, retry: vi.fn(), leave: vi.fn() } }) as unknown as Props

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true
const mount = () => {
  const root = createRoot(document.body.appendChild(document.createElement('div')))
  return (status: string) => act(() => root.render(<StepResults {...props(status)} />))
}

describe('StepResults', () => {
  const before = Element.prototype.scrollIntoView
  const seen = vi.fn()
  beforeEach(() => { seen.mockReset(); Element.prototype.scrollIntoView = seen })
  afterEach(() => { Element.prototype.scrollIntoView = before })

  it('brings a step that goes wrong while the person waits into view, once', () => {
    const show = mount()
    show('running')
    expect(seen).not.toHaveBeenCalled()
    show('failed')
    show('failed')
    expect(seen).toHaveBeenCalledTimes(1)
  })

  it('leaves the page where it is for one that is done, or that had failed before the email was opened', () => {
    const show = mount()
    show('running')
    show('done')
    mount()('failed')
    expect(seen).not.toHaveBeenCalled()
  })
})
