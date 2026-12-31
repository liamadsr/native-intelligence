// A project's Brand tab (the Studio's design, 12-30): its colors, fonts and logos, and, on Edit, the brand kit itself:
// name, colors, the two fonts (upload the brand's files or name a free family to stand in), the two logos with the logo
// color on each background, and the rest of the kit as text ("Brand rules"), where a brand folder's brand.json,
// fonts.json, rules.json or sound.json can also be pasted. Errors show where they happened.
import React, { useCallback, useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { Icon } from './icons'
import { Modal, StudioSelect } from './controls'
import { assetHref } from '@/lib/studio/engine/asset-base'
import type { CampaignSummary } from '@/lib/studio/engine/api'
import type { EditorAsset } from '@/lib/studio/engine/contracts'
import type { BrandKit } from '@/lib/studio/server/ads-contract'
import { importFile, put, request } from './client'

type View = { projectId: string; kit: BrandKit | null; logos: { primary?: EditorAsset; mark?: EditorAsset }; needs: string[] }
type Role = 'serif' | 'sans'
const api = (id: string, rest = '') => `/api/account/studio/campaigns/${encodeURIComponent(id)}/brand-kit${rest}`
/** The kit's fields the raw JSON editor holds (everything the form above it doesn't). */
const REST_KEYS = ['roles', 'logoOnPhoto', 'rules', 'motion', 'sounds', 'shades', 'extra'] as const
const restOf = (kit: BrandKit) => Object.fromEntries(REST_KEYS.filter((k) => kit[k] !== undefined).map((k) => [k, kit[k]]))
const isStored = (file: string) => file.startsWith('brand-kits/')
const fileName = (file: string) => (file.split('/').pop() ?? file).replace(/^[a-f0-9]{8}-/, '')

/** A file's bytes as base64, in chunks (font files are small, but not tiny). */
async function base64(file: File): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer())
  let s = ''
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000))
  return btoa(s)
}

/** A color's name as words: "shopGreen" is "Shop green". */
const colorName = (token: string) => { const t = token.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1) }
const Card = ({ title, action, children }: { title: string; action?: React.ReactNode; children: React.ReactNode }) => <section className="sx-card is-pad" aria-label={title}><div className="sx-head"><h2 className="sx-h">{title}</h2>{action ? <span className="sx-push">{action}</span> : null}</div>{children}</section>

/** What the brand is, before anyone edits it. */
function Summary({ campaign }: { campaign: CampaignSummary }) {
  const brand = campaign.brand, name = brand?.name ?? campaign.title
  if (!brand?.colors?.length && !brand?.fonts?.length) return <div className="sx-empty"><h2 className="sx-title is-small">No brand yet</h2><p className="sx-t sx-soft">Add its colors, fonts and logos, or ask your agent to read them from the brand guide. Ads and videos here are made from them.</p></div>
  return (
    <>
      {brand.colors?.length ? <Card title="Colors"><div className="sx-colors">{brand.colors.map((c) => <div key={c.name}><span className="sx-sw" title={c.hex} style={{ background: c.hex }} /><p className="sx-s sx-cut">{colorName(c.name)}</p></div>)}</div></Card> : null}
      {brand.fonts?.length ? <Card title="Fonts"><div className="sx-row sx-fonts">{brand.fonts.map((f, i) => <div key={f}><p style={{ fontFamily: `"${f}"`, fontSize: i ? 20 : 30, lineHeight: '38px' }}>{name}</p><p className="sx-s">{f}</p></div>)}</div></Card> : null}
      {campaign.logoFile ? <Card title="Logos"><span className="sx-pic sx-logo"><img src={assetHref(campaign.logoFile)} alt={`${name} logo`} /></span></Card> : null}
    </>
  )
}

