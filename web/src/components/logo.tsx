'use client'

import { useId } from 'react'
import { clsx } from 'clsx'

const LINE =
  'M118.0 905.5A37.1 37.1 0 1 0 191.4 901.7L206.6 298.4A67.9 67.9 0 0 1 342.0 289.6L451.3 769.7A224.8 224.8 0 0 0 895.7 727.8L902.9 442.0A91.3 91.3 0 0 0 720.4 442.5L727.4 728.3A67.2 67.2 0 0 1 594.9 736.7L457.0 247.5A180.5 180.5 0 0 0 102.9 302.3Z'

type Stops = readonly (readonly [offset: number, color: string])[]

/** The colors of the small drawing: `public/brand/ni-mark.svg` and `ni-mark-on-dark.svg` (a test keeps them the same). */
const COLORS: Record<'light' | 'dark', { line: Stops; orb: Stops }> = {
  light: {
    line: [[0, '#4038ff'], [0.1, '#5a3cff'], [0.26, '#d23cf6'], [0.42, '#7a62ff'], [0.62, '#8ba0ff'], [1, '#b3a3ff']],
    orb: [[0, '#ffffff'], [0.3, '#f6f3ff'], [0.66, '#ab9bff'], [1, '#4a2ff0']],
  },
  dark: {
    line: [[0, '#8f8bff'], [0.1, '#a08bff'], [0.26, '#f58bff'], [0.42, '#b7a8ff'], [0.62, '#cfe2ff'], [1, '#fff4fb']],
    orb: [[0, '#ffffff'], [0.6, '#fbf9ff'], [1, '#dcd6ff']],
  },
}

const stops = (list: Stops) => list.map(([offset, color]) => <stop key={offset} offset={offset} stopColor={color} />)

/**
 * The drawing of the mark for 48 px and under: an "N" in one line that thickens
 * as it goes and fades toward the white orb over its end. On light it stops at
 * lilac, because white would disappear there; on dark it goes all the way to
 * white. Above 48 px use the still picture instead (`public/brand/ni-logo-on-dark.png`).
 *
 * It follows the theme. `ground` holds it to one drawing, for a place that is
 * light or dark in both themes.
 */
export function MarkShape({ className, title, ground }: { className?: string; title?: string; ground?: 'light' | 'dark' }) {
  // Several logos can be on one page, so each names its own gradients.
  const id = `ni${useId().replace(/\W/g, '')}`
  const grounds = ground ? [ground] : (['light', 'dark'] as const)
  return (
    <svg
      viewBox="0 0 1024 1024"
      className={className}
      data-ni-logo=""
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      <defs>
        {grounds.flatMap((on) => [
          <linearGradient key={`${on}-line`} id={`${id}-${on}-line`} gradientUnits="userSpaceOnUse" x1="110" y1="0" x2="900" y2="0">
            {stops(COLORS[on].line)}
          </linearGradient>,
          <radialGradient key={`${on}-orb`} id={`${id}-${on}-orb`} gradientUnits="userSpaceOnUse" cx="806" cy="172" r="130">
            {stops(COLORS[on].orb)}
          </radialGradient>,
        ])}
      </defs>
      {grounds.map((on) => (
        <g key={on} className={ground ? undefined : on === 'light' ? 'dark:hidden' : 'hidden dark:inline'}>
          <path fill={`url(#${id}-${on}-line)`} d={LINE} />
          <circle fill={`url(#${id}-${on}-orb)`} cx="811.7" cy="182" r="122" />
        </g>
      ))}
    </svg>
  )
}

/**
 * The mark and the wordmark. `name` replaces both with that name as plain text:
 * only the /sms page passes it, to show the name carriers have on file there
 * (src/app/sms/client.tsx).
 */
export function Logo({ className, name }: { className?: string; name?: string }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      {!name && <MarkShape className="h-5 w-5 shrink-0" />}
      <span className="text-lg font-semibold tracking-tight whitespace-nowrap text-gray-950 dark:text-white">{name ?? 'Native Intelligence'}</span>
    </div>
  )
}

/**
 * The Native Intelligence mark (NI) on its own — the SAME asset <Logo> uses, so every surface
 * (login, invites, trial wall, 404, marketing clusters) shows one mark. The
 * previous SVG here was a ring-of-dots glyph left over from an earlier
 * product and is gone for good; do not reintroduce a second mark.
 *
 * Its colors are its own: callers that still pass `fill-*` classes change nothing.
 */
export function Mark({ className, ground }: { className?: string; ground?: 'light' | 'dark' }) {
  return <MarkShape title="Native Intelligence" ground={ground} className={clsx('w-auto', className)} />
}
