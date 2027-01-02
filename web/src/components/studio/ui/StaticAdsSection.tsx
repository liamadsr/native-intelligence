// A project's Ads tab (the Studio's design, 12-30): its still ads by batch, newest first, each ad once with its four
// sizes to look at, whether it matches the brand (what doesn't, worst first), all of a batch on one sheet, its report and
// its downloads; then reels cut from the brand's footage. A project with none has no such tab. Motion ads are videos:
// they are in Videos.
import React, { useCallback, useEffect, useState } from 'react'
import { request } from './client'
import { Icon } from './icons'
import { saveExport } from './save-export'

type Finding = { level: 'error' | 'warn' | 'info'; rule: string; message: string }
type Image = { size: string; assetId: string; file: string; width: number; height: number; url: string; findings: Finding[] }
type Ad = { id: string; pattern: string; template: string; title?: string; notes?: string; flags: string[]; photo: Finding[]; people: boolean; images: Image[]; errors: number }
type Reel = { reelId: string; title: string; createdAt: string; seconds: number; notes: string[]; links: { reel: string; strip: string; notes: string } }
type Batch = { batchId: string; title?: string; createdAt: string; errors: number; ads: Ad[]; links: { report: string; reportJson: string; contactSheet: string }; withoutPeople: string[]; notes: string[] }

const SIZE_LABEL: Record<string, string> = { square: '1:1', portrait: '4:5', story: '9:16', landscape: '1.91:1' }
const when = (iso: string) => new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
/**
 * Download, the same way a finished export is saved (./save-export.ts): a plain link does nothing in the desktop app,
 * whose web view drops downloads. Several files are saved one after another.
 */
function Download({ files, label, icon }: { files: { url: string; name: string }[]; label: string; icon?: boolean }) {
  const [at, setAt] = useState<number | null>(null), [error, setError] = useState<string | null>(null), [opened, setOpened] = useState(false)
  const save = async () => {
    if (at !== null) return
    setError(null)
    try {
      for (let i = 0; i < files.length; i++) {
        setAt(i)
        const result = await saveExport({ url: `${files[i]!.url}?download=${encodeURIComponent(files[i]!.name)}`, fileName: files[i]!.name })
        if (result.kind === 'cancelled') break
        setOpened(result.kind === 'browser')
      }
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)) } finally { setAt(null) }
  }
  const saving = at === null ? null : files.length > 1 ? `Saving ${at + 1} of ${files.length}` : 'Saving…'
  return <>
    {icon ? <button type="button" className="sx-ib" disabled={at !== null} aria-label={saving ?? label} title={saving ?? label} onClick={() => void save()}><Icon name="download" /></button>
      : <button type="button" className="sx-b is-sm is-quiet" disabled={at !== null} onClick={() => void save()}><Icon name="download" />{saving ?? label}</button>}
    {error ? <span className="sx-s is-red" role="alert">{error}</span> : null}
    {opened ? <span className="sx-s" role="status">Opened in your browser: it downloads there if you are signed in.</span> : null}
  </>
}

/** An ad's findings, errors first, each said once (sizes share most of them). */
function findingsOf(ad: Ad): Finding[] {
  const order = { error: 0, warn: 1, info: 2 }
  const seen = new Set<string>()
  return [...ad.images.flatMap((i) => i.findings), ...ad.photo]
    .filter((f) => { const k = `${f.rule}|${f.message}`; if (seen.has(k)) return false; seen.add(k); return true })
    .sort((a, b) => order[a.level] - order[b.level])
}

const LOADING = { batches: [] as Batch[], reels: [] as Reel[] }
/** A project's still ads and reels, read again when the window comes back (the agent makes them). */
export function useAds(projectId: string | null, refreshKey: string) {
  const [made, setMade] = useState(LOADING)
  const load = useCallback(async () => {
    if (!projectId) return setMade(LOADING)
    try {
      const next = await request<{ batches: Batch[]; reels?: Reel[] }>(`/api/account/studio/campaigns/${encodeURIComponent(projectId)}/ad-batches`)
      setMade({ batches: next.batches, reels: next.reels ?? [] })
    } catch { setMade(LOADING) }
  }, [projectId])
  useEffect(() => { void load() }, [load, refreshKey])
  useEffect(() => { const again = () => void load(); window.addEventListener('focus', again); return () => window.removeEventListener('focus', again) }, [load])
  return { ...made, count: made.batches.reduce((n, b) => n + b.ads.length, 0) + made.reels.length }
}

