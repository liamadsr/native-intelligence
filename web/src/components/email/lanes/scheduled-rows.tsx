'use client'

/**
 * Scheduled, in Mail's own rows (page "Mail: lanes, snooze and one Send",
 * screen 25): what didn't go first, and why, then what goes out and when. One
 * that didn't go is never sent again from here, since it may have gone: its
 * words are in Drafts. Search filters it, by who it is to and its subject.
 */
import { AlertCircle } from 'lucide-react'
import { scheduledForLabel, type ScheduledSendView } from '@/lib/email/send-later'
import { initials } from '@/lib/email/lane-words'
import { filterScheduled, useScheduled } from '../scheduled-list'
import { MailHints } from './mail-hints'

export function ScheduledRows({ accountIds, refreshKey, search, onDrafts }: { accountIds: string[] | null; refreshKey: number; search: string; onDrafts: () => void }) {
  const { rows, failedToLoad, busyId, load, sendNow, cancel, dismiss } = useScheduled(refreshKey)
  const mine = (rows ?? []).filter((r) => !accountIds?.length || accountIds.includes(r.account_id))
  const shown = filterScheduled(mine, search)
  const now = new Date()
  const small = 'ml-btn ml-btn-small'
  const row = (r: ScheduledSendView) => {
    const failed = r.status === 'failed'
    const to = (r.to_emails ?? []).join(', ') || 'No recipients'
    const busy = busyId === r.id
    const button = (words: string, act: (r: ScheduledSendView) => void, quiet = false) => (
      <button type="button" className={quiet ? `${small} ml-btn-quiet` : small} disabled={busy} aria-label={`${words}: ${r.subject || to}`} onClick={() => act(r)}>{words}</button>
    )
    return (
      <div key={r.id} role="listitem" className="ml-row ml-row-out" data-scheduled-row={r.id} data-status={r.status}>
        <span aria-hidden className="ml-av ml-av-small">{initials(to)}</span>
        <span className="ml-name" title={to}>{to}</span>
        <span className="ml-words" title={failed ? (r.error ?? undefined) : undefined}>
          <b>{r.subject || 'No subject'}</b>
          {failed ? r.error : r.status === 'sending' ? 'Sending…' : scheduledForLabel(new Date(r.send_at), now)}
        </span>
        {failed && <span className="ml-chip ml-chip-amber"><AlertCircle aria-hidden />Not sent</span>}
        <span className="ml-row-do">
          {failed ? <>{button('Open Drafts', onDrafts)}{button('Dismiss', (x) => void dismiss(x), true)}</>
            : r.status === 'sending' ? null
            : <>{button('Send now', (x) => void sendNow(x))}{button('Cancel', (x) => void cancel(x), true)}</>}
        </span>
      </div>
    )
  }
  const groups = [
    { id: 'failed', label: 'Not sent', rows: shown.filter((r) => r.status === 'failed') },
    { id: 'waiting', label: 'Going out', rows: shown.filter((r) => r.status !== 'failed') },
  ].filter((g) => g.rows.length)
  return (
    <>
      <div className="ml-scroll" data-mail-list="scheduled" data-folder="">
        {rows === null ? (
          <div className="ml-list" aria-hidden><div className="ml-row ml-row-wait"><span className="ml-av ml-av-small" /><span className="ml-wait" /></div></div>
        ) : failedToLoad && !shown.length ? (
          <p className="ml-note">Your scheduled emails didn’t load. <button type="button" onClick={() => void load()}>Try again</button></p>
        ) : !groups.length ? (
          <div className="ml-empty ml-empty-small"><h2>{mine.length ? 'No scheduled email matches' : 'Nothing is scheduled'}</h2></div>
        ) : groups.map((g, i) => (
          <section key={g.id} aria-label={g.label}>
            <h3 className="ml-h" data-first={i === 0 ? '' : undefined}>{g.label}<span className="ml-h-count">{g.rows.length}</span></h3>
            <div role="list" className="ml-list">{g.rows.map(row)}</div>
          </section>
        ))}
      </div>
      <MailHints hints={[['mod+K', 'Everything else'], ['C', 'New email']]} />
    </>
  )
}
