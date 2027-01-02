/** A page's name, as a person knows it: its main heading, else its title without the business's name, else its address. Pure. */
export function pageName(page: { url: string; h1?: string | null; title?: string | null }): string {
  let path = '/'
  try {
    path = decodeURIComponent(new URL(page.url).pathname)
  } catch {
    // Not an address: named by what it is.
    return page.url.slice(0, 60)
  }
  if (path === '/' || path === '') return 'Home'
  const title = page.title?.split(/\s+[|–—·•-]\s+/)[0]?.trim()
  const named = [title, page.h1?.trim()].find((n): n is string => !!n && n.length <= 40)
  if (named) return named
  const last = path.replace(/\/$/, '').split('/').pop()?.replace(/\.\w+$/, '').replace(/[-_]+/g, ' ').trim()
  if (!last || last.length > 40) return path.slice(0, 60)
  return last.replace(/(^|\s)\S/g, (c) => c.toUpperCase())
}

/** An address as it reads on its own site: the path ("/shop/market-bunch"). */
export function pathOf(url: string): string {
  try {
    const u = new URL(url)
    return `${u.pathname}${u.search}` || '/'
  } catch {
    return url
  }
}
