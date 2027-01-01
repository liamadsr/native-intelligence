/**
 * The agent's day, as data and as time: what happens, when, and how far the
 * page's scroll has carried it. No drawing and no 3D code, so the section's
 * first load stays small and the timing can be tested on its own (the
 * drawing is hero-day-scene.ts, the section hero-day.tsx).
 *
 * THE SCROLL IS THE ONLY CLOCK, AND NOTHING SNAPS. How far the page has moved,
 * in steps, is the hour, along one smooth curve through every task: the line
 * slides along with the page and never stops or jumps by itself. What is drawn
 * depends on that number alone, so scrolling back runs the same day in reverse.
 */
import { AudioLines, Brain, Building2, Calendar, FileText, Mail, MessageSquareText, MessagesSquare, MoonStar, ReceiptText, type LucideIcon } from 'lucide-react'

export interface DayEvent {
  /** Hours since midnight on the day the line starts; past 24 for the small hours of the next morning. */
  hour: number
  time: string
  label: string
  did: string
  /** The result itself, as the card shows it: one to three short lines. */
  result: readonly string[]
  icon: LucideIcon
}

// The day, then the night. What happened, what the agent did about it, and
// the result, at a made-up flower shop (Fernhill Flowers). Every event happens
// inside the workspace and wears the workspace's own icon for that area; the
// people and companies are made up too, and the text thread below the page's
// heading has the same ones.
export const EVENTS: readonly DayEvent[] = [
  {
    hour: 7 + 50 / 60,
    time: '7:50 AM',
    label: 'An email from Harbor Hotel',
    did: 'Reply drafted',
    result: ['“Hi Dana, Friday instead of Thursday, got it. Let me check the van and confirm this morning.”'],
    icon: Mail,
  },
  {
    hour: 9.5,
    time: '9:30 AM',
    label: 'A video call with a bride',
    did: 'Notes and to-dos written',
    result: ['Send three centerpiece photos.', 'Quote by Thursday.', 'Date is now June 12.'],
    icon: AudioLines,
  },
  {
    hour: 11 + 10 / 60,
    time: '11:10 AM',
    label: 'A message in team chat',
    did: 'To-do added',
    result: ['Two boxes of vases to Elm Street.', 'Marco, today.'],
    icon: MessagesSquare,
  },
  {
    hour: 13,
    time: '1:00 PM',
    label: 'Your meeting at Harbor Hotel',
    did: 'Notes ready beforehand',
    result: ['They moved to Friday.', 'Dana is waiting on the lobby quote.'],
    icon: Calendar,
  },
  {
    hour: 14 + 40 / 60,
    time: '2:40 PM',
    label: 'The wedding checklist',
    did: 'Date corrected',
    result: ['June 5 is now June 12, from this morning’s call.'],
    icon: FileText,
  },
  {
    hour: 15 + 50 / 60,
    time: '3:50 PM',
    label: 'It texted you',
    did: 'You said yes',
    result: ['“Dana asked if Friday at 10 works. Should I say yes?”'],
    icon: MessageSquareText,
  },
  {
    hour: 16 + 55 / 60,
    time: '4:55 PM',
    label: 'The hotel’s lobby order',
    did: 'Moved to “Agreed”',
    result: ['From Dana’s email this afternoon.'],
    icon: Building2,
  },
  // After sunset. Routine things wait for the morning (the agent's quiet
  // hours are 9 PM to 8 AM), and the work it was handed carries on.
  {
    hour: 21 + 30 / 60,
    time: '9:30 PM',
    label: 'A late email',
    did: 'Held until morning',
    result: ['It’s routine, so your phone stayed quiet.'],
    icon: MoonStar,
  },
  {
    hour: 23 + 40 / 60,
    time: '11:40 PM',
    label: 'Tomorrow’s first meeting',
    did: 'Notes ready',
    result: ['Who’s coming and what you promised them.'],
    icon: Calendar,
  },
  {
    hour: 26 + 40 / 60,
    time: '2:40 AM',
    label: 'The job you gave it at six',
    did: 'Draft finished',
    result: ['Next season’s wedding price list, ready for you to read.'],
    icon: ReceiptText,
  },
  {
    hour: 28 + 50 / 60,
    time: '4:50 AM',
    label: 'What it learned',
    did: 'Written down',
    result: ['You can read it, and remove what’s wrong.'],
    icon: Brain,
  },
]