const fileOf = (b: Batch, ad: Ad, i: Image) => ({ url: i.url, name: `${b.batchId}-${ad.id}-${i.size}-${i.width}x${i.height}.png` })

function AdTile({ batch, ad }: { batch: Batch; ad: Ad }) {
  const [size, setSize] = useState(() => (ad.images.find((i) => i.size === 'portrait') ?? ad.images[0])?.size), image = ad.images.find((i) => i.size === size) ?? ad.images[0]
  const findings = findingsOf(ad), name = ad.title ?? ad.template
  if (!image) return null
  return (
    <div className="sx-tile sx-ad" role="group" aria-label={name}>
      <a href={image.url} target="_blank" rel="noreferrer" aria-label={`Open ${name}, ${SIZE_LABEL[image.size] ?? image.size}, full size`}>
        <span className="sx-pic sx-letter sx-adpic"><span className="sx-pic" style={{ aspectRatio: `${image.width} / ${image.height}` }}><img loading="lazy" src={image.url} alt="" /></span></span></a>
      <p className="sx-meta" title={ad.pattern ? `${ad.id}, ${ad.pattern}` : ad.id}><span className="sx-cut">{name}</span></p>
      {findings.length || ad.flags.length ? <ul className="sx-found">{findings.map((f) => <li key={`${f.rule}${f.message}`} className={`sx-s ${f.level === 'error' ? 'is-red' : f.level === 'warn' ? 'is-amber' : ''}`} title={f.rule}>{f.message}</li>)}{ad.flags.map((f) => <li key={f} className="sx-s is-amber">Confirm before it runs: {f}</li>)}</ul> : null}
      {ad.errors ? null : <p className="sx-s">Matches the brand</p>}
      <div className="sx-row is-shapes">{ad.images.map((i) => <button type="button" key={i.size} className="sx-chip" aria-pressed={i.size === image.size} onClick={() => setSize(i.size)}>{SIZE_LABEL[i.size] ?? i.size}</button>)}<Download icon label={`Download the ${SIZE_LABEL[image.size] ?? image.size}`} files={[fileOf(batch, ad, image)]} /></div>
    </div>
  )
}

export function AdsPage({ batches, reels }: ReturnType<typeof useAds>) {
  return (
    <div className="sx-wrap">
      {batches.map((b) => (
        <section key={b.batchId} aria-label={b.title ?? 'Still ads'}>
          <div className="sx-head"><h2 className="sx-h">{b.title ?? 'Still ads'}</h2><span className="sx-s">{b.ads.length} still ad{b.ads.length === 1 ? '' : 's'} · {when(b.createdAt)}</span>{b.errors ? <span className="sx-s is-red">{b.errors} thing{b.errors === 1 ? '' : 's'} off brand</span> : null}
            <span className="sx-push sx-row"><a className="sx-b is-sm is-quiet" href={b.links.contactSheet} target="_blank" rel="noreferrer">All on one sheet</a><a className="sx-b is-sm is-quiet" href={b.links.report} target="_blank" rel="noreferrer">Report</a>
              <Download label="Download all" files={b.ads.flatMap((ad) => ad.images.map((i) => fileOf(b, ad, i)))} /></span></div>
          {b.notes.length ? <ul className="sx-found">{b.notes.map((n) => <li key={n} className="sx-s">{n}</li>)}</ul> : null}
          <div className="sx-grid is-4">{b.ads.map((ad) => <AdTile key={ad.id} batch={b} ad={ad} />)}</div>
        </section>
      ))}
      {reels.length ? <section aria-label="Reels">
        <div className="sx-head"><h2 className="sx-h">Reels</h2><span className="sx-s">{reels.length} reel{reels.length === 1 ? '' : 's'}</span></div>
        {reels.map((r) => (
          <div key={r.reelId} className="sx-card sx-row sx-reel">
            <div className="sx-main"><p className="sx-h">{r.title}</p><p className="sx-s">{when(r.createdAt)} · {Math.round(r.seconds)} seconds, no sound</p>{r.notes.map((n) => <p key={n} className="sx-s">{n}</p>)}
              <a href={r.links.reel} target="_blank" rel="noreferrer"><img className="sx-reel-strip" loading="lazy" src={r.links.strip} alt={`${r.title}, stills`} /></a></div>
            <a className="sx-b is-sm" href={r.links.reel} target="_blank" rel="noreferrer"><Icon name="play" />Play</a>
            <Download label="Download" files={[{ url: r.links.reel, name: `${r.reelId}.mp4` }]} />
          </div>
        ))}
      </section> : null}
    </div>
  )
}