export function BrandKitPanel({ campaign, onChanged, notify }: { campaign: CampaignSummary; onChanged: () => void; notify: (text: string, error?: boolean) => void }) {
  const [editing, setEditing] = useState(false)
  const [rulesOpen, setRulesOpen] = useState(false)
  const [added, setAdded] = useState<string[]>([])
  const [view, setView] = useState<View | null>(null)
  const [kit, setKit] = useState<BrandKit | null>(null)
  const [rules, setRules] = useState('')
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    try {
      const v = await request<View>(api(campaign.id))
      setView(v)
      setKit(v.kit)
      setRules(v.kit ? JSON.stringify(restOf(v.kit), null, 2) : '')
    } catch (e) {
      notify((e as Error).message, true)
    }
  }, [campaign.id, notify])
  useEffect(() => { if (editing) void load() }, [editing, load])

  /** Save, showing a refusal under the part it came from. */
  const save = async (where: string, work: () => Promise<View>) => {
    if (busy) return false
    setBusy(true)
    try {
      const v = await work()
      setView(v)
      setKit(v.kit)
      if (where !== 'rules' && v.kit) setRules(JSON.stringify(restOf(v.kit), null, 2))
      setErrors({})
      onChanged()
      return true
    } catch (e) {
      setErrors({ [where]: (e as Error).message })
      return false
    } finally {
      setBusy(false)
    }
  }
  const saveKit = (where: string, next: BrandKit) => save(where, () => put<View>(api(campaign.id), { kit: next }))
  const blank = (): BrandKit => ({ schemaVersion: 1, name: campaign.brand?.name ?? campaign.title, palette: {}, fonts: { serif: { family: 'Instrument Serif', standIn: 'Instrument Serif', faces: [], weights: {} }, sans: { family: 'Inter', standIn: 'Inter', faces: [], weights: {} } } } as unknown as BrandKit)
  const k = kit ?? blank()
  const edit = (patch: Partial<BrandKit>) => setKit({ ...k, ...patch })

  const saveRules = () => {
    let value: unknown
    try {
      value = JSON.parse(rules || '{}')
    } catch {
      setErrors({ rules: 'A bracket, a comma or a quote is missing somewhere, so this can’t be read.' })
      return
    }
    const obj = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Record<string, unknown>
    const onlyRest = Object.keys(obj).every((key) => (REST_KEYS as readonly string[]).includes(key))
    // The kit's remaining fields merge into the form's; anything else (a brand folder's files) goes to the server as pasted.
    void save('rules', () => put<View>(api(campaign.id), { kit: onlyRest ? { ...k, ...obj } : obj })).then((ok) => { if (ok) setRulesOpen(false) })
  }
  const uploadFonts = (role: Role, files: FileList | null) => {
    if (!files?.length) return
    void save(`font-${role}`, async () => {
      let v: View | null = null
      for (const file of Array.from(files)) v = await request<View>(api(campaign.id, '/font'), { role, name: file.name, data: await base64(file) })
      return v!
    })
  }
  const uploadLogo = (slot: 'primary' | 'mark', file: File | undefined) => {
    if (!file) return
    void save(`logo-${slot}`, async () => {
      const { asset } = await importFile<{ asset: EditorAsset }>(file)
      return request<View>(api(campaign.id, '/logo'), { slot, assetId: asset.id })
    })
  }

  const err = (where: string) => (errors[where] ? <p className="sx-s is-red" role="alert">{errors[where]}</p> : null)
  const tokens = Object.keys(k.palette)
  // A color added here can still be named; one the kit has keeps its name, which the brand's rules use.
  const addColor = () => { let n = tokens.length + 1; while (k.palette[`color${n}`]) n++; setAdded((list) => [...list, `color${n}`]); edit({ palette: { ...k.palette, [`color${n}`]: '#888888' } }) }
  const nameColor = (from: string, words: string) => {
    const to = words.trim().split(/[^A-Za-z0-9]+/).filter(Boolean).map((w, i) => i ? w.charAt(0).toUpperCase() + w.slice(1) : w.charAt(0).toLowerCase() + w.slice(1)).join('').slice(0, 40)
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(to) || to === from || k.palette[to]) return
    setAdded((list) => list.map((t) => (t === from ? to : t)))
    edit({ palette: Object.fromEntries(Object.entries(k.palette).map(([t, hex]) => [t === from ? to : t, hex])), logoOn: Object.fromEntries(Object.entries(k.logoOn ?? {}).map(([g, t]) => [g === from ? to : g, t === from ? to : t])) })
  }
  const fontRole = (role: Role) => {
    const f = k.fonts[role], what = role === 'serif' ? 'Headlines' : 'Everything else'
    return (
      <React.Fragment key={role}>
        <div className="sx-f"><span>{what}</span><span className="sx-v"><input className="sx-in" aria-label={role === 'serif' ? 'Headline font' : 'Text font'} value={f.family} placeholder="Family" onChange={(e) => edit({ fonts: { ...k.fonts, [role]: { ...f, family: e.target.value } } })} />
          <label className="sx-b is-sm">Upload files<input type="file" className="sr-only" multiple accept=".otf,.ttf,.woff,.woff2" onChange={(e) => { uploadFonts(role, e.target.files); e.target.value = '' }} /></label></span></div>
        <div className="sx-f"><span>Stand-in</span><span className="sx-v"><input className="sx-in" aria-label={`Used for ${what.toLowerCase()} until the files are in`} value={typeof f.standIn === 'string' ? f.standIn : ''} placeholder="A free font, used until the files are in"
          onChange={(e) => edit({ fonts: { ...k.fonts, [role]: { ...f, standIn: e.target.value || undefined } } })} /></span></div>
        {f.faces.length ? <p className="sx-s sx-indent">{f.faces.map((x) => `${fileName(x.file)}, ${x.weight}${x.style === 'italic' ? ' italic' : ''}${isStored(x.file) ? '' : ' (waiting for its file)'}`).join(' · ')}</p> : null}
        {err(`font-${role}`)}
      </React.Fragment>
    )
  }
  const logoSlot = (slot: 'primary' | 'mark') => {
    const a = view?.logos[slot], what = slot === 'primary' ? 'Full logo' : 'Small mark'
    return (
      <React.Fragment key={slot}>
        <div className="sx-f"><span>{what}</span><span className="sx-v">{a ? <><span className="sx-mask" role="img" aria-label={what} style={{ aspectRatio: `${a.width ?? 4} / ${a.height ?? 1}`, WebkitMaskImage: `url("${assetHref(a.file)}")`, maskImage: `url("${assetHref(a.file)}")` }} /><span className="sx-cut">{a.name}</span></> : <span className="sx-s">A PNG with a clear background</span>}
          <label className="sx-b is-sm sx-push">{a ? 'Replace' : 'Upload'}<input type="file" className="sr-only" aria-label={`${a ? 'Replace' : 'Upload'} the ${what.toLowerCase()}`} accept="image/png" onChange={(e) => { uploadLogo(slot, e.target.files?.[0]); e.target.value = '' }} /></label></span></div>
        {err(`logo-${slot}`)}
      </React.Fragment>
    )
  }
  const stop = () => { setEditing(false); setErrors({}); setAdded([]) }
  // Edit, Cancel and Save stand at the tab row's right end (CampaignPage.tsx).
  const [end, setEnd] = useState<HTMLElement | null>(null)
  useEffect(() => { setEnd(document.getElementById('studio-project-end')) }, [])
  const buttons = editing ? <><button type="button" className="sx-b is-sm is-quiet" disabled={busy} onClick={stop}>Cancel</button><button type="button" className="sx-b is-sm is-main" disabled={busy || !view} onClick={() => void saveKit('form', k).then((ok) => { if (ok) stop() })}>{busy ? 'Saving…' : 'Save'}</button></>
    : <button type="button" className="sx-b is-sm" onClick={() => setEditing(true)}>Edit</button>

  return (
    <div className="sx-wrap sx-narrow sx-brand">
      {end ? createPortal(buttons, end) : <div className="sx-row sx-foot">{buttons}</div>}
      {!editing ? <Summary campaign={campaign} /> : !view ? <p className="sx-s" role="status">Opening the brand…</p> : (
        <>
          {err('form')}
          {view.needs.length ? <div className="sx-note is-stack"><b>Still needed before ads can be made</b>{view.needs.map((n) => <span key={n}>{n}</span>)}</div> : <div className="sx-note"><Icon name="check" />Ready. Your agent makes ads from these colors, fonts and logos.</div>}
          <Card title="Name"><input className="sx-in" aria-label="Brand name" value={k.name} onChange={(e) => edit({ name: e.target.value })} /></Card>
          <Card title="Colors" action={<button type="button" className="sx-b is-sm is-quiet" onClick={addColor}><Icon name="plus" />Add a color</button>}>
            {tokens.map((t) => (
              <div key={t} className="sx-row sx-color">
                <input type="color" className="sx-sw" aria-label={`Change ${colorName(t)}`} value={k.palette[t]} onChange={(e) => edit({ palette: { ...k.palette, [t]: e.target.value.toUpperCase() } })} />
                {added.includes(t) ? <input className="sx-in" aria-label="Color name" defaultValue={colorName(t)} onBlur={(e) => nameColor(t, e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} /> : <span className="sx-main sx-t">{colorName(t)}</span>}
                <input className="sx-in sx-hex" aria-label={`${colorName(t)}, color code`} key={k.palette[t]} defaultValue={k.palette[t]} spellCheck={false} onBlur={(e) => { const hex = e.target.value.trim(); if (/^#?[0-9a-f]{6}$/i.test(hex)) edit({ palette: { ...k.palette, [t]: `#${hex.replace('#', '').toUpperCase()}` } }); else e.target.value = k.palette[t]! }} onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur() }} />
                <button type="button" className="sx-ib" aria-label={`Remove ${colorName(t)}`} title={`Remove ${colorName(t)}`} onClick={() => { const { [t]: _gone, ...rest } = k.palette; edit({ palette: rest }) }}><Icon name="close" /></button>
              </div>
            ))}
          </Card>
          <Card title="Fonts">{fontRole('serif')}{fontRole('sans')}</Card>
          <Card title="Logos">{logoSlot('primary')}{logoSlot('mark')}
            {tokens.length ? <p className="sx-s sx-gap">Logo color on each background</p> : null}
            {tokens.map((g) => (
              <div className="sx-f" key={g}><span className="sx-cut">{colorName(g)}</span><span className="sx-v">
                <StudioSelect size="normal" aria-label={`Logo color on ${colorName(g)}`} value={k.logoOn?.[g] ?? ''} onChange={(v) => { const { [g]: _old, ...rest } = k.logoOn ?? {}; edit({ logoOn: v ? { ...rest, [g]: v } : rest }) }}>
                  <option value="">No logo here</option>
                  {tokens.filter((t) => t !== g).map((t) => <option key={t} value={t}>{colorName(t)}</option>)}
                </StudioSelect></span></div>
            ))}
          </Card>
          <Card title="Brand rules" action={<button type="button" className="sx-b is-sm is-quiet" onClick={() => setRulesOpen(true)}>Edit as text</button>}><p className="sx-s">What the brand check looks for, how things move, and the sounds to use. Your agent writes these from your brand guide.</p></Card>
        </>
      )}
      {rulesOpen ? <Modal title="Brand rules" description="Most people ask the agent to change these. You can also paste a brand folder’s files here." close={() => setRulesOpen(false)} wide className="sx-dialog">
        <textarea className="sx-in is-area sx-rules" aria-label="Brand rules" data-autofocus="" spellCheck={false} value={rules} onChange={(e) => setRules(e.target.value)} />{err('rules')}
        <div className="modal-actions"><button type="button" className="sx-b" disabled={busy} onClick={() => setRulesOpen(false)}>Cancel</button><button type="button" className="sx-b is-main" disabled={busy} onClick={saveRules}>Save rules</button></div></Modal> : null}
    </div>
  )
}
