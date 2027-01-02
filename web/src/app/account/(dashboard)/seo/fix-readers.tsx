'use client'

/** Who can read the site: search engines and AI search, and whether its pages may train AI (the master design file: SeoFixVisitors). */
import * as React from 'react'
import { Ban, Wrench } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { listWords } from '@/lib/seo/fixes/copy'
import type { FixListView, ReaderRow } from '@/lib/seo/fixes/types'
import { Good, MainButton } from './fix-parts'
import { Group, mayFix } from './fix-list'
import type { FixListHandle } from './use-fix-list'

const short = (r: ReaderRow) => r.name.replace(/ search$/, '')
const names = (rows: readonly ReaderRow[]) => listWords([...new Set(rows.map(short))])

export function readersHeadline(list: FixListView): { title: string; sub: string } {
  const rows = list.readers?.rows ?? []
  const your = list.mode === 'other' ? 'this' : 'your'
  if (!rows.length) return { title: `I didn’t check who can read ${your} site`, sub: 'Check it again, and I’ll look at that too.' }
  const away = rows.filter((r) => !r.reads)
  if (!away.length) return { title: `All ${rows.length} search tools can read ${your} site`, sub: 'Google, Bing and the AI search tools all get in.' }
  const fine = rows.filter((r) => r.reads)
  return {
    title: `${away.length} of ${rows.length} search tools can’t read ${your} site`,
    sub: `${fine.length ? `${names(fine)} can. ` : ''}${names(away)} ${new Set(away.map(short)).size === 1 ? 'is' : 'are'} turned away.`,
  }
}

export function LetIn({ list, fix, onWork }: { list: FixListView; fix: FixListHandle; onWork: () => void }) {
  const blocked = list.readers?.rows.filter((r) => r.outcome === 'robots') ?? []
  if (!blocked.length || !mayFix(list) || !list.rows.some((r) => r.kind === 'readers')) return null
  return (
    <div className="sa-do">
      <MainButton
        disabled={fix.pressing !== null || !!list.busy || !!list.work}
        onClick={async () => {
          if ((await fix.fix({ action: 'start', kinds: ['readers'] })).ok) onWork()
        }}
      >
        <Wrench aria-hidden />
        Let {names(blocked)} in
      </MainButton>
      <p className="sa-hint">You’ll see every change first. Nothing goes online until you say yes.</p>
    </div>
  )
}

export function ReadersTab({ list, fix, onWork, onRow }: { list: FixListView; fix: FixListHandle; onWork: () => void; onRow: (kind: string) => void }) {
  const id = React.useId()
  const readers = list.readers
  if (!readers) return null
  const all = readers.rows.every((r) => r.reads)
  const canSwitch = mayFix(list) && !list.busy && !list.work && fix.pressing === null
  const group = (title: string, rows: readonly ReaderRow[]) =>
    rows.length ? (
      <Group title={title}>
        {rows.map((r) => (
          <div key={r.name} className="sa-bot" data-seo-reader={r.name}>
            <span>{r.name}</span>
            <span>{r.reason}</span>
            {r.reads ? (
              <Good>Can read it</Good>
            ) : (
              <span className="sa-no">
                <Ban aria-hidden />
                {list.mode !== 'other' && list.rows.some((x) => x.kind === rowOf(r)) ? (
                  <button type="button" onClick={() => onRow(rowOf(r))}>
                    Turned away
                  </button>
                ) : (
                  'Turned away'
                )}
              </span>
            )}
          </div>
        ))}
      </Group>
    ) : null
  return (
    <>
      {group('Search engines', readers.rows.filter((r) => r.group === 'search'))}
      {group('AI search', readers.rows.filter((r) => r.group === 'ai'))}
      {readers.training !== null && list.mode !== 'other' && (
        <Group title="Your choice">
          <div className="sa-row">
            <span className="sa-open">
              <span className="sa-t" id={`${id}-t`}>
                Let companies use your pages to train AI
              </span>
              <span className="sa-w" id={`${id}-w`}>
                Your website says {readers.training ? 'yes' : 'no'} today. Saying no doesn’t keep you out of ChatGPT or Google search.
                {mayFix(list) ? '' : list.mode === 'github' ? ' Whoever connected the website can change it.' : ' It’s set in robots.txt, where your website is kept.'}
              </span>
            </span>
            {/* It shows what the website says: pressing it prepares the change, and the website says so once it's online. */}
            <Switch
              checked={readers.training}
              disabled={!canSwitch}
              aria-labelledby={`${id}-t`}
              aria-describedby={`${id}-w`}
              onCheckedChange={async (on) => {
                if ((await fix.fix({ action: 'start', kinds: ['training'], let_training: on })).ok) onWork()
              }}
            />
          </div>
        </Group>
      )}
      <p className="sa-hint px-1 pt-4">
        {readers.visited ? 'I read your robots.txt and opened your home page under each name.' : `I read ${list.mode === 'other' ? 'its' : 'your'} robots.txt, and didn’t open the site under each name.`} {list.mode === 'other' ? 'Its' : 'Your'} host may treat the real ones differently, so a “Can read it” here isn’t a promise.
        {all ? ' Getting in is the first step. It doesn’t mean they’ll name you in an answer.' : ''}
      </p>
    </>
  )
}

const rowOf = (r: ReaderRow) => (r.outcome === 'robots' ? 'readers' : r.outcome === 'noindex' ? 'noindex-page' : 'readers_host')
