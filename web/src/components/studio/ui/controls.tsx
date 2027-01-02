import { studioPortal } from '../studio-env';
import React from 'react';
import * as DialogPrimitive from '@radix-ui/react-dialog';
import { DialogOverlay } from '@/components/ui/dialog';
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';
import { STUDIO_SELECT_Z } from '@/lib/layers';
import { Icon, type IconName } from './icons';

export function IconButton({ icon, label, ...props }: {icon: IconName; label: string} & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" title={label} aria-label={label} {...props}><Icon name={icon}/></button>;
}
/** One setting on one line: its name, a slider, the value, and a way back once it was changed. `name`: said in full to a screen reader where the shown label is short. */
export function Slider({label, name = label, value, min = 0, max, step = 1, unit = '', resetValue, onChange}: {label: string; name?: string; value: number; min?: number; max: number; step?: number; unit?: string; resetValue?:number; onChange: (n: number) => void}) {
  const inputId=React.useId(),reset=Math.min(max,Math.max(min,resetValue??min)),at=max>min?Math.min(100,Math.max(0,(value-min)/(max-min)*100)):0;
  return <div className="sx-f sx-slide"><label className="sx-l" htmlFor={inputId}>{label}</label><span className="sx-v"><input id={inputId} className="sx-range" type="range" aria-label={name} style={{['--at' as string]:`${at}%`}} value={value} min={min} max={max} step={step} onKeyDown={e=>{if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown','Home','End','PageUp','PageDown'].includes(e.key))e.stopPropagation();}} onChange={(e) => onChange(Number(e.target.value))}/><output>{Math.round(value * 100) / 100}{unit}</output><button type="button" className="sx-back" title={`Reset ${name}`} aria-label={`Reset ${name}`} disabled={value===reset} onClick={()=>onChange(reset)}><Icon name="undo" size={14}/></button></span></div>;
}
export function NumberField({label, name = label, value, min = 0, max, step = .1, unit, onChange}: {label: string; name?: string; value: number; min?: number; max: number; step?: number; unit?: string; onChange: (n: number) => void}) {
  return <label className="sx-f sx-num"><span className="sx-l">{label}</span><span className="sx-in"><input type="number" aria-label={name} min={min} max={max} step={step} value={Math.round(value * 1000) / 1000} onChange={(e) => { if (e.target.value !== '') { const n = Number(e.target.value); if (Number.isFinite(n)) onChange(Math.min(max, Math.max(min, n))); } }}/>{unit ? <i>{unit}</i> : null}</span></label>;
}
export function Toggle({label, name = label, checked, onChange, disabled, mixed, hint}: {label: React.ReactNode; name?: React.ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean; mixed?: boolean; hint?: string}) {
  return <label className="sx-f sx-switch"><span className="sx-main">{label}{hint ? <small className="sx-s">{hint}</small> : null}</span><input className="toggle" type="checkbox" role={mixed ? undefined : 'switch'} aria-label={typeof name === 'string' ? name : undefined} aria-checked={mixed ? 'mixed' : checked} checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)}/></label>;
}
/** A setting's name beside its control (a list, a field, a color). */
export function Field({label, children}: {label: string; children: React.ReactNode}) {
  return <label className="sx-f"><span className="sx-l">{label}</span><span className="sx-v">{children}</span></label>;
}
/** Two to four choices in one pill. */
export function Segments<T extends string>({label, value, options, onChange, disabled}: {label: string; value: T | null; options: readonly (readonly [T, string])[]; onChange: (value: T) => void; disabled?: boolean}) {
  return <span className="sx-seg" role="group" aria-label={label}>{options.map(([id, words]) => <button type="button" key={id} aria-pressed={value === id} disabled={disabled} onClick={() => onChange(id)}>{words}</button>)}</span>;
}
/** A group of settings under a small heading. */
export function Section({title, children, end}: {title?: string; children: React.ReactNode; end?: React.ReactNode}) {
  return <section className="sx-sec">{title ? <div className="sx-row"><h3 className="sx-h">{title}</h3>{end ? <span className="sx-push">{end}</span> : null}</div> : null}{children}</section>;
}
/** Settings most people never open. */
export function Fold({title, children, open}: {title: string; children: React.ReactNode; open?: boolean}) {
  return <details className="sx-sec sx-folded" open={open}><summary><Icon name="chevronRight" size={14}/><h3 className="sx-h">{title}</h3></summary><div>{children}</div></details>;
}
/**
 * A Studio dialog, made the way the app makes its dialogs (src/components/ui/dialog): Radix's dialog, its overlay
 * over the whole window (the card's title bar and the app around it included, not only the Studio), Escape and a
 * click outside close it, the focus stays inside while it is open and goes back to where it was after. It is drawn
 * in the Studio's own layer at the end of the document (studioPortal), which wears the Studio's class, so the
 * Studio's stylesheet reaches it; inside the Studio's card it would only dim the card.
 *
 * `description`: one line under the title, read out with it. `className`: the dialog's own section of studio.css.
 * The focus goes to the content's `data-autofocus` control when it opens (its primary or safe action), else to the
 * dialog itself: never to a Cancel, a Discard or Close.
 */
