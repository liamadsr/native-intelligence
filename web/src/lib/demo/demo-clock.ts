/**
 * The demo's clock. A recording's dates are fixed (the kickoff was on one
 * day, a task is due on another), and the app words them against now: held to
 * no day, "today" becomes "1mo ago" and every task goes overdue as the
 * recording ages. So the demo page runs on the recording's own day.
 *
 * `Date` is replaced by one whose NOW is moved there. It keeps running from
 * that moment, so anything that measures a few seconds still can; a date made
 * from a value is untouched. Timers and `performance` are the browser's own.
 *
 * Only for the demo's own document (/demo/app, components/demo/demo-shell.tsx):
 * the public page around the frame keeps the real time.
 */

/**
 * The hour (UTC) the day is held at: noon in the studio's time zone, and past
 * 18:00 UTC, the hour the seed gives most of its timeline (./seed.ts). Any
 * earlier and yesterday's call is under a day old, which reads "today".
 */
const HOUR = 20

let real: DateConstructor | null = null
let offset = 0

/** The moment a demo recorded from a workspace seeded at `day` runs at: that day at HOUR, or `day` itself when it is later. */
export function demoNow(day: string): number {
  const seeded = new Date(day)
  const held = new Date(day)
  held.setUTCHours(HOUR, 0, 0, 0)
  return Math.max(seeded.getTime(), held.getTime())
}

/** Runs this page on `day` until releaseDemoClock(). Called again, it moves to the new day. */
export function holdDemoClock(day: string): void {
  const now = demoNow(day)
  if (Number.isNaN(now)) return
  if (!real) {
    const original = Date
    real = original
    const shifted = () => original.now() + offset
    globalThis.Date = new Proxy(original, {
      construct: (target, args, self) => Reflect.construct(target, args.length ? args : [shifted()], self),
      // `Date()` without `new` is the time now, as text.
      apply: () => new original(shifted()).toString(),
      get: (target, key, self) => (key === 'now' ? shifted : Reflect.get(target, key, self)),
    })
  }
  offset = now - real.now()
}

/** Puts the real clock back. */
export function releaseDemoClock(): void {
  if (real) globalThis.Date = real
  real = null
  offset = 0
}
