'use client'

/**
 * One of the app's real screens in a page's column: the app itself in a frame
 * over the picture of that screen (./demo-frame.tsx), with the window's edge
 * the landing pages give it. What each screen is, said for someone who cannot
 * see it, is here, so every page says the same.
 */
import { cn } from '@/lib/utils'
import { DemoFrame } from './demo-frame'
import type { DemoScreen } from './demo-screens'

/** The home page's eight businesses, which scripts/build-shop-screens.ts writes. */
type ShopScreen = 'salonCalendar' | 'autoJobs' | 'gymBooking' | 'plumberMail' | 'restaurantChat' | 'flowerDoc' | 'cleanerTickets' | 'rugFlows' | 'autoChat' | 'cleanerContact' | 'rugList'
/** The screens scripts/build-demo-screens.ts writes. */
type WrittenScreen = 'mail' | 'teamchat' | 'doc' | 'calendar' | 'table' | 'folders' | 'deals' | 'flows' | 'skills' | 'booking' | 'rankings'
export type AppScreenName = Extract<DemoScreen, 'chat' | 'list' | 'notes' | 'transcript' | 'contact' | 'knowledge' | WrittenScreen | ShopScreen>

const LABELS: Record<AppScreenName, string> = {
  chat: 'The chat in the app: asked what was agreed with a customer, the agent lists the decisions and names the call they were made on',
  list: 'The task list in the app: each task with its identifier, labels, project, priority and due date',
  notes: 'A finished meeting’s notes in the app: the overview, the goals and what was discussed',
  transcript: 'A meeting in the app with its transcript open, each line under the name of the person who said it',
  contact:
    'A customer’s record in the app: Maya Okafor of Larkspur Coffee. The notes say what Maya wants, what was decided and when the site launches. Under them, an email from today, yesterday’s kickoff call and the agenda sent before it, then the totals: three interactions, one meeting and two email threads.',
  knowledge: 'The knowledge graph in the app: what the workspace knows, clustered around its clients, people, meetings, documents and tasks',
  mail: 'An email thread in the app: a customer’s reply to the wireframes, and under it the answer drafted for you, with Send, Send later and Edit',
  teamchat: 'A team chat channel in the app: three teammates talk a launch through, and an agent asked what is left answers with the open tasks',
  doc: 'A launch plan open in the app: what is launching, who does what in a table, and the decisions made',
  calendar: 'A week in the app’s calendar: client meetings, studio time and focus blocks, each calendar in its own color, with what is coming up beside it',
  table: 'A table in the app: photos and copy for a launch, each with its page, status, owner and due date',
  folders: 'A customer’s folder in the app: its docs, a table, a spreadsheet, a canvas and files side by side',
  deals: 'The deals board in the app: four stages from new to won, each with its total, and each deal with its value, company and contact',
  flows: 'The flows in the app: each with what starts it, when it last ran and whether it is on',
  skills: 'The skills in the app: each with its slash command, what it is for and who can use it',
  booking: 'The booking links in the app: calls of different lengths, one with the whole team and one that asks first, each with its own address',
  rankings: 'Search rankings in the app: ten keywords with their position on Google, how far each moved since the last check and the page that ranks',
  salonCalendar: 'A week in the app’s calendar at Marigold Hair, a made-up hair salon: cuts and color, each chair in its own color, with Priya’s cut on Saturday at 4:30',
  autoJobs: 'The jobs board in the app at Tilden Auto, a made-up repair shop: new, estimate sent, approved and picked up, each job with its price and customer',
  gymBooking: 'The booking links in the app at Northside Fitness, a made-up gym: a tour, a first session, personal training, a check-in and a group visit that asks first',
  plumberMail: 'An email in the app at Ortega Plumbing, a made-up plumber: a landlord asks for Friday instead of Thursday, and under it the answer drafted for Luis, with Send, Send later and Edit',
  restaurantChat: 'Team chat in the app at Juniper Table, a made-up restaurant: Sam asks what is left before Saturday’s party, and the agent lists three things with who does each',
  flowerDoc: 'A wedding plan open in the app at Fernhill Flowers, a made-up flower shop: June 5 is crossed out for June 12, with who does what and what is still to do',
  cleanerTickets: 'A table of tickets in the app at Lark Street Cleaners, a made-up dry cleaner: each with its customer, items, notes, due date and status',
  rugFlows: 'The regular jobs in the app at Aydin Rug Care, a made-up rug cleaner: five of them, each with what starts it and when it last ran',
  autoChat: 'The chat in the app at Tilden Auto, a made-up repair shop: asked what Nell was quoted for the brakes, the agent answers $640, what that includes and when Nell wants the car',
  cleanerContact: 'A customer’s record in the app at Lark Street Cleaners, a made-up dry cleaner: Dana Whitfield of Harbor Hotel, with notes on what Dana wants, what was decided and where to park, and the latest emails and call under them',
  rugList: 'The to-do list in the app at Aydin Rug Care, a made-up rug cleaner: ten tasks, each with its kind, who does it and when it is due',
}

/** `cut`: only the screen's open window, for a slot too narrow for the whole app (a half-width panel). */
export function AppScreen({ screen, cut, className }: { screen: AppScreenName; cut?: boolean; className?: string }) {
  return <DemoFrame screen={screen} label={LABELS[screen]} cut={cut} className={cn('rounded-2xl shadow-2xl ring-1 ring-foreground/10', className)} />
}
