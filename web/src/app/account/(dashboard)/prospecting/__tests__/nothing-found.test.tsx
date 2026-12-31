// @vitest-environment jsdom
/** A search that found nothing: two wider ones with their price, and two ways that cost nothing. */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest'
import { act, type ComponentProps } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import type { WiderSearch } from '@/lib/prospecting/press-view'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

import { NothingFound } from '../nothing-found'

const WIDER: WiderSearch[] = [
  { title: 'Any hotels in Red Hook', why: 'Leaves out “200 rooms”', text: 'Hotels in Red Hook', place: 'Red Hook' },
  { title: 'Hotels with 200 rooms, outside Red Hook too', why: 'Looks further away', text: 'Hotels with 200 rooms', place: null },
]
const onSearch = vi.fn()
const onChange = vi.fn()
const onAdd = vi.fn()

let container: HTMLDivElement
let root: Root
beforeEach(() => {
  for (const fn of [onSearch, onChange, onAdd]) fn.mockReset()
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
})

function show(props: Partial<ComponentProps<typeof NothingFound>> = {}) {
  act(() =>
    root.render(
      <NothingFound
        noun={{ one: 'hotel', many: 'hotels' }}
        line="I searched 8 ways. It cost $0.24."
        wider={WIDER}
        cost={0.75}
        busy={false}
        onSearch={onSearch}
        onChange={onChange}
        onAdd={onAdd}
        {...props}
      />,
    ),
  )
}
const buttons = () => Array.from(container.querySelectorAll('button'))

describe('NothingFound', () => {
  it('says what was not found and what looking cost', () => {
    show()
    expect(container.querySelector('h2')!.textContent).toBe('No hotels fit all of that')
    expect(container.textContent).toContain('I searched 8 ways. It cost $0.24.')
  })

  it('offers the wider searches with a price, and the free ways without one', () => {
    show()
    expect(buttons().map((b) => b.textContent)).toEqual([
      'Any hotels in Red HookAbout $0.75',
      'Hotels with 200 rooms, outside Red Hook tooAbout $0.75',
      'Change who to look for',
      'Add a hotel by its website',
    ])
  })

  it('starts the one that was pressed', () => {
    show()
    act(() => buttons()[1].click())
    expect(onSearch).toHaveBeenCalledTimes(1)
    expect(onSearch).toHaveBeenCalledWith(WIDER[1])
    act(() => buttons()[2].click())
    act(() => buttons()[3].click())
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(onAdd).toHaveBeenCalledTimes(1)
  })

  it('says so where searches cost nothing', () => {
    show({ cost: null })
    expect(buttons()[0].textContent).toBe('Any hotels in Red HookNo charge')
    expect(container.textContent).not.toContain('About $')
  })

  it('closes only the searches when none can start: the free ways stay', () => {
    show({ off: true })
    expect(buttons().map((b) => b.disabled)).toEqual([true, true, false, false])
  })

  it('takes no second press while one is starting', () => {
    show({ busy: true })
    expect(buttons().every((b) => b.disabled)).toBe(true)
  })

  it('gets its article right', () => {
    show({ noun: { one: 'architect', many: 'architects' } })
    expect(buttons()[3].textContent).toBe('Add an architect by its website')
  })
})
