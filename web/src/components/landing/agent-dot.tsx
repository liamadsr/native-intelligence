/**
 * The agent, as the blue dot that draws its day (hero-day.tsx).
 *
 * ITS OWN COMPONENT SO IT CAN BE SWAPPED. It is being redesigned as an orb
 * with states of its own. Whatever replaces it only has to fill the box it is
 * given, a square the dot touches on all four sides (the glow reaches past
 * it), and take `state`. The section moves and sizes that box and knows
 * nothing about what is in it; the line's 3D drawing and its still pictures
 * leave the dot out, so neither has to change with it.
 */
export type AgentDotState =
  /** On its way to the next task. */
  | 'working'
  /** At a task, with its card open. */
  | 'done'
  /** The dot of the logo: here it has to fill exactly the circle it is given. */
  | 'home'

const CSS = `
.ni-dot { position: relative; display: block; width: 100%; height: 100%; border-radius: 50%; }
.ni-dot-glow { position: absolute; inset: -150%; border-radius: 50%; opacity: .3; background: radial-gradient(closest-side, #2563eb, rgb(37 99 235 / .38) 30%, rgb(37 99 235 / .1) 62%, transparent); }
.dark .ni-dot-glow { opacity: .5; background: radial-gradient(closest-side, #60a5fa, rgb(96 165 250 / .38) 30%, rgb(96 165 250 / .1) 62%, transparent); }
.ni-dot-ball { position: absolute; inset: 0; border-radius: 50%; background: radial-gradient(circle at 60% 34%, rgb(255 255 255 / .34), transparent 13%), radial-gradient(circle at 46% 40%, #4f74fb 0, #3f6af5 48%, #2b5ce9 78%, #2150d6 100%); }
.dark .ni-dot-ball { background: radial-gradient(circle at 60% 32%, rgb(255 255 255 / .4), transparent 13%), radial-gradient(circle at 46% 42%, #3f83ff 0, #3478fb 50%, #2b6cf3 80%, #4a8bff 100%); }
@media (prefers-reduced-motion: no-preference) {
  .ni-dot-glow { animation: ni-dot-glow 3.2s cubic-bezier(0.4, 0, 0.2, 1) infinite alternate; }
}
@keyframes ni-dot-glow { from { scale: .97; } to { scale: 1.05; } }
`

export function AgentDot({ state }: { state: AgentDotState }) {
  return (
    <span aria-hidden data-agent-dot={state} className="ni-dot">
      <style>{CSS}</style>
      <span className="ni-dot-glow" />
      <span className="ni-dot-ball" />
    </span>
  )
}
