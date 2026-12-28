'use client'

import { clsx } from 'clsx'
import { motion } from 'framer-motion'

/**
 * The drawing of the mark: an "N" in one line that thickens as it goes, and a blue
 * ball over its end, like the dot on an "i". The same shape as
 * `public/brand/ni-mark.svg`; drawn inline because it has two colours, and the
 * letter turns white on dark while the ball stays blue.
 */
function MarkShape({ className, title }: { className?: string; title?: string }) {
  return (
    <svg
      viewBox="0 0 1024 1024"
      className={className}
      data-ni-logo=""
      {...(title ? { role: 'img', 'aria-label': title } : { 'aria-hidden': true })}
    >
      <path
        className="fill-gray-950 dark:fill-white"
        d="M118.0 905.5A37.1 37.1 0 1 0 191.4 901.7L206.6 298.4A67.9 67.9 0 0 1 342.0 289.6L451.3 769.7A224.8 224.8 0 0 0 895.7 727.8L902.9 442.0A91.3 91.3 0 0 0 720.4 442.5L727.4 728.3A67.2 67.2 0 0 1 594.9 736.7L457.0 247.5A180.5 180.5 0 0 0 102.9 302.3Z"
      />
      <circle className="fill-blue-600 dark:fill-blue-500" cx="811.7" cy="187.1" r="109.5" />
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
 * The letter is black on light and white on dark, matching the wordmark; the
 * ball is blue on both. Callers that still pass `fill-*` classes are harmless:
 * the shapes set their own fill.
 */
export function Mark({ className }: { className?: string }) {
  return <MarkShape title="Native Intelligence" className={clsx('w-auto', className)} />
}