/** The day runs from one sunrise to the next. */
export const START = 6
export const END = 30
export const SUNSET = 18

export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x))
export const mix = (a: number, b: number, t: number) => a + (b - a) * t
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a))
  return t * t * (3 - 2 * t)
}

/** The marks along the way: 0 is the first sunrise, 1 to 11 are the tasks, and this one is the logo. */
export const LOGO = EVENTS.length + 1
const HOURS: readonly number[] = [START, ...EVENTS.map((event) => event.hour)]
/** The scroll a stretch of hours takes, in steps: a base so every card gets read, and the hours themselves so the dot keeps an even pace. */
const lengthOf = (hours: number) => 0.5 + 0.27 * hours
const LENGTHS = [...HOURS.slice(1).map((hour, i) => lengthOf(hour - HOURS[i])), 2.3]
/** Where each mark is, in steps from the first sunrise. */
const FROM = LENGTHS.reduce<number[]>((from, length) => [...from, from[from.length - 1] + length], [0])
const LAST_TASK = FROM[LOGO - 1]
/** The next sunrise, where the line is finished, and where it starts to turn into the logo. */
const DAWN = LAST_TASK + lengthOf(END - HOURS[LOGO - 1])
const TURN = LAST_TASK + 0.65

/** How many steps the first task is from the first sunrise: they pass while the stage is still on its way up the screen. */
export const LEAD = FROM[1]
/** The steps that scroll by while the stage stays put, with a moment at the end to look at the logo. */
export const STEPS = FROM[LOGO] - LEAD + 0.35
/** The steps between the first task and a mark: how far to scroll to be there. */
export const stepsTo = (mark: number) => FROM[mark] - LEAD

/** The hour (6 to 30) after this much scroll: a monotone cubic through every task, so it neither stops nor turns back. */
const hourAt = (() => {
  const at = [...FROM.slice(0, LOGO), DAWN]
  const hours = [...HOURS, END]
  const rates = hours.slice(1).map((hour, i) => (hour - hours[i]) / (at[i + 1] - at[i]))
  const slopes = hours.map((_, i) => (i === 0 ? rates[0] : i === hours.length - 1 ? 0 : 2 / (1 / rates[i - 1] + 1 / rates[i])))
  return (steps: number) => {
    if (steps <= 0) return START
    if (steps >= DAWN) return END
    let i = 0
    while (steps > at[i + 1]) i++
    const width = at[i + 1] - at[i]
    const t = (steps - at[i]) / width
    const a = 1 - t
    return (1 + 2 * t) * a * a * hours[i] + t * a * a * width * slopes[i] + t * t * (3 - 2 * t) * hours[i + 1] - t * t * a * width * slopes[i + 1]
  }
})()

/** Everything the drawing needs to know about one moment of the day. */
export interface Moment {
  hour: number
  /** Where among the marks: 3.5 is halfway from the third task to the fourth. */
  place: number
  /** How far the finished line has turned into the logo, 0 to 1. */
  home: number
}

/** The moment after this much scroll, in steps from the first sunrise. */
export function momentAt(steps: number): Moment {
  let i = 0
  while (i < LOGO - 1 && steps > FROM[i + 1]) i++
  return { hour: hourAt(steps), place: i + clamp((steps - FROM[i]) / LENGTHS[i]), home: clamp((steps - TURN) / (FROM[LOGO] - TURN)) }
}

/** The task the dot is nearest to; -1 at the first sunrise and once the line turns. */
export function taskAt({ place, home }: Moment): number {
  const task = Math.round(place) - 1
  return task < EVENTS.length && home < 0.05 ? task : -1
}

/** An hour past midnight or not, as the clock shows it: "7:50 AM". */
export function clock(hour: number): string {
  const minutes = Math.round((hour % 24) * 60) % 1440
  const h = Math.floor(minutes / 60)
  return `${h % 12 || 12}:${String(minutes % 60).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`
}

/** The size in pixels the dot's box is laid out at; the drawing scales it from there. */
export const DOT_BOX = 96
/** The hours written along the floor under the line. */
export const FLOOR_HOURS = ['6 AM', '12 PM', '6 PM', '12 AM', '6 AM'] as const

/** How many of the day's stops come after sunset. */
export const NIGHT_STOPS = EVENTS.filter((event) => event.hour > SUNSET).length
