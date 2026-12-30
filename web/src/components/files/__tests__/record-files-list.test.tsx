// @vitest-environment jsdom
/**
 * A deal's or a row's files (../record-files-list.tsx): a line when it has
 * none; no Source column (a project's says which capture a file came from); each listed by name and size; a document downloaded through a signed
 * URL that asks storage for an attachment download (never opened in place);
 * an image opened in the app's viewer. Fetch and storage are stubbed; names
 * are made up.
 */
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const hoisted = vi.hoisted(() => ({
  signed: vi.fn(async (path: string, _ttl: number, opts?: { download?: string }) => ({ data: { signedUrl: `https://sb.example/${path}${opts?.download ? `?download=${opts.download}` : ''}` } })),
  download: vi.fn(async () => 'saved'),
}))
vi.mock('@/lib/toast', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn() }) }))
vi.mock('@/lib/supabase/client', () => ({ createClient: () => ({ storage: { from: () => ({ createSignedUrl: hoisted.signed }) } }) }))
vi.mock('@/lib/download', () => ({ downloadFile: hoisted.download }))

const { RecordFilesList } = await import('../record-files-list')

const ROW = '77777777-7777-4777-8777-777777777777'
const attachment = (id: string, file_name: string, file_category: string, extra: Record<string, unknown> = {}) => ({
  id,
  file_name,
  file_category,
  file_size_bytes: 2048,
  mime_type: file_category === 'image' ? 'image/png' : 'application/pdf',
  file_extension: file_name.split('.').pop(),
  storage_path: `forms/ws-1/form-1/${id}.${file_name.split('.').pop()}`,
  thumbnail_path: null,
  note_id: null,
  action_id: null,
  project_id: null,
  data_row_id: ROW,
  from_form: true,
  created_at: '2026-11-15T10:00:00Z',
  ...extra,
})

let answer: unknown[]
let container: HTMLDivElement
let root: Root
beforeEach(() => {
  answer = []
  hoisted.signed.mockClear()
  hoisted.download.mockClear()
  vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ attachments: answer }), { status: 200, headers: { 'Content-Type': 'application/json' } })))
  container = document.createElement('div')
  document.body.appendChild(container)
  root = createRoot(container)
})
afterEach(() => {
  act(() => root.unmount())
  container.remove()
  vi.unstubAllGlobals()
})

const flush = async () => {
  for (let i = 0; i < 6; i++) await act(async () => new Promise((r) => setTimeout(r, 0)))
}
const button = (text: string) => [...container.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)
const parent = { rowId: ROW }
const render = async (readOnly = false) => {
  await act(async () => root.render(<RecordFilesList parent={parent} noun="deal" readOnly={readOnly} />))
  await flush()
}

describe('a row’s files', () => {
  it('says there are none, offers Upload, and asks for this row’s alone', async () => {
    await render()
    expect(container.textContent).toContain('No files in this deal')
    expect(button('Upload')).toBeDefined()
    expect(vi.mocked(fetch).mock.calls[0][0]).toBe(`/api/account/attachments?data_row_id=${ROW}`)
  })

  it('lists each by name and size, without a Source; a delete asks first', async () => {
    answer = [attachment('a1', 'rug.png', 'image'), attachment('a2', 'quote.pdf', 'document')]
    await render()
    const rows = [...container.querySelectorAll('[data-record-file]')].map((li) => li.textContent)
    expect(rows[0]).toMatch(/^rug\.png2\.0 KB/)
    expect(rows[1]).toMatch(/^quote\.pdf2\.0 KB/)
    expect(container.textContent).not.toContain('Source')
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Delete quote.pdf"]')!.click())
    await flush()
    expect(document.querySelector('[role="alertdialog"], [role="dialog"]')).not.toBeNull()
    expect(vi.mocked(fetch).mock.calls.some(([, init]) => init?.method === 'DELETE')).toBe(false)
  })

  it('offers no upload and no delete to someone who can only look', async () => {
    answer = [attachment('a2', 'quote.pdf', 'document')]
    await render(true)
    expect(button('Upload')).toBeUndefined()
    expect(container.querySelector('[aria-label^="Delete"]')).toBeNull()
    expect(container.querySelector('[aria-label="Download quote.pdf"]')).not.toBeNull()
  })

  it('a document is downloaded, its signed URL asking for an attachment download', async () => {
    answer = [attachment('a2', 'quote.pdf', 'document')]
    await render()
    await act(async () => container.querySelector<HTMLButtonElement>('[aria-label="Download quote.pdf"]')!.click())
    await flush()
    expect(hoisted.signed).toHaveBeenCalledWith('forms/ws-1/form-1/a2.pdf', 60, { download: 'quote.pdf' })
    expect(hoisted.download).toHaveBeenCalledWith('https://sb.example/forms/ws-1/form-1/a2.pdf?download=quote.pdf', 'quote.pdf')
  })

  it('an image opens in the viewer', async () => {
    answer = [attachment('a1', 'rug.png', 'image')]
    await render()
    await act(async () => container.querySelector<HTMLButtonElement>('[data-record-file="a1"] button')!.click())
    await flush()
    expect(document.body.querySelector('img[alt="rug.png"]:not([data-record-file] img)')).not.toBeNull()
    expect(hoisted.download).not.toHaveBeenCalled()
  })
})
