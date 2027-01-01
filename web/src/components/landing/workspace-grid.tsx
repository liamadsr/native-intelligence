/**
 * The landing page's map of the workspace: one entry per area the app's rail
 * offers, each with the rail's own icon (app/account/(dashboard)/rail/
 * rail-icons.ts), so the page names the same places a new member finds when
 * they sign in, in words a shop owner uses. Each is a pane of clear glass and
 * a link to the area's page. Under the
 * pointer a tile lights where the pointer is and its arrow steps out. No
 * timers: the tiles arrive in turn, once.
 *
 * EVERY TILE IS A SHIPPED AREA. The page claims nothing the product lacks, so
 * an entry is added when its area is live in production, and its copy says
 * only what that area does today. `AREAS` is exported for the page's test.
 */
'use client'

import Link from 'next/link'
import { motion } from 'framer-motion'
import { ArrowUpRight, type LucideIcon } from 'lucide-react'
import { GROUP_PAGE_ICONS, RAIL_ICONS } from '@/app/account/(dashboard)/rail/rail-icons'
import { GROUP, MEMBER } from './motion'

export interface WorkspaceArea {
  name: string
  /** The area's deep dive. */
  href: string
  body: string
  icon: LucideIcon
}

export const AREAS: readonly WorkspaceArea[] = [
  {
    name: 'Email',
    href: '/features/mail',
    body: 'Gmail and Outlook in one inbox, with replies drafted for you.',
    icon: RAIL_ICONS.mail,
  },
  {
    name: 'Team chat',
    href: '/features/chat',
    body: 'Message your staff, or call them, in the same place.',
    icon: RAIL_ICONS['team-chat'],
  },
  {
    name: 'Call notes',
    href: '/features/meetings',
    body: 'What was said and what’s next, from any call on your Mac.',
    icon: GROUP_PAGE_ICONS.captures,
  },
  {
    name: 'Calendar',
    href: '/features/calendar',
    body: 'All your calendars together, and a link people can book a time from.',
    icon: RAIL_ICONS.calendar,
  },
  {
    name: 'To-dos',
    href: '/features/tasks',
    body: 'Who’s doing what, and by when.',
    icon: RAIL_ICONS.actions,
  },
  {
    name: 'Files',
    href: '/features/docs',
    body: 'Documents and spreadsheets the agent can read and update.',
    icon: RAIL_ICONS.drive,
  },
  {
    name: 'Customers',
    href: '/features/crm',
    body: 'What was said last, and where each sale stands.',
    icon: RAIL_ICONS.contacts,
  },
  {
    name: 'Regular jobs',
    href: '/features/flows',
    body: 'Work it does on a schedule, or when a certain email comes in.',
    icon: RAIL_ICONS.agents,
  },
]

/** Where the pointer is over a tile, for the light that follows it. */
function trackPointer(event: React.PointerEvent<HTMLElement>) {
  const box = event.currentTarget.getBoundingClientRect()
  event.currentTarget.style.setProperty('--x', `${event.clientX - box.left}px`)
  event.currentTarget.style.setProperty('--y', `${event.clientY - box.top}px`)
}

/** The areas as glass tiles, four across on a wide screen, arriving in turn as they scroll into view. */
export function WorkspaceHub() {
  return (
    <motion.ul
      variants={GROUP}
      initial="hidden"
      whileInView="shown"
      viewport={{ once: true, margin: '-80px' }}
      className="grid gap-3 text-left sm:grid-cols-2 lg:grid-cols-4"
    >
      {AREAS.map((area) => {
        const { name, href, body, icon: Icon } = area
        return (
          <motion.li key={name} variants={MEMBER} className="flex">
            <Link
              href={href}
              onPointerMove={trackPointer}
              className="group relative flex w-full flex-col overflow-hidden rounded-2xl border border-foreground/10 bg-foreground/[0.03] p-5 backdrop-blur-md transition-[border-color,background-color,translate] duration-300 hover:-translate-y-0.5 hover:border-foreground/25 hover:bg-foreground/[0.05] focus-visible:border-foreground/40 focus-visible:outline-none"
            >
              {/* The light under the pointer: white, like everything else lit on this page. */}
              <span
                aria-hidden
                className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-300 group-hover:opacity-100"
                style={{ background: 'radial-gradient(14rem circle at var(--x, 50%) var(--y, 0%), color-mix(in oklab, var(--foreground) 10%, transparent), transparent 70%)' }}
              />
              <span className="relative flex items-start justify-between">
                <span className="flex h-10 w-10 items-center justify-center rounded-xl border border-foreground/15 bg-background transition-transform duration-300 group-hover:scale-105">
                  <Icon aria-hidden className="h-5 w-5 text-foreground" />
                </span>
                <ArrowUpRight
                  aria-hidden
                  className="h-4 w-4 -translate-x-1 translate-y-1 text-muted-foreground opacity-0 transition-[opacity,translate,color] duration-300 group-hover:translate-x-0 group-hover:translate-y-0 group-hover:text-foreground group-hover:opacity-100"
                />
              </span>
              <h3 className="relative mt-5 text-lg font-medium text-foreground">{name}</h3>
              <p className="relative mt-1.5 flex-1 text-[15px]/6 text-muted-foreground">{body}</p>
            </Link>
          </motion.li>
        )
      })}
    </motion.ul>
  )
}
