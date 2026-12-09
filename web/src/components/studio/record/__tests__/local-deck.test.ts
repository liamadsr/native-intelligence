// @vitest-environment node
// A slide deck opened from this computer: a PDF read and drawn here, named by its bytes as the Studio's import names it.
import { createHash } from 'node:crypto'
import { describe, expect, it, vi } from 'vitest'
import { MOST_PAGES, PICTURE_WIDTH, deckTitle, localDeckRefusal, readLocalDeck, type PageLike, type PdfLike } from '../local-deck'

const pdfBytes = new TextEncoder().encode('%PDF-1.7\n% a made-up deck\n')
const file = (bytes: Uint8Array<ArrayBuffer>, name = 'Launch plan.pdf') => new File([bytes], name, { type: 'application/pdf' })
const fakePdf = (pages: number) => {
  const cleaned: number[] = []
  const pdf: PdfLike & { destroyed: boolean } = {
    numPages: pages, destroyed: false,
    getPage: async (n) => ({ getViewport: () => ({ width: 1, height: 1 }), render: () => ({ promise: Promise.resolve() }), cleanup: () => { cleaned.push(n) }, n } as PageLike & { n: number }),
    destroy() { pdf.destroyed = true },
  }
  return { pdf, cleaned }
}

describe('localDeckRefusal', () => {
  it('takes a PDF and says what to do with anything else', () => {
    expect(localDeckRefusal('Deck.pdf', 1_000)).toBeNull()
    expect(localDeckRefusal('DECK.PDF', 1_000)).toBeNull()
    expect(localDeckRefusal('Deck.key', 1_000)).toMatch(/Export it as PDF from Keynote/)
    expect(localDeckRefusal('Deck.pptx', 1_000)).toMatch(/Save the PowerPoint deck as PDF first, or import it/)
    expect(localDeckRefusal('Deck.odp', 1_000)).toMatch(/import it/)
    expect(localDeckRefusal('notes.txt', 1_000)).toBe('Open a PDF here.')
    expect(localDeckRefusal('Deck.pdf', 0)).toMatch(/empty/)
    expect(localDeckRefusal('Deck.pdf', 600 * 1024 ** 2)).toMatch(/500 MB/)
  })
})

describe('deckTitle', () => {
  it('names a deck as the import does', () => {
    expect(deckTitle('Launch plan.pdf')).toBe('Launch plan')
    expect(deckTitle('.pdf')).toBe('Slides')
    expect(deckTitle(`${'x'.repeat(300)}.pdf`)).toHaveLength(200)
  })
})

describe('readLocalDeck', () => {
  it('names the deck by its sha256 (the import’s id) and draws every page in order', async () => {
    const { pdf, cleaned } = fakePdf(3)
    const progress: [number, number][] = []
    const widths: number[] = []
    const read = await readLocalDeck(file(pdfBytes), {
      open: async () => pdf,
      draw: async (page, width) => { widths.push(width); return `data:image/jpeg;base64,${(page as PageLike & { n: number }).n}` },
      onProgress: (done, total) => progress.push([done, total]),
    })
    expect(read).toEqual({ deckId: createHash('sha256').update(pdfBytes).digest('hex'), name: 'Launch plan', pictures: ['data:image/jpeg;base64,1', 'data:image/jpeg;base64,2', 'data:image/jpeg;base64,3'] })
    expect(widths).toEqual([PICTURE_WIDTH, PICTURE_WIDTH, PICTURE_WIDTH])
    expect(progress).toEqual([[0, 3], [1, 3], [2, 3], [3, 3]])
    expect(cleaned).toEqual([1, 2, 3])
    expect(pdf.destroyed).toBe(true)
  })

  it('turns away what is not a PDF before reading it, and a PDF it cannot use', async () => {
    const open = vi.fn()
    await expect(readLocalDeck(file(pdfBytes, 'Deck.pptx'), { open })).rejects.toThrow(/Save the PowerPoint deck as PDF/)
    await expect(readLocalDeck(file(new TextEncoder().encode('not a pdf at all'), 'Deck.pdf'), { open })).rejects.toThrow('That file is not a readable PDF.')
    expect(open).not.toHaveBeenCalled()
    await expect(readLocalDeck(file(pdfBytes), { open: async () => { throw new Error('bad xref') } })).rejects.toThrow('That PDF could not be read.')
    const empty = fakePdf(0)
    await expect(readLocalDeck(file(pdfBytes), { open: async () => empty.pdf, draw: async () => '' })).rejects.toThrow('That PDF has no pages.')
    expect(empty.pdf.destroyed).toBe(true)
    await expect(readLocalDeck(file(pdfBytes), { open: async () => fakePdf(MOST_PAGES + 1).pdf, draw: async () => '' })).rejects.toThrow(/limited to 500/)
  })
})
