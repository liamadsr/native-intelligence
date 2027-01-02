'use client'

/**
 * An audit's Pages tab: every page read, narrowed by a filter (the route's
 * `show`), a page at a time from GET …/audits/[id]/pages. In a narrow card the
 * numbers drop, never a sideways scroll.
 */
import * as React from 'react'
import type { SiteAuditPageRow } from '@/lib/seo/audit/view'
import { fetchAuditPages, type AuditPageFilter } from './api'
import { B } from './fix-parts'
import { PAGE_FILTERS, pageStatus, pathOf } from './ui-helpers'

export function AuditPages({ auditId }: { auditId: string }) {
  const [show, setShow] = React.useState<AuditPageFilter>('all')
  const [rows, setRows] = React.useState<SiteAuditPageRow[]>([])
  const [next, setNext] = React.useState<number | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [error, setError] = React.useState(false)
  const asked = React.useRef(0)

  const load = React.useCallback(
    async (offset: number) => {
      const ask = ++asked.current
      setLoading(true)
      setError(false)
      if (!offset) setRows([])
      try {
        const page = await fetchAuditPages(auditId, { show, offset })
        if (ask !== asked.current) return
        setRows((r) => (offset ? [...r, ...page.rows] : page.rows))
        setNext(page.next_offset)
      } catch {
        if (ask === asked.current) setError(true)
      } finally {
        if (ask === asked.current) setLoading(false)
      }
    },
    [auditId, show],
  )
  React.useEffect(() => {
    void load(0)
  }, [load])

  return (
    <>
      <div role="radiogroup" aria-label="Show pages" className="sa-seg">
        {PAGE_FILTERS.map((f) => (
          <button key={f.value} type="button" role="radio" aria-checked={show === f.value} data-seo-pages-filter={f.value} onClick={() => setShow(f.value)}>
            {f.label}
          </button>
        ))}
      </div>
      {rows.length > 0 && (
        <table className="sa-tbl" data-seo-pages="">
          <thead>
            <tr>
              <th scope="col">Answer</th>
              <th scope="col">Page</th>
              <th scope="col" className="r is-extra">
                Words
              </th>
              <th scope="col" className="r is-extra" title="Links to other pages on the site">
                Links
              </th>
              <th scope="col" className="r is-extra">
                Clicks from Home
              </th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <PageRow key={p.id} page={p} />
            ))}
          </tbody>
        </table>
      )}
      {loading ? (
        <p className="sa-hint px-1 py-6">Loading…</p>
      ) : error ? (
        <div className="sa-do">
          <p className="sa-hint">I couldn’t load the pages.</p>
          <B onClick={() => void load(rows.length ? (next ?? 0) : 0)}>Try again</B>
        </div>
      ) : !rows.length ? (
        <p data-seo-pages-empty="" className="sa-hint px-1 py-6">
          {show === 'all' ? 'I haven’t read any pages yet.' : 'No pages like that.'}
        </p>
      ) : next !== null ? (
        <div className="sa-do">
          <B data-seo-pages-more="" onClick={() => void load(next)}>
            Show more
          </B>
        </div>
      ) : null}
    </>
  )
}

function PageRow({ page }: { page: SiteAuditPageRow }) {
  const status = pageStatus(page)
  const number = (n: number | null) => (n === null ? '' : n.toLocaleString())
  return (
    <tr data-seo-page-row={page.id}>
      <td style={{ color: status.tone === 'error' ? 'var(--pf-amber)' : status.tone === 'ok' ? 'var(--pf-soft)' : undefined }}>{status.text}</td>
      <td>
        <a href={page.url} target="_blank" rel="noreferrer noopener" title={page.url} className="hover:underline">
          {pathOf(page.url)}
        </a>
        <small>{page.redirect_url ? `Goes to ${pathOf(page.redirect_url)}` : page.title || 'No title'}</small>
      </td>
      <td className="r is-extra">{number(page.word_count)}</td>
      <td className="r is-extra">{number(page.internal_link_count)}</td>
      <td className="r is-extra">{number(page.crawl_depth)}</td>
    </tr>
  )
}
