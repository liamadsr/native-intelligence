/** A fix's two names: what it is to do, and what it is done. Client-safe, pure. */
import { isListedKind, kindCopy } from './kinds'
import { READERS } from '../audit/reader-names'
import type { FixKind, FixPage } from './types'

export const listWords = (names: readonly string[]) => (names.length < 2 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`)

/** "ChatGPT and Claude search", from the crawlers a readers fix names. */
export function readerNames(bots: readonly (string | undefined)[]): string {
  const named = READERS.filter((r) => bots.includes(r.bot))
  const ends = named.filter((r) => / search$/.test(r.name))
  const plain = named.filter((r) => !/ search$/.test(r.name)).map((r) => r.name)
  return listWords([...plain, ...(ends.length ? [`${listWords(ends.map((r) => r.name.replace(/ search$/, '')))} search`] : [])])
}

const first = (pages: readonly FixPage[]) => pages[0]?.where.split(', the link “')[0] ?? 'the page'

export function titleOf(kind: FixKind, pages: readonly FixPage[]): string {
  if (kind === 'readers') return `Let ${readerNames(pages.map((p) => p.target)) || 'search tools'} in`
  if (kind === 'training') return pages[0]?.letIn ? 'Let companies train AI on your pages' : 'Keep companies from training AI on your pages'
  return isListedKind(kind) ? kindCopy(kind).task(pages.length, first(pages)) : 'A fix'
}

export function doneOf(kind: FixKind, pages: readonly FixPage[]): string {
  if (kind === 'readers') return `${readerNames(pages.map((p) => p.target)) || 'Search tools'} can read your site`
  return isListedKind(kind) ? kindCopy(kind).done(pages.length, first(pages)) : 'Fixed'
}
