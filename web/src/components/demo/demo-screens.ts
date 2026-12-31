/**
 * The demo's screens and the two messages its frame and its page exchange.
 * Kept apart from the app's code, so the public page that frames a demo
 * (components/demo/demo-frame.tsx) loads none of it.
 */
export const DEMO_SCREENS = ['ask', 'tasks', 'meeting', 'knowledge', 'contact', 'chat', 'list', 'notes', 'transcript',
  'mail', 'teamchat', 'doc', 'calendar', 'table', 'folders', 'deals', 'flows', 'skills', 'booking', 'rankings'] as const
export type DemoScreen = (typeof DEMO_SCREENS)[number]

/** What the page around the frame sends to change the screen without loading the app again. */
export const DEMO_SCREEN_MESSAGE = 'ni-demo-screen'
/** What the demo tells the page around the frame once the screen it was asked for is drawn. */
export const DEMO_READY_MESSAGE = 'ni-demo-ready'

/**
 * The window each screen was recorded in, which is the shape of its picture (public/screens/demo).
 * The first four are the hero's, a desktop window; the rest sit in a page's column, in a narrower
 * one that keeps the app's text readable there.
 */
const HERO_WINDOW = { width: 1440, height: 900 } as const
const COLUMN_WINDOW = { width: 980, height: 680 } as const
/** For a screen whose own columns need the room. */
const WIDE_COLUMN_WINDOW = { width: 1180, height: 740 } as const
export const DEMO_WINDOWS: Record<DemoScreen, { width: number; height: number }> = {
  ask: HERO_WINDOW,
  tasks: HERO_WINDOW,
  meeting: HERO_WINDOW,
  knowledge: HERO_WINDOW,
  contact: COLUMN_WINDOW,
  chat: COLUMN_WINDOW,
  // Its columns need the room.
  list: { width: 1180, height: 740 },
  notes: COLUMN_WINDOW,
  transcript: COLUMN_WINDOW,
  mail: WIDE_COLUMN_WINDOW,
  teamchat: WIDE_COLUMN_WINDOW,
  doc: WIDE_COLUMN_WINDOW,
  calendar: WIDE_COLUMN_WINDOW,
  table: WIDE_COLUMN_WINDOW,
  folders: WIDE_COLUMN_WINDOW,
  // Four stages side by side.
  deals: { width: 1480, height: 760 },
  flows: WIDE_COLUMN_WINDOW,
  skills: WIDE_COLUMN_WINDOW,
  booking: WIDE_COLUMN_WINDOW,
  rankings: WIDE_COLUMN_WINDOW,
}

/**
 * Whether the app's right column (the chat beside a page, Recent beside Home) is open. The hero's
 * window has room for all three columns; the narrower ones put it away, so the page keeps its width.
 */
export function demoColumnOpen(screen: DemoScreen): boolean {
  return DEMO_WINDOWS[screen] === HERO_WINDOW
}

/**
 * The part of a screen that is its page (or, for the chat, the conversation), in the screen's own
 * window's pixels: the app without its left column. A frame in a narrow slot shows only this (`cut`
 * on components/demo/demo-frame.tsx), so the app is not shrunk past reading to fit its sections in
 * too. The left column is 248px (lib/wide-columns.ts) and the right one is put away; measure again
 * on /demo/app at each screen's window size if the app's layout moves (the picture and the app are
 * cut alike, so a stale number shows the wrong part of both, never a mismatch between them).
 */
export const DEMO_CUTS: Partial<Record<DemoScreen, { x: number; y: number; width: number; height: number }>> = {
  contact: { x: 248, y: 0, width: 732, height: 644 },
  notes: { x: 248, y: 0, width: 732, height: 644 },
  transcript: { x: 248, y: 0, width: 732, height: 644 },
  list: { x: 248, y: 0, width: 932, height: 700 },
  chat: { x: 302, y: 36, width: 624, height: 644 },
  // Its window has the right column open: the graph is what is between the two.
  knowledge: { x: 248, y: 0, width: 812, height: 620 },
}
