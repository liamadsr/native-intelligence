'use client'

/**
 * Make it yours: the Look tab of the agent's window (./agent-window.tsx). A
 * color, a hat and the hat's color at the left; at the right the agent as it
 * will be, with its name to type over. Nothing is saved here: the window's
 * footer saves the look and the name together.
 *
 * A swatch is the orb itself in that color, so what someone picks is what
 * they get. Design: "Make it yours" in the master design file.
 */
import { useId, useState, type ReactNode } from 'react'
import { cn } from '@/lib/utils'
import { ASSISTANT_NAME_MAX } from '@/lib/voice/assistant-name'
import type { OrbLook } from '@/lib/agent-orb/orb-look'
import { AgentOrb } from './agent-orb'
import { COLORS, HATS, WEAR } from './ni-orb'

const HAT_NAMES: Record<OrbLook['hat'], string> = { none: 'None', beret: 'Beret', beanie: 'Beanie' }
const WEAR_NAMES: Record<OrbLook['wear'], string> = { black: 'Black', teal: 'Teal', sky: 'Sky blue', violet: 'Violet', coral: 'Coral', gold: 'Gold', white: 'White' }
const keys = <T extends object>(all: T) => Object.keys(all) as (keyof T)[]

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** One choice: the orb with it on, and its name. */
function Tile({ look, label, picked, onPick }: { look: OrbLook; label: string; picked: boolean; onPick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      onClick={onPick}
      className={cn(
        // Its light passes under the name, so nothing here clips.
        'flex h-[82px] min-w-0 flex-col items-center rounded-xl border-[1.5px] pt-3 text-xs leading-[14px] transition-colors',
        FOCUS,
        picked ? 'border-foreground font-medium text-foreground' : 'border-transparent bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground',
      )}
    >
      <AgentOrb state="resting" size={40} look={look} />
      <span className="relative mt-1.5 whitespace-nowrap">{label}</span>
    </button>
  )
}

function Label({ children }: { children: ReactNode }) {
  return <p className="mb-1.5 mt-3.5 text-xs text-muted-foreground">{children}</p>
}

const STEPS = [
  { id: 'color', label: 'Color' },
  { id: 'hat', label: 'Hat' },
] as const

export function AgentOrbEditor({
  look,
  onLookChange,
  name,
  onNameChange,
  error,
  onSubmit,
}: {
  look: OrbLook
  onLookChange: (look: OrbLook) => void
  name: string
  onNameChange: (name: string) => void
  /** Why it can't be saved, under the name. */
  error: string | null
  /** Enter in the name: save. */
  onSubmit: () => void
}) {
  const [step, setStep] = useState<(typeof STEPS)[number]['id']>('color')
  const errorId = useId()
  return (
    <div className="flex flex-col-reverse gap-4 sm:grid sm:grid-cols-[minmax(0,1fr)_200px]">
      <div>
        <div className="flex gap-1.5">
          {STEPS.map((s) => (
            <button
              key={s.id}
              type="button"
              aria-pressed={step === s.id}
              data-look-step={s.id}
              onClick={() => setStep(s.id)}
              className={cn(
                'rounded-full px-3 py-1 text-xs transition-colors',
                FOCUS,
                step === s.id ? 'bg-foreground font-medium text-background' : 'bg-muted/60 text-muted-foreground hover:bg-muted hover:text-foreground',
              )}
            >
              {s.label}
            </button>
          ))}
        </div>
        {step === 'color' ? (
          <div role="group" aria-label="Color" data-look-panel="color">
            <Label>Color</Label>
            <div className="grid grid-cols-4 gap-1.5 sm:grid-cols-5">
              {keys(COLORS).map((color) => (
                <Tile
                  key={color}
                  look={{ ...look, color, hat: 'none' }}
                  label={COLORS[color].name}
                  picked={look.color === color}
                  onPick={() => onLookChange({ ...look, color })}
                />
              ))}
            </div>
          </div>
        ) : (
          <div data-look-panel="hat">
            <Label>Hat</Label>
            <div role="group" aria-label="Hat" className="grid grid-cols-4 gap-1.5 sm:grid-cols-5">
              {HATS.map((hat) => (
                <Tile key={hat} look={{ ...look, hat }} label={HAT_NAMES[hat]} picked={look.hat === hat} onPick={() => onLookChange({ ...look, hat })} />
              ))}
            </div>
            <fieldset disabled={look.hat === 'none'} className="disabled:opacity-35">
              <Label>Hat color</Label>
              <div role="group" aria-label="Hat color" className="flex flex-wrap gap-2.5 p-1">
                {keys(WEAR).map((wear) => (
                  <button
                    key={wear}
                    type="button"
                    aria-pressed={look.wear === wear}
                    aria-label={WEAR_NAMES[wear]}
                    title={WEAR_NAMES[wear]}
                    onClick={() => onLookChange({ ...look, wear })}
                    style={{ backgroundColor: WEAR[wear] }}
                    className={cn(
                      'size-[22px] rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background',
                      look.wear === wear && look.hat !== 'none' ? 'ring-2 ring-foreground ring-offset-2 ring-offset-background' : 'shadow-[inset_0_0_0_1px_rgba(127,127,127,0.35)]',
                    )}
                  />
                ))}
              </div>
            </fieldset>
          </div>
        )}
      </div>
      <div className="flex flex-col items-center rounded-2xl border border-border px-2 pb-3 pt-9 sm:self-start sm:pt-10">
        <AgentOrb state="resting" size={96} look={look} />
        <label className="mt-8 block w-full px-2 text-center">
          <span className="mb-1 block text-xs text-muted-foreground">Name</span>
          <input
            value={name}
            onChange={(e) => onNameChange(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.nativeEvent.isComposing) onSubmit()
            }}
            // Room past the limit, as Settings has: a long or padded name is explained, not cut short.
            maxLength={ASSISTANT_NAME_MAX + 10}
            aria-invalid={error ? true : undefined}
            aria-describedby={error ? errorId : undefined}
            data-agent-name=""
            className="w-full rounded-md border bg-transparent px-2 py-1.5 text-center text-sm font-medium text-foreground transition-colors focus:border-ring focus:outline-none"
          />
        </label>
        {error && (
          <p id={errorId} role="alert" className="mt-2 text-center text-xs text-destructive">
            {error}
          </p>
        )}
        {/* A phone keeps its room for the choices. */}
        <div className="mt-6 hidden w-full grid-cols-3 text-xs text-muted-foreground sm:grid">
          {([['working', 'Working'], ['needs', 'Needs you'], ['done', 'Done']] as const).map(([state, label]) => (
            <div key={state} className="flex flex-col items-center gap-2.5 whitespace-nowrap">
              <AgentOrb state={state} size={40} look={look} />
              {label}
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}