/** What a dialog's content marks as where the focus goes when it opens (an enabled control). */
export const AUTOFOCUS = '[data-autofocus]:not(:disabled)';

export function Modal({title, description, close, children, wide, className}: {title: string; description?: React.ReactNode; close: () => void; children: React.ReactNode; wide?: boolean; className?: string}) {
  const container = typeof document === 'undefined' ? null : studioPortal();
  // Where the focus was when it opened, to give it back when it closes (the Studio opens these from its own buttons
  // and menus, not from a Radix trigger, so Radix has nothing of its own to return to).
  const [opener] = React.useState(() => typeof document === 'undefined' ? null : document.activeElement as HTMLElement | null);
  return <DialogPrimitive.Root open onOpenChange={open => { if (!open) close(); }}>
    <DialogPrimitive.Portal container={container}>
      <DialogOverlay className="st-dialog-overlay" />
      <DialogPrimitive.Content className={cn('modal', wide && 'modal-wide', className)} {...(description ? {} : { 'aria-describedby': undefined })} onOpenAutoFocus={event => {
        // The control the dialog names (`data-autofocus`: its primary or safe action), else the dialog itself, so
        // Enter or Space never lands on Cancel, Discard or Close by accident.
        event.preventDefault();
        const content = event.currentTarget as HTMLElement;
        (content.querySelector<HTMLElement>(AUTOFOCUS) ?? content).focus({ preventScroll: true });
      }} onCloseAutoFocus={event => { event.preventDefault(); if (opener?.isConnected) opener.focus({ preventScroll: true }); }}>
        <div className="modal-heading"><div className="modal-titles"><DialogPrimitive.Title asChild><h2>{title}</h2></DialogPrimitive.Title>{description ? <DialogPrimitive.Description className="modal-description">{description}</DialogPrimitive.Description> : null}</div></div>
        {children}
        {/* Last, as the app's dialogs have it: opening one puts the focus on its first control, not on Close. */}
        <DialogPrimitive.Close asChild><IconButton icon="close" label="Close dialog" className="modal-close"/></DialogPrimitive.Close>
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  </DialogPrimitive.Root>;
}
export function Waveform({values}: {values: number[]}) {
  if (!values.length) return null;
  return <svg className="waveform" viewBox={`0 0 ${values.length} 32`} preserveAspectRatio="none" aria-label="Recorded audio waveform"><path d={`M0 32 ${values.map((v,i) => `L${i} ${32 - v * 29}`).join(' ')} L${values.length} 32Z`} fill="currentColor"/></svg>;
}

/*
 * The app's Select (src/components/ui/select), written like the system's: the options are plain <option> and <optgroup>
 * elements, read as data (never drawn), so a call site keeps its option list as it was. Its list opens in the app's
 * layer on the page, above the Studio's layer and so its dialogs and popovers (src/lib/layers.ts), and never cut
 * by the Studio's card. `size`: 'compact' (28px, 12px text) in the editor's dense rows, 'normal' (the app's 36px) on
 * page-like screens and in dialogs; a compact one on a page-like screen grows to the page's field (studio.css), and its
 * list takes the size of the text it opened from. An option with `data-dot` shows a dot before its text; the attribute's value
 * says what the dot means to a screen reader (the automation pickers: "has automation").
 */
