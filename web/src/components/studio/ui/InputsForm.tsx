// "Cameras and mic": every camera that records (all at once, each to a file of its own), the microphone and the count.
// One form in two places: opened from Scenes (Storyboard.tsx), and from Change in the Record window (RecordDialog.tsx).
import React from 'react';
import { cameraSlots, type CameraSlot, type TrackInputs } from '@/lib/studio/engine/storyboard';
import type { DesktopApp, DeviceOption } from '../record';
import { COUNTDOWN_SECONDS, matchDevice } from '../record/inputs';
import { CameraPicture } from './CameraPictures';
import { StudioSelect } from './controls';

export const INPUTS_LINE = 'Every camera you choose records at the same time.';
/** The devices to choose from. `apps` null: a browser's own picker chooses the screen; undefined: the screen is chosen elsewhere. */
export type InputLists = { cameras: DeviceOption[]; microphones: DeviceOption[]; apps?: DesktopApp[] | null };
const own = (list: DeviceOption[]) => list.find(d => d.isDefault);
const computer = () => typeof navigator !== 'undefined' && /Mac/.test(navigator.userAgent) ? 'Mac' : 'computer';
const OWN = 'own';

export function InputsForm({ inputs, set, lists, pictures }: { inputs: TrackInputs; set: (patch: Partial<TrackInputs>) => void; lists: InputLists | null; /** Show each chosen camera's live picture. */ pictures: boolean }) {
  const cams = (lists?.cameras ?? []).filter(c => !/Desk View/i.test(c.name)), mics = lists?.microphones ?? [], chosen = inputs.cameras;
  const apps = lists?.apps ? [...new Map(lists.apps.filter(a => a.windows.length).map(a => [a.bundleId, a])).values()] : null;
  const row = (label: string, note: string, control: React.ReactNode) => <div className="sx-f"><span>{label}{note ? <small className="sx-s">{note}</small> : null}</span><span className="sx-v">{control}</span></div>;
  const pick = (slot: CameraSlot, value: string) => {
    // With none chosen the computer's own camera records: choosing another one keeps it, as camera A.
    const first = own(cams), cameras: NonNullable<TrackInputs['cameras']> = chosen ? { ...chosen } : first && slot !== 'A' && first.id !== value ? { A: { deviceId: first.id, name: first.name } } : {};
    const others = Object.keys(cameras).some(s => s !== slot);
    if (value === OWN && !others) { set({ cameras: undefined }); return; }
    const device = value === OWN ? first : cams.find(c => c.id === value);
    if (device) cameras[slot] = { deviceId: device.id, name: device.name }; else delete cameras[slot];
    set({ cameras });
  };
  const camera = (slot: CameraSlot) => {
    const saved = chosen?.[slot], now = saved ? matchDevice(cams, saved) : undefined, byDefault = slot === 'A' && !chosen;
    const value = saved ? now?.id ?? saved.deviceId : byDefault ? OWN : '', shown = now ?? (byDefault ? own(cams) : undefined);
    const used = (id: string) => cameraSlots.some(s => s !== slot && chosen?.[s] && matchDevice(cams, chosen[s]!)?.id === id);
    return <React.Fragment key={slot}>{row(`Camera ${slot}`, slot === 'A' ? 'the main one' : '', <>
      <StudioSelect size="normal" aria-label={`Camera ${slot}`} value={value} onChange={v => pick(slot, v)}>
        {slot === 'A' ? <option value={OWN}>{`Same as your ${computer()}${own(cams) ? ` (${own(cams)!.name})` : ''}`}</option> : null}
        <option value="">Not used</option>{saved && !now ? <option value={saved.deviceId}>{`${saved.name}, not connected`}</option> : null}
        {cams.map(c => <option key={c.id} value={c.id} disabled={used(c.id)}>{c.name}</option>)}</StudioSelect>
      {pictures && shown ? <CameraPicture camera={{ slot, name: shown.name, deviceId: shown.id }} open /> : null}</>)}</React.Fragment>;
  };
  const mic = inputs.microphone, micNow = mic ? matchDevice(mics, mic) : undefined;
  return <div className="sx-form">
    {cameraSlots.map(camera)}
    {lists?.apps === undefined && lists ? null : row('Screen', '', apps ? <StudioSelect size="normal" aria-label="Screen" value={inputs.screen?.bundleId ?? ''} onChange={v => { const app = apps.find(a => a.bundleId === v); set({ screen: app ? { bundleId: app.bundleId, appName: app.appName } : undefined }); }}>
      <option value="">Pick an app to record</option>{inputs.screen?.bundleId && !apps.some(a => a.bundleId === inputs.screen!.bundleId) ? <option value={inputs.screen.bundleId}>{`${inputs.screen.appName}, not open`}</option> : null}
      {apps.map(a => <option key={a.bundleId} value={a.bundleId}>{a.appName}</option>)}</StudioSelect> : <span className="sx-s">{lists ? 'Your browser asks when you record' : 'Looking…'}</span>)}
    {row('Microphone', '', <StudioSelect size="normal" aria-label="Microphone" value={mic ? micNow?.id ?? mic.deviceId : ''} onChange={v => { const found = mics.find(m => m.id === v); set({ microphone: found ? { deviceId: found.id, name: found.name } : undefined }); }}>
      <option value="">{`Same as your ${computer()}${own(mics) ? ` (${own(mics)!.name} now)` : ''}`}</option>{mic && lists && !micNow ? <option value={mic.deviceId}>{`${mic.name}, not connected`}</option> : null}
      {mics.map(m => <option key={m.id} value={m.id}>{m.name}</option>)}</StudioSelect>)}
    {row('Countdown', '', <div className="sx-seg" role="group" aria-label="Countdown">{[5, 3, 0].map(n => <button type="button" key={n} aria-pressed={(inputs.countdown ?? COUNTDOWN_SECONDS) === n} onClick={() => set({ countdown: n })}>{n ? `${n} s` : 'None'}</button>)}</div>)}
  </div>;
}
