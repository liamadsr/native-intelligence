import { studioCan } from '../studio-env';
import React, { useEffect, useRef, useState } from 'react';
import { Icon } from './icons';
import { request } from './client';
import type { EditorProject } from '@/lib/studio/engine/contracts';
import { FontPicker } from './FontPicker';
import { weightNumber, animationPresets, ParticleFormSchema, layerKindInfo, layerParamInfo, setLayerLane, type AnimationPreset, type EditorLayer, type LayerStyle } from '@/lib/studio/engine/layers';
import { Field, Fold, NumberField, Section, Segments, Slider, StudioSelect, Toggle } from './controls';
import { lookLabels, lookNames, lookStyle } from './text-looks';
import { layerTitle, layerTone } from './LayerLanes';

const presetLabels: Record<AnimationPreset, string> = { none: 'None', fade: 'Fade', pop: 'Pop', 'slide-up': 'Slide up', 'slide-down': 'Slide down', 'slide-left': 'Slide from right', 'slide-right': 'Slide from left',
  zoom: 'Zoom', blur: 'Blur', wipe: 'Wipe', typewriter: 'Typewriter', words: 'Word by word', draw: 'Draw on',
  'blur-in': 'Blur in (words)', chars: 'Letters', streak: 'Streak (motion blur)', scatter: 'Scatter', 'zoom-blur': 'Zoom blur', drop: 'Drop in', 'weight-in': 'Weight (thin → bold)', 'track-in': 'Tracking (wide → tight)' };
const perUnit = ['typewriter', 'words', 'chars', 'streak', 'scatter'];
const presetsFor = (kind: EditorLayer['kind'], side: 'enter' | 'exit') => animationPresets.filter(preset =>
  (kind === 'text' || !perUnit.includes(preset)) && (kind === 'arrow' || preset !== 'draw') && (side === 'enter' || !['typewriter', 'words', 'draw', 'chars', 'scatter'].includes(preset)));
const list = (value: string) => value.split('\n').map(item => item.trim()).filter(Boolean).slice(0, 12);