type StudioChoice = { value: string; label: React.ReactNode; text: string; disabled: boolean; dot?: string };
type StudioChoiceGroup = { label?: string; choices: StudioChoice[] };
type OptionProps = { value?: string | number; disabled?: boolean; children?: React.ReactNode; label?: string; 'data-dot'?: string | boolean };
/** Radix refuses an item whose value is the empty string, which the Studio uses for "none"; it travels as this instead. */
const EMPTY_CHOICE = '__studio-empty__';
const textOf = (node: React.ReactNode): string => typeof node === 'string' || typeof node === 'number' ? String(node) : Array.isArray(node) ? node.map(textOf).join('') : React.isValidElement<{ children?: React.ReactNode }>(node) ? textOf(node.props.children) : '';
export function readChoices(children: React.ReactNode): StudioChoiceGroup[] {
  const groups: StudioChoiceGroup[] = [];
  const add = (choice: StudioChoice) => { const last = groups.at(-1); if (last && last.label === undefined) last.choices.push(choice); else groups.push({ choices: [choice] }); };
  const visit = (nodes: React.ReactNode, into?: StudioChoiceGroup) => React.Children.forEach(nodes, node => {
    if (!React.isValidElement<OptionProps>(node)) return;
    if (node.type === React.Fragment) return visit(node.props.children, into);
    if (node.type === 'optgroup') { const group: StudioChoiceGroup = { label: node.props.label ?? '', choices: [] }; groups.push(group); visit(node.props.children, group); return; }
    if (node.type !== 'option') return;
    const { value, disabled, children: label, 'data-dot': dot } = node.props, text = textOf(label);
    const choice: StudioChoice = { value: String(value ?? text), label, text, disabled: !!disabled, ...(dot ? { dot: typeof dot === 'string' ? dot : 'marked' } : {}) };
    if (into) into.choices.push(choice); else add(choice);
  });
  visit(children);
  return groups;
}
function ChoiceLabel({ choice }: { choice: StudioChoice }) {
  return <>{choice.dot ? <><span aria-hidden="true" className="mr-1.5 inline-block size-1.5 shrink-0 rounded-full bg-current align-middle" /><span className="sr-only">{choice.dot}: </span></> : null}{choice.label}</>;
}
/** Whether one of these lists is open: a popover's outside-click closer leaves the pointer to it. */
export const studioSelectOpen = () => typeof document !== 'undefined' && !!document.querySelector('[data-studio-select-list][data-state="open"]');
export function StudioSelect({ value, onChange, children, size = 'compact', disabled, className, id, title, 'aria-label': ariaLabel, 'aria-labelledby': labelledBy }: {
  value: string | number; onChange: (value: string) => void; children: React.ReactNode; size?: 'compact' | 'normal'; disabled?: boolean; className?: string; id?: string; title?: string; 'aria-label'?: string; 'aria-labelledby'?: string;
}) {
  const groups = readChoices(children), all = groups.flatMap(group => group.choices);
  // As the system's select does, a value that is none of the options shows the first one.
  const chosen = all.find(choice => choice.value === String(value)) ?? all[0];
  const trigger = React.useRef<HTMLButtonElement>(null), [listSize, setListSize] = React.useState(size);
  const encode = (v: string) => v === '' ? EMPTY_CHOICE : v, compact = listSize === 'compact';
  const opening = (open: boolean) => { if (open && trigger.current) setListSize(parseFloat(getComputedStyle(trigger.current).fontSize) >= 14 ? 'normal' : 'compact'); };
  const item = (choice: StudioChoice, key: string) => <SelectItem key={key} value={encode(choice.value)} disabled={choice.disabled} textValue={choice.text} className={compact ? 'text-xs' : undefined}><ChoiceLabel choice={choice} /></SelectItem>;
  return <Select value={chosen ? encode(chosen.value) : undefined} disabled={disabled} onOpenChange={opening} onValueChange={next => onChange(next === EMPTY_CHOICE ? '' : next)}>
    <SelectTrigger ref={trigger} id={id} title={title} aria-label={ariaLabel} aria-labelledby={labelledBy} className={cn('st-select', size === 'compact' ? 'st-select-compact' : 'st-select-normal', className)}>
      <SelectValue>{chosen ? <ChoiceLabel choice={chosen} /> : null}</SelectValue>
    </SelectTrigger>
    <SelectContent data-studio-select-list="" style={{ zIndex: STUDIO_SELECT_Z }} className="max-h-[min(var(--radix-select-content-available-height),24rem)]">
      {groups.map((group, g) => group.label === undefined ? group.choices.map((choice, i) => item(choice, `${g}-${i}`))
        : <SelectGroup key={g}><SelectLabel className={compact ? 'text-xs' : undefined}>{group.label}</SelectLabel>{group.choices.map((choice, i) => item(choice, `${g}-${i}`))}</SelectGroup>)}
    </SelectContent>
  </Select>;
}
