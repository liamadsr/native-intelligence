/**
 * The home page's eight kinds of business, as its tabs tell them
 * (./shop-tabs.tsx): a made-up business each, what the agent does there
 * today, and the app's own screen with that work in it
 * (scripts/build-shop-screens.ts writes what the screens hold). The text
 * thread above them and the day below them (./hero-day-events.ts) are about
 * the same eight.
 *
 * KEEP IT TRUE: the agent works for the owner and the staff. Nothing here
 * says it answers a customer's call or texts a customer.
 */
import { CarFront, Dumbbell, Flower2, Scissors, Shirt, Utensils, Wrench, createLucideIcon, type LucideIcon } from 'lucide-react'
import type { AppScreenName } from '@/components/demo/app-screen'

/** A rug with its fringe, in the icon set's own line: the set has none. */
const Rug = createLucideIcon('rug', [
  ['rect', { x: '5.5', y: '5', width: '13', height: '14', rx: '1', key: 'rug' }],
  ['path', { d: 'm12 8 3 4-3 4-3-4z', key: 'pattern' }],
  ['path', { d: 'M7 5V2.5M10.3 5V2.5M13.7 5V2.5M17 5V2.5M7 21.5V19M10.3 21.5V19M13.7 21.5V19M17 21.5V19', key: 'fringe' }],
])

export interface Shop {
  /** Its place in the address: `#shops-gym` opens the page on the gym. */
  key: string
  kind: string
  name: string
  icon: LucideIcon
  screen: AppScreenName
  /** Where a phone's narrow view of the picture starts, as a share of its width: at the busy part. */
  from: number
  title: string
  line: string
  points: readonly string[]
}

export const SHOPS: readonly Shop[] = [
  {
    key: 'salon',
    kind: 'Hair salon',
    name: 'Marigold Hair',
    icon: Scissors,
    screen: 'salonCalendar',
    from: 0.39,
    title: 'People book from your link, and it’s on your calendar',
    line: 'Put your booking link on your website or in a text. They pick an open time, and you don’t have to write back.',
    points: ['Priya emailed to move a 2:00 cut. It found 4:30 open and drafted the reply.', 'It texted you for a yes, then sent it and moved the booking.', 'Before each client, it has your notes from last time ready.'],
  },
  {
    key: 'auto',
    kind: 'Auto repair',
    name: 'Tilden Auto',
    icon: CarFront,
    screen: 'autoJobs',
    from: 0.38,
    title: 'See which estimates are still waiting for an answer',
    line: 'It reads the replies and moves each job along, from estimate to picked up.',
    points: ['Nell emailed a yes to the front brakes. The job moved to Approved.', 'Ordering the pads went on your list, due Tuesday.', 'On Fridays it drafts a note for each estimate with no answer.'],
  },
  {
    key: 'gym',
    kind: 'Gym',
    name: 'Northside Fitness',
    icon: Dumbbell,
    screen: 'gymBooking',
    from: 0.21,
    // \u2060 keeps "check-ins" on one line.
    title: 'Tours, training and check-\u2060ins, each with its own link',
    line: 'People pick a time with the right trainer, inside the hours you set.',
    points: ['Someone booked a tour for Thursday at 6.', 'A member asked to freeze their membership. The reply is drafted.', 'You asked who’s in tomorrow, by text. It sent the list.'],
  },
  {
    key: 'plumber',
    kind: 'Plumber',
    name: 'Ortega Plumbing',
    icon: Wrench,
    screen: 'plumberMail',
    from: 0.28,
    title: 'The reply is written before you’re back in the van',
    line: 'It reads the email, checks your calendar and drafts an answer. Say yes by text and it goes out.',
    points: ['A landlord asked for Friday instead of Thursday.', 'Friday at 9 was open, so it drafted a yes.', 'You answered its text from the job, and the visit moved.'],
  },
  {
    key: 'restaurant',
    kind: 'Restaurant',
    name: 'Juniper Table',
    icon: Utensils,
    screen: 'restaurantChat',
    from: 0.21,
    title: 'Your staff can ask it, too',
    line: 'It’s in your team chat. Ask what’s left for Saturday’s party, and it answers from the emails and the list.',
    points: ['The party went from 24 to 28, from this morning’s email.', 'Sam asked what’s left. It listed three things, with names.', 'Marco offered to order the glasses. That went on the list.'],
  },
  {
    key: 'flowers',
    kind: 'Flower shop',
    name: 'Fernhill Flowers',
    icon: Flower2,
    screen: 'flowerDoc',
    from: 0.28,
    title: 'When the wedding moves, the plan moves too',
    line: 'It writes up the call, then fixes the date and the to-dos in your files.',
    points: ['The couple moved the date on this morning’s call.', 'It changed June 5 to June 12 in the wedding plan.', 'Sending three centerpiece photos went on your list.'],
  },
  {
    key: 'cleaner',
    kind: 'Dry cleaner',
    name: 'Lark Street Cleaners',
    icon: Shirt,
    screen: 'cleanerTickets',
    from: 0.21,
    title: 'Ask what’s due today, and it knows',
    line: 'Keep your tickets in a table. Tell the agent what’s ready, and it updates the row.',
    points: ['You texted that the blue coat was done. It marked it Ready.', 'Dana emailed “no starch”. It’s in the notes now.', 'A hotel asked about weekly uniforms. The reply is drafted.'],
  },
  {
    key: 'rugs',
    kind: 'Rug cleaner',
    name: 'Aydin Rug Care',
    icon: Rug,
    screen: 'rugFlows',
    from: 0.21,
    title: 'Hand it the jobs you do every week',
    line: 'Tell it once. Every Monday at 7, the list of pickups is ready before you load the van.',
    points: ['Today’s pickup list was ready at 7, sorted by street.', 'A hotel said yes to eight hallway runners. The job moved to Agreed.', 'Two quotes had no answer. It drafted a note for each.'],
  },
]
