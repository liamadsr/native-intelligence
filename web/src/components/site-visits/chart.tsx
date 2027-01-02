'use client'

/** Visits by day, or by month. Every bar says its number on hover, focus and aloud. */
import { cn } from '@/lib/utils'
import { BAR } from './parts'

export interface Bar {
  key: string
  visits: number
  /** All of it, in words: "Monday, December 7: 18 visits". */
  words: string
  /** Under the bar; null where there is no room for one. */
  tick: string | null
  /** Today, or this month: not over yet. */
  open?: boolean
  missed?: boolean
}
/** The top of the scale and its four lines: round numbers that hold the largest. Pure. */
export function scaleOf(most: number): number[] {
  const step = [1, 2, 5].flatMap((n) => [0, 1, 2, 3, 4, 5, 6].map((p) => n * 10 ** p)).sort((a, b) => a - b).find((s) => s * 4 >= most) ?? most / 4
  return [1, 2, 3, 4].map((n) => n * step)
}

export function VisitsChart({ bars, label }: { bars: readonly Bar[]; label: string }) {
  const lines = scaleOf(Math.max(1, ...bars.map((b) => b.visits)))
  const top = lines[3]
  return (
    <div data-visits-chart="">
      <div className="relative h-[132px]">
        {lines.map((n) => (
          <div key={n} aria-hidden className="absolute inset-x-0 border-t border-foreground/[0.08]" style={{ bottom: `${(n / top) * 100}%` }}>
            <span className="absolute left-0 top-0.5 text-[11px] leading-[14px] text-muted-foreground tabular-nums">{n.toLocaleString('en-US')}</span>
          </div>
        ))}
        <ul aria-label={label} className="absolute inset-y-0 left-[34px] right-0 flex gap-0.5 border-b border-foreground/[0.14]">
          {bars.map((b, i) => (
            <li key={b.key} tabIndex={0} aria-label={b.words} className="group relative flex h-full min-w-0 flex-1 items-end justify-center focus-visible:outline-none">
              <i
                aria-hidden
                className={cn(
                  'block w-full max-w-6 rounded-t-[4px] group-focus-visible:ring-2 group-focus-visible:ring-ring',
                  b.missed ? 'h-full rounded-none bg-[repeating-linear-gradient(135deg,transparent_0_4px,rgb(128_128_128/0.22)_4px_6px)]' : b.open ? 'border-[1.5px] border-b-0 border-[#858585] bg-[#858585]/20 group-hover:bg-[#858585]/40 dark:border-[#7d7d7d]' : cn(BAR, 'group-hover:bg-foreground group-focus-visible:bg-foreground'),
                )}
                style={b.missed ? undefined : { height: `${(b.visits / top) * 100}%`, minHeight: b.visits ? 3 : 0 }}
              />
              <b aria-hidden className={cn('pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-lg border border-border bg-popover px-2 py-1 text-xs font-normal leading-[17px] text-popover-foreground shadow-md group-hover:block group-focus-visible:block', i < bars.length / 4 ? 'left-0' : i >= (bars.length * 3) / 4 ? 'right-0' : 'left-1/2 -translate-x-1/2')}>
                {b.words}
              </b>
            </li>
          ))}
        </ul>
      </div>
      <div aria-hidden className="ml-[34px] mt-1.5 flex gap-0.5 text-[11px] leading-[14px] text-muted-foreground">
        {bars.map((b) => <span key={b.key} className="relative h-[14px] min-w-0 flex-1">{b.tick && <span className="absolute left-1/2 -translate-x-1/2 whitespace-nowrap">{b.tick}</span>}</span>)}
      </div>
    </div>
  )
}
