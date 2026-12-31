/** The part of the Book page a version keeps: everything around its middle. Pure, no imports, so ../render.ts and ./page.ts can both use it. */
export const BOOK_PATH = '/book'
export const BOOK_TYPE = 'application/x-site-book+json'
/** Where the shell is cut in two. */
export const BOOK_MARK = '<!--book-->'

/** What a version keeps of its Book page: never where a fact came from. */
export interface BookShell {
  shell: string
  phone: { text: string; href: string } | null
  /** The links this version offers: anything else asked for is ignored. */
  links: string[]
}
export function readShell(body: Uint8Array): BookShell | null {
  try {
    const v = JSON.parse(new TextDecoder().decode(body)) as BookShell
    return typeof v.shell === 'string' && v.shell.includes(BOOK_MARK) && Array.isArray(v.links) ? v : null
  } catch {
    return null
  }
}
export const inShell = (s: BookShell, main: string): string => {
  const at = s.shell.indexOf(BOOK_MARK)
  return `${s.shell.slice(0, at)}${main}${s.shell.slice(at + BOOK_MARK.length)}`
}