/** Everything about one layer on one page: what it says, how it looks, where it sits, and how it comes in and out. */
export function LayerInspector({ project, layerId, change, close }: { project: EditorProject; layerId: string; change: (fn: (p: EditorProject) => EditorProject) => void; close: () => void }) {
  const layer = project.layers?.find(item => item.id === layerId);
  const [fontInfo, setFontInfo] = useState<{ weights: [number, number]; variable: boolean } | null>(null);
  if (!layer) return null;
  const fps = project.output.fps, s = layer.style;
  const set = (patch: Partial<EditorLayer>) => change(p => ({ ...p, layers: (p.layers ?? []).map(item => item.id === layerId ? { ...item, ...patch } : item) }));
  const style = (patch: Partial<LayerStyle>) => change(p => ({ ...p, layers: (p.layers ?? []).map(item => item.id === layerId ? { ...item, style: { ...item.style, ...patch } } : item) }));
  const remove = () => { change(p => ({ ...p, layers: (p.layers ?? []).filter(item => item.id !== layerId) })); close(); };
  const copy = () => { const next = crypto.randomUUID(), long = layer.endFrame - layer.startFrame; change(p => ({ ...p, layers: [...(p.layers ?? []), { ...structuredClone(layer), id: next, x: Math.min(1, layer.x + 0.03), y: Math.min(1, layer.y + 0.03), endFrame: layer.startFrame + long }] })); };
  const color = (label: string, value: string | undefined, onChange: (v: string | undefined) => void, optional = false) => <div className="sx-f"><span className="sx-l">{label}</span><span className="sx-v">
    <input type="color" className="sx-sw is-small" disabled={optional && !value} aria-label={`${label} color`} value={(value ?? '#ffffff').slice(0, 7)} onChange={e => onChange(e.target.value + (value && value.length === 9 ? value.slice(7) : ''))} />
    {optional ? <input className="toggle sx-push" type="checkbox" role="switch" checked={!!value} onChange={e => onChange(e.target.checked ? '#111118' : undefined)} aria-label={`${label} color, on`} /> : null}</span></div>;
  const anim = (side: 'enter' | 'exit') => { const value = layer[side], way = side === 'enter' ? 'In' : 'Out';
    return <><Field label={way}><StudioSelect aria-label={`How it goes ${way.toLowerCase()}`} value={value.preset} onChange={v => set({ [side]: { ...value, preset: v as AnimationPreset } } as Partial<EditorLayer>)}>
        {presetsFor(layer.kind, side).map(preset => <option key={preset} value={preset}>{presetLabels[preset]}</option>)}</StudioSelect></Field>
      {value.preset !== 'none' ? <Field label="Feel"><StudioSelect aria-label={`${way}: how it feels`} value={value.ease ?? 'expo'} onChange={v => { const { ease: _old, ...rest } = value; const next = v as NonNullable<typeof value.ease>; set({ [side]: next === 'expo' ? rest : { ...rest, ease: next } } as Partial<EditorLayer>); }}>
        <option value="expo">Snappy</option><option value="spring">Springy</option><option value="bouncy">Bouncy</option><option value="smooth">Smooth</option></StudioSelect></Field> : null}
      {value.preset !== 'none' && !(side === 'enter' && value.preset === 'words' && s.wordFrames) ? <Slider label="How long" name={`${way}: how long`} value={+(value.frames / fps).toFixed(2)} min={0.05} max={Math.max(0.1, Math.min(4, (layer.endFrame - layer.startFrame) / fps))} step={0.05} unit=" s"
        onChange={n => set({ [side]: { ...value, frames: Math.max(1, Math.round(n * fps)) } } as Partial<EditorLayer>)} /> : null}</>; };
  return <div className="sx-props">
    <div className="sx-row"><span className="sx-dot" style={{ background: layerTone[layer.kind] }} /><div className="sx-main"><p className="sx-h">{layerKindInfo[layer.kind].label}</p><p className="sx-s sx-cut">{layerTitle(layer)}</p></div>
      <button type="button" className="sx-ib" onClick={copy} aria-label="Duplicate" title="Duplicate"><Icon name="copy"/></button><button type="button" className="sx-ib" onClick={remove} aria-label="Delete" title="Delete"><Icon name="trash"/></button></div>
    {layer.kind === 'text' ? <><textarea className="sx-in is-area" value={s.text ?? ''} rows={3} aria-label="Text" onChange={e => style({ text: e.target.value || ' ', ...(s.wordFrames && e.target.value.trim().split(/\s+/).length !== s.wordFrames.length ? { wordFrames: undefined } : {}) })} />
      <div className="sx-chips" role="group" aria-label="Ready-made looks">{lookNames.map(look => <button type="button" key={look} className="sx-chip" onClick={() => style(lookStyle(look))}>{lookLabels[look]}</button>)}</div>
      <Section title="Letters"><div className="sx-f"><span className="sx-l">Font</span><span className="sx-v"><FontPicker value={s.font ?? 'sans'} onPick={font => style({ font })} onInfo={setFontInfo} /></span></div>
      <Slider label="Size" value={Math.round((s.size ?? 0.06) * 1000) / 10} min={1} max={45} step={0.5} unit="%" onChange={n => style({ size: n / 100 })} />
      <Slider label="Weight" value={weightNumber(s.weight)} min={fontInfo?.weights[0] ?? 100} max={fontInfo?.weights[1] ?? 900} step={fontInfo?.variable ? 10 : 100} resetValue={700} onChange={n => style({ weight: n })} />
      <Slider label="Spacing" name="Letter spacing" value={Math.round((s.tracking ?? 0) * 1000) / 10} min={-12} max={50} step={0.5} resetValue={0} onChange={n => style({ tracking: n ? n / 100 : undefined })} />
      <Slider label="Line height" value={s.leading ?? 1.1} min={0.7} max={2} step={0.02} resetValue={1.1} onChange={n => style({ leading: n === 1.1 ? undefined : n })} />
      <Field label="Capitals"><Segments label="Capitals" value={s.uppercase ? 'upper' : 'typed'} options={[['typed', 'As typed'], ['upper', 'All caps']]} onChange={v => style({ uppercase: v === 'upper' })} /></Field>
      <Toggle label="Italic" checked={!!s.italic} onChange={on => style({ italic: on || undefined })} />
      <Toggle label="One word on a line" checked={!!s.stack} onChange={on => style({ stack: on || undefined })} />
      <Toggle label="Fit the width" checked={!!s.fit} onChange={on => style({ fit: on || undefined })} />
      <Toggle label="Typing cursor" checked={s.caret === 'line'} onChange={on => style({ caret: on ? 'line' : undefined })} />
      <Field label="Then change to"><input className="sx-in" aria-label="Then change to these words" placeholder="Nothing" title="Words with commas between them" value={(s.swapWords ?? []).join(', ')} onChange={e => { const words = e.target.value.split(',').map(w => w.trim()).filter(Boolean).slice(0, 12); style({ swapWords: words.length ? words : undefined }); }} /></Field>
      <Field label="Count up from"><input className="sx-in" type="number" aria-label="Count up from" placeholder="Off" value={s.countFrom ?? ''} onChange={e => style({ countFrom: e.target.value === '' ? undefined : Number(e.target.value) })} /></Field>
      <Slider label="Drift" value={Math.round((s.drift ?? 0) * 100)} min={-20} max={20} unit="%" resetValue={0} onChange={n => style({ drift: n ? n / 100 : undefined })} />
      <Field label="Font features"><input className="sx-in" aria-label="Font features" placeholder="ss01, tnum" value={(s.features ?? []).join(', ')} onChange={e => { const f = e.target.value.split(',').map(x => x.trim()).filter(x => /^[a-z0-9]{4}( [01])?$/.test(x)); style({ features: f.length ? f : undefined }); }} /></Field>
      </Section>
      <Section title="Colors">{color('Text', s.color, v => style({ color: v }))}{color('Blend', s.color2, v => style({ color2: v }), true)}{color('Box', s.background, v => style({ background: v }), true)}{color('Outline', s.stroke, v => style({ stroke: v, strokeWidth: v ? s.strokeWidth || 5 : 0 }), true)}{color('Accent', s.accent, v => style({ accent: v }), true)}<p className="sx-s">Put *stars* around a word to give it the accent color.</p>
        <Field label="Shadow"><StudioSelect aria-label="Shadow" value={s.shadow === true ? 'soft' : s.shadow || 'none'} onChange={v => style({ shadow: v === 'none' ? undefined : v as LayerStyle['shadow'] })}><option value="none">None</option><option value="soft">Soft</option><option value="lifted">Lifted</option><option value="glow">Glow</option><option value="hard">Hard</option></StudioSelect></Field></Section></>
    : layer.kind === 'notification' || layer.kind === 'card' || layer.kind === 'chips' ? <Section title="Content">
      {layer.kind === 'chips' ? <textarea className="sx-in is-area" rows={4} aria-label="One pill per line" value={(s.items ?? []).join('\n')} onChange={e => { const items = list(e.target.value); style({ items: items.length ? items : [' '] }); }} />
        : <>{layer.kind === 'notification' ? <div className="sx-group"><Field label="App"><input className="sx-in" value={s.app ?? ''} onChange={e => style({ app: e.target.value || undefined })} /></Field>
            <Field label="Icon"><input className="sx-in" value={s.icon ?? ''} maxLength={12} onChange={e => style({ icon: e.target.value || undefined })} /></Field></div> : null}
          <Field label="Title"><input className="sx-in" value={s.title ?? ''} onChange={e => style({ title: e.target.value || undefined })} /></Field>
          <textarea className="sx-in is-area" rows={2} aria-label="Message" value={s.text ?? ''} onChange={e => style({ text: e.target.value || ' ' })} /></>}
      {layer.kind === 'chips' ? <Slider label="One after another" value={s.stagger ?? 9} max={30}  onChange={n => style({ stagger: n })} /> : null}
      <Slider label="Size" value={Math.round((s.size ?? 0.026) * 1000) / 10} min={1} max={10} step={0.1} unit="%" onChange={n => style({ size: n / 100 })} />
      <Slider label="Float" value={Math.round((s.float ?? 0) * 1000)} max={40} unit="" resetValue={0} onChange={n => style({ float: n ? n / 1000 : undefined })} />
      <div>{layer.kind === 'chips' ? color('Pill', s.background, v => style({ background: v })) : null}{color('Text', s.color, v => style({ color: v }), true)}</div>
    </Section> : layer.kind === 'particles' ? <ParticlesSection layer={layer} style={style} />
    : layer.kind === 'code' && s.scene ? <Section title="Graphic">
      <small className="sx-s">Your agent made “{s.scene.name}”. Ask it to change how it moves. These are its settings.</small>
      <textarea key={s.scene.id} className="sx-in is-area" rows={5} aria-label="Graphic settings" spellCheck={false} style={{ fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 12 }} defaultValue={JSON.stringify(s.scene.props ?? {}, null, 2)}
        onBlur={e => { try { const props = JSON.parse(e.target.value || '{}'); if (props && typeof props === 'object' && !Array.isArray(props)) style({ scene: { ...s.scene!, props } }); } catch { /* keep the last valid settings */ } }} />
      <Toggle label="Cut at its edges" checked={!!s.clip} onChange={on => style({ clip: on || undefined })} /></Section>
    : layer.kind === 'icons' || layer.kind === 'waveform' || layer.kind === 'ring' ? <Section title={layerKindInfo[layer.kind].label}>
      {layer.kind === 'icons' ? <><textarea className="sx-in is-area" rows={4} aria-label="One icon per line" value={(s.items ?? []).join('\n')} onChange={e => { const items = list(e.target.value); style({ items: items.length ? items : ['note'] }); }} />
        <small className="sx-s">note · key · toggle · bubbles · dash · check · spark · play · film · cursor · mark</small>
        <Slider label="One after another" value={s.stagger ?? 9} max={40}  onChange={n => style({ stagger: n })} /></> : null}
      {layer.kind === 'waveform' ? <><div className="sx-group"><Field label="Look"><StudioSelect aria-label="Look" value={s.variant ?? 'bars'} onChange={v => style({ variant: v as LayerStyle['variant'] })}><option value="bars">Bars</option><option value="mirror">Bars + reflection</option><option value="dots">Dots</option><option value="line">Flowing lines</option><option value="radial">Radial</option></StudioSelect></Field>
          <Field label="Moves with"><StudioSelect aria-label="Moves with" value={s.source ?? 'synthetic'} onChange={v => style({ source: v as LayerStyle['source'] })}><option value="synthetic">A voice-like swell</option><option value="voice">The voice-over</option><option value="music">The music</option><option value="all">All audio</option></StudioSelect></Field></div>
        <Slider label="Bars" value={s.count ?? 48} min={4} max={120} onChange={n => style({ count: n })} />
        <Slider label="Gap" value={Math.round((s.gap ?? 0.45) * 100)} min={0} max={90} unit="%" resetValue={45} onChange={n => style({ gap: n / 100 })} />
        <Slider label="Roundness" value={Math.round((s.roundness ?? 1) * 100)} min={0} max={100} unit="%" resetValue={100} onChange={n => style({ roundness: n / 100 })} />
        <Slider label="Height" value={Math.round((s.amp ?? 1) * 100)} min={10} max={300} unit="%" resetValue={100} onChange={n => style({ amp: n / 100 })} />
        <Slider label="Speed" value={Math.round((s.speed ?? 1) * 100)} min={0} max={500} unit="%" resetValue={100} onChange={n => style({ speed: n / 100 })} />
        <Slider label="Glow" value={Math.round((s.glow ?? 0) * 100)} min={0} max={100} unit="%" resetValue={0} onChange={n => style({ glow: n ? n / 100 : undefined })} />
        {s.variant === 'line' ? <Slider label="Line" value={s.strokeWidth ?? 3} min={1} max={14} step={0.5} onChange={n => style({ strokeWidth: n })} /> : null}
        <Toggle label="Travelling peak" checked={!!s.spike} onChange={on => style({ spike: on || undefined })} /></> : null}
      {layer.kind === 'ring' ? <Slider label="Line" value={s.strokeWidth ?? 4} min={1} max={16} onChange={n => style({ strokeWidth: n })} /> : null}
      <div>{color(layer.kind === 'icons' ? 'Icons' : 'Color', s.color, v => style({ color: v }))}{layer.kind === 'icons' ? color('Accent', s.accent, v => style({ accent: v }), true) : null}{layer.kind === 'waveform' ? color('Gradient to', s.color2, v => style({ color2: v }), true) : null}</div>
    </Section> : layer.kind === 'background' ? <Section title="Fill">
      <div className="sx-group"><Field label="Kind"><StudioSelect aria-label="Fill kind" value={s.fill ?? 'mesh'} onChange={v => style({ fill: v as LayerStyle['fill'] })}>
        {(['mesh', 'glow', 'gradient', 'solid', 'image'] as const).map(fill => <option key={fill} value={fill} disabled={fill === 'image' && !project.assets.some(a => a.kind === 'image')}>{fill[0]!.toUpperCase() + fill.slice(1)}</option>)}</StudioSelect></Field>
        {s.fill === 'image' ? <Field label="Picture"><StudioSelect aria-label="Picture" value={layer.assetId ?? ''} onChange={v => set({ assetId: v || undefined })}><option value="">—</option>{project.assets.filter(a => a.kind === 'image').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</StudioSelect></Field> : null}</div>
      <div>{color('Color', s.color, v => style({ color: v }))}{color('Second', s.color2, v => style({ color2: v }), true)}</div>
      {s.fill === 'image' ? <Slider label="Blur" value={s.blur ?? 0} max={120} unit=" px" onChange={n => style({ blur: n })} /> : null}
    </Section> : layer.kind === 'image' ? <Section title="Image">
      <Field label="Picture"><StudioSelect aria-label="Picture" value={layer.assetId ?? ''} onChange={v => set({ assetId: v || undefined })}>{project.assets.filter(a => a.kind === 'image').map(a => <option key={a.id} value={a.id}>{a.name}</option>)}</StudioSelect></Field>
      <Slider label="Corners" value={s.radius ?? 0} max={500} unit=" px" onChange={n => style({ radius: n })} />
      <Slider label="Float" value={Math.round((s.float ?? 0) * 1000)} max={40} unit="" resetValue={0} onChange={n => style({ float: n ? n / 1000 : undefined })} />
    </Section> : layer.kind === 'blur' ? <Section title="Blur">
      <Slider label="Strength" value={s.blur ?? 24} min={4} max={80} unit=" px" onChange={n => style({ blur: n })} />
      <Slider label="Corners" value={s.radius ?? 16} max={200} unit=" px" onChange={n => style({ radius: n })} />
    </Section> : <Section title="Look">
      <div>{layer.kind !== 'spotlight' ? color('Color', s.stroke, v => style({ stroke: v, ...(layer.kind === 'highlight' && v ? { background: `${v}55` } : {}) })) : null}{layer.kind === 'box' ? color('Fill', s.background, v => style({ background: v }), true) : null}</div>
      {layer.kind !== 'spotlight' ? <Slider label="Line" value={s.strokeWidth ?? 6} max={40} unit=" px" onChange={n => style({ strokeWidth: n })} /> : null}
      {layer.kind !== 'arrow' ? <Slider label="Corners" value={s.radius ?? 12} max={200} unit=" px" onChange={n => style({ radius: n })} /> : <Slider label="Bend" value={Math.round((s.curve ?? 0.2) * 100)} min={-100} max={100} unit="%" onChange={n => style({ curve: n / 100 })} />}
      {layer.kind === 'spotlight' ? <Slider label="Dim" value={Math.round((s.dim ?? 0.65) * 100)} max={100} unit="%" onChange={n => style({ dim: n / 100 })} /> : null}
    </Section>}
    {/* Where it sits, how big and how turned are done on the preview (PreviewLayerControls; Liam, 11-24: "make sure I
        can do all this on the screen like rotate and move and resize and no need for these controls"). Opacity can't be
        shown on the picture, so it stays here. */}
    <Section title="See-through">
      <Slider label="See-through" name="Opacity" value={Math.round(layer.opacity * 100)} max={100} unit="%" resetValue={100} onChange={n => set({ opacity: n / 100 })} />
      <Toggle label="Behind the person" hint="Your words, or a new background, go behind who’s in the video" checked={!!layer.behind} onChange={on => set({ behind: on || undefined })} />
      {layer.behind && !project.cutouts?.length && studioCan('cutouts') ? <SubjectCutout projectId={project.id} /> : null}
    </Section>
    {/* In a platform format the picture is reframed and its handles step aside (PreviewLayerControls), so where the
        layer sits, its size and its turn are set here there; in Original they are done on the picture. */}
    {project.delivery?.format && project.delivery.format !== 'original' ? <Section title="Position">
      <small className="sx-s">In a platform format these are set here. In Original, drag the layer on the picture.</small>
      <div className="sx-group"><Slider label={layer.kind === 'arrow' ? 'Tip ←→' : '←→'} value={Math.round(layer.x * 100)} min={-20} max={120} unit="%" onChange={n => set({ x: n / 100 })} />
        <Slider label={layer.kind === 'arrow' ? 'Tip ↑↓' : '↑↓'} value={Math.round(layer.y * 100)} min={-20} max={120} unit="%" onChange={n => set({ y: n / 100 })} />
        {layer.kind === 'arrow' ? <><Slider label="Start ←→" value={Math.round((s.fromX ?? layer.x - 0.2) * 100)} min={-20} max={120} unit="%" onChange={n => style({ fromX: n / 100 })} />
          <Slider label="Start ↑↓" value={Math.round((s.fromY ?? layer.y - 0.2) * 100)} min={-20} max={120} unit="%" onChange={n => style({ fromY: n / 100 })} /></>
          : <><Slider label="Width" value={Math.round(layer.width * 100)} min={1} max={150} unit="%" onChange={n => set({ width: n / 100 })} />
            {layer.kind !== 'text' ? <Slider label="Height" value={Math.round(layer.height * 100)} min={1} max={150} unit="%" onChange={n => set({ height: n / 100 })} /> : null}</>}
        <Slider label="Rotation" value={Math.round(layer.rotate)} min={-180} max={180} unit="°" resetValue={0} onChange={n => set({ rotate: n })} /></div>
    </Section> : null}
    <Section title="When and how it moves">
      <div className="sx-pair"><NumberField label="Starts at" name="Starts at, in seconds" unit="s" value={layer.startFrame / fps} max={(layer.endFrame - 1) / fps} step={0.05} onChange={n => { const v = Math.round(n * fps); if (v >= 0 && v < layer.endFrame) set({ startFrame: v }); }} />
        <NumberField label="Ends at" name="Ends at, in seconds" unit="s" value={layer.endFrame / fps} min={(layer.startFrame + 1) / fps} max={36000} step={0.05} onChange={n => { const v = Math.round(n * fps); if (v > layer.startFrame) set({ endFrame: v }); }} /></div>
      {anim('enter')}{anim('exit')}
    </Section>
    {layer.automation.length ? <Section title="Curves you can draw">{layer.automation.map(lane => <div className="sx-row" key={lane.param}><span className="sx-main sx-t">{layerParamInfo(layer, lane.param).label}</span><span className="sx-s">{lane.points.length} point{lane.points.length === 1 ? '' : 's'}</span>
      <button type="button" className="sx-b is-sm is-quiet" onClick={() => change(p => ({ ...p, layers: (p.layers ?? []).map(item => item.id === layerId ? setLayerLane(item, lane.param, []) : item) }))}>Clear</button></div>)}</Section>
      : <Fold title="Curves you can draw"><p className="sx-s">Press A on the timeline, pick what changes at the start of this row, then draw it.</p></Fold>}
  </div>;
}

/** Runs macOS Vision on the project's camera footage so "behind" layers have a subject to sit behind. */
function SubjectCutout({ projectId }: { projectId: string }) {
  const [state, setState] = useState<{ progress: number; note: string; error?: string } | null>(null), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const start = async (mode: 'person' | 'subject') => {
    setState({ progress: 0, note: 'Starting…' });
    try {
      const { job } = await request<{ job: { id: string } }>(`/api/account/studio/projects/${encodeURIComponent(projectId)}/cutouts`, { mode });
      for (;;) { await new Promise(done => setTimeout(done, 1000)); if (!alive.current) return;
        const { job: now } = await request<{ job: { status: string; progress: number; logs: string[]; error?: string } }>(`/api/account/studio/jobs/${job.id}`);
        if (now.status === 'completed') { setState({ progress: 1, note: 'Done. The editor reloads the video with the cut-out' }); return; }
        if (now.status !== 'running') throw new Error(now.error ?? now.status);
        setState({ progress: now.progress, note: now.logs.at(-1) ?? '' }); }
    } catch (error) { if (alive.current) setState({ progress: 0, note: '', error: error instanceof Error ? error.message : String(error) }); }
  };
  return <div className="sx-group">
    <p className="sx-s">Your camera video needs a cut-out first. It takes about as long as the video.</p>
    {state && !state.error ? <><progress className="transcription-progress" aria-label="Cut-out" value={state.progress} max={1} /><p className="sx-s" role="status">{Math.round(state.progress * 100)}% {state.note}</p></>
      : <div className="sx-row"><button type="button" className="sx-b is-sm" onClick={() => void start('person')}>Cut out the person</button><button type="button" className="sx-b is-sm" onClick={() => void start('subject')}>Cut out anything</button></div>}
    {state?.error ? <p className="sx-s is-red" role="alert">{state.error}</p> : null}
  </div>;
}


/** Particles: dot count, motion blur, and the shapes in order (edited as JSON — each {at, shape, x, y, …}). */
function ParticlesSection({ layer, style }: { layer: EditorLayer; style: (patch: Partial<LayerStyle>) => void }) {
  const s = layer.style, [draft, setDraft] = useState(() => JSON.stringify(s.forms ?? [], null, 1)), [error, setError] = useState('');
  useEffect(() => { setDraft(JSON.stringify(layer.style.forms ?? [], null, 1)); setError(''); }, [layer.id, layer.style.forms]);
  const commit = () => { try { const forms = ParticleFormSchema.array().max(40).parse(JSON.parse(draft)); style({ forms: [...forms].sort((a, b) => a.at - b.at) }); setError(''); }
    catch (e) { setError(e instanceof Error ? e.message.slice(0, 200) : 'Not valid'); } };
  return <Section title="Particles">
    <Slider label="Dots" value={s.count ?? 40} min={4} max={120} onChange={n => style({ count: n })} />
    <Slider label="Motion blur" value={Math.round((s.motionBlur ?? 1) * 100)} max={300} unit="%" resetValue={100} onChange={n => style({ motionBlur: n / 100 })} />
    <p className="sx-s">Shapes in order. “at” is seconds from its start; a shape is scatter, line, wave, bars, points, ring or point.</p>
    <textarea className="sx-in is-area" rows={10} spellCheck={false} style={{ fontFamily: 'ui-monospace, monospace', fontSize: 11 }} value={draft} onChange={e => setDraft(e.target.value)} onBlur={commit} aria-label="Particle shapes" />
    {error ? <small className="sx-s" role="alert">{error}</small> : <small className="sx-s">{(s.forms ?? []).map(f => `${f.at}s ${f.shape}`).join(' → ')}</small>}
  </Section>;
}
