/** A day's events as blocks beside a reply (components/email/lanes/reply-steps.tsx): hours from midnight, side by side where they overlap. Pure. */
export interface DayBlock {
  id: string
  title: string
  from: number
  to: number
  /** Which of `lanes` columns it is in. */
  lane: number
  lanes: number
  held?: boolean
}
interface Timed { id: string; title: string; startDate: string; endDate: string; isAllDay?: boolean }

export const hourLabel = (h: number) => String(h % 12 || 12)

/** Nine to five, wider when something falls outside it. */
export function dayBlocks(events: readonly Timed[], day: Date, held: { start: string; end: string; booked: boolean } | null): { from: number; to: number; blocks: DayBlock[] } {
  const [zero, next] = [0, 1].map((add) => new Date(day.getFullYear(), day.getMonth(), day.getDate() + add).getTime())
  // By the clock on the wall: a day the clocks change on isn't 24 hours long.
  const hour = (iso: string) => {
    const at = new Date(iso)
    return at.getTime() <= zero ? 0 : at.getTime() >= next ? 24 : at.getHours() + at.getMinutes() / 60
  }
  const timed = events
    .filter((e) => !e.isAllDay && hour(e.endDate) > hour(e.startDate))
    // Booked, it is in the calendar too: it is drawn once.
    .filter((e) => !(held?.booked && Date.parse(e.startDate) === Date.parse(held.start) && Date.parse(e.endDate) === Date.parse(held.end)))
    .map((e) => ({ id: e.id, title: e.title || 'Busy', from: hour(e.startDate), to: hour(e.endDate) }) as DayBlock)
  if (held) timed.push({ id: 'held', title: '', from: hour(held.start), to: hour(held.end), held: true, lane: 0, lanes: 1 })
  timed.sort((a, b) => a.from - b.from || b.to - a.to)

  // Runs of overlapping events share the width between them.
  let run: DayBlock[] = []
  let end = -1
  const close = () => {
    const lanes = Math.max(0, ...run.map((b) => b.lane)) + 1
    for (const b of run) b.lanes = lanes
    run = []
  }
  for (const b of timed) {
    if (b.from >= end) close()
    const free = [0, 1, 2, 3, 4, 5].find((l) => !run.some((r) => r.lane === l && r.to > b.from)) ?? 5
    b.lane = free
    run.push(b)
    end = Math.max(run.length === 1 ? -1 : end, b.to)
  }
  close()
  return {
    from: Math.min(9, ...timed.map((b) => Math.floor(b.from))),
    to: Math.max(17, ...timed.map((b) => Math.ceil(b.to))),
    blocks: timed,
  }
}
