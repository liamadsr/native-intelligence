// A slide deck opened from this computer (Finder on a Mac, File Explorer on Windows, or a browser's file picker): a
// PDF read and drawn right here, one picture per page, so it can be presented at once, with nothing sent anywhere
// first. Its id is the file's sha256, the id the Studio's import gives the same file (studio-worker/src/jobs/slides.ts),
// so the take can name it before the Studio has it: the deck is saved to the Studio's library behind the take, for
// the video to show its pages (RecordDialog's useDecks). PDF only: a PowerPoint deck needs converting, which the
// import does. No UI here.

/** How wide each page is drawn: plenty for the Record dialog and the floating control, small enough to hand over. */
export const PICTURE_WIDTH = 960
/** The most pages a deck has (the import's limit). */
export const MOST_PAGES = 500
/** The largest deck the import takes (media.ts MAX_DECK_BYTES). */
export const MOST_BYTES = 500 * 1024 ** 2

/** A deck read on this computer: its id, its name and one picture (a data URL) per page, in order. */
export type LocalDeckRead = { deckId: string; name: string; pictures: string[] }

/** The pages of a PDF, as pdf.js gives them (the part of it used here). */
export type PdfLike = { numPages: number; getPage(n: number): Promise<PageLike>; destroy?(): Promise<void> | void }
export type PageLike = {
  getViewport(options: { scale: number }): { width: number; height: number }
  render(options: { canvasContext: CanvasRenderingContext2D; canvas: HTMLCanvasElement; viewport: { width: number; height: number } }): { promise: Promise<void> }
  cleanup(): void
}

/** Why a file can't be opened here (null: it can). Pure. */
export function localDeckRefusal(name: string, bytes: number): string | null {
  if (/\.key$/i.test(name)) return 'Keynote decks can’t be read here. Export it as PDF from Keynote (File › Export To › PDF) and open that.';
  if (/\.(pptx?|odp)$/i.test(name)) return 'Open a PDF here. Save the PowerPoint deck as PDF first, or import it as it is.';
  if (!/\.pdf$/i.test(name)) return 'Open a PDF here.';
  if (bytes < 5) return 'That file is empty.';
  if (bytes > MOST_BYTES) return 'Slide decks can be at most 500 MB.';
  return null;
}

/** The deck's name, as the import names it: the file's, without its extension. Pure. */
export const deckTitle = (fileName: string) => fileName.replace(/\.[^.]+$/, '').slice(0, 200) || 'Slides';

/** A hash as lower-case hex. Pure. */
export const hex = (digest: ArrayBuffer) => [...new Uint8Array(digest)].map(b => b.toString(16).padStart(2, '0')).join('');

/** pdf.js, loaded when a deck is first opened (it is large), reading a PDF on this page's thread. */
async function openPdf(bytes: Uint8Array): Promise<PdfLike> {
  const { getDocumentProxy } = await import('unpdf');
  return await getDocumentProxy(bytes) as unknown as PdfLike;
}

/** One page drawn `width` pixels wide, as a JPEG data URL (slides are pictures and text: small, and plenty sharp). */
async function drawPage(page: PageLike, width: number): Promise<string> {
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: width / base.width });
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(viewport.width);
  canvas.height = Math.round(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('This app could not draw the slides.');
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({ canvasContext: context, canvas, viewport }).promise;
  const picture = canvas.toDataURL('image/jpeg', 0.82);
  canvas.width = canvas.height = 0;
  return picture;
}

/**
 * Read a PDF on this computer: its id, name and every page drawn. `onProgress` hears each page drawn. Throws what is
 * wrong with the file in words for the person. `open` and `draw` are pdf.js and the canvas (tests stand in for them).
 */
export async function readLocalDeck(file: File, options: {
  onProgress?: (done: number, total: number) => void
  signal?: AbortSignal
  open?: (bytes: Uint8Array) => Promise<PdfLike>
  draw?: (page: PageLike, width: number) => Promise<string>
} = {}): Promise<LocalDeckRead> {
  const refusal = localDeckRefusal(file.name, file.size);
  if (refusal) throw new Error(refusal);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (String.fromCharCode(...bytes.subarray(0, 5)) !== '%PDF-') throw new Error('That file is not a readable PDF.');
  // The id first: pdf.js may take the bytes over.
  const deckId = hex(await crypto.subtle.digest('SHA-256', bytes));
  let pdf: PdfLike;
  try { pdf = await (options.open ?? openPdf)(bytes.slice()); }
  catch { throw new Error('That PDF could not be read.'); }
  try {
    const total = pdf.numPages;
    if (!total) throw new Error('That PDF has no pages.');
    if (total > MOST_PAGES) throw new Error(`Decks are limited to ${MOST_PAGES} slides.`);
    const draw = options.draw ?? drawPage, pictures: string[] = [];
    options.onProgress?.(0, total);
    for (let n = 1; n <= total; n++) {
      if (options.signal?.aborted) throw new DOMException('Stopped.', 'AbortError');
      const page = await pdf.getPage(n);
      try { pictures.push(await draw(page, PICTURE_WIDTH)); } finally { page.cleanup(); }
      options.onProgress?.(n, total);
      // A breath between pages: the dialog stays responsive while a long deck is drawn.
      await new Promise(resolve => setTimeout(resolve, 0));
    }
    return { deckId, name: deckTitle(file.name), pictures };
  } finally {
    // pdf.js lets go of the document (unpdf's build may not offer it).
    try { await pdf.destroy?.(); } catch { /* nothing held */ }
  }
}
