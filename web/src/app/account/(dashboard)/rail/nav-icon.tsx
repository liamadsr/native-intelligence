'use client'

/**
 * A section's icon in the wide layout's left column: in the section's colour
 * (styles/app-layout-wide.css, `data-section`), its closed shape filled with a
 * little of it. Which part is the closed one differs by glyph: its
 * boxes and circles (`shapes`), its outlines (`paths`), or one of them. A page of a group standing for it alone wears
 * its own glyph, lines only.
 */
import { Calendar, Contact, GitPullRequest, Globe, HardDrive, House, Mail, MessagesSquare, SearchCheck, Send, Sparkles, SquareCheck, type LucideIcon } from 'lucide-react'

const SECTION_ICONS: Readonly<Record<string, { icon: LucideIcon; fill: 'shapes' | 'paths' | 'first' | 'last' }>> = {
  home: { icon: House, fill: 'last' },
  drive: { icon: HardDrive, fill: 'paths' },
  mail: { icon: Mail, fill: 'shapes' },
  'team-chat': { icon: MessagesSquare, fill: 'first' },
  // A box where the rail has a bare list: a shape to fill.
  actions: { icon: SquareCheck, fill: 'shapes' },
  reviews: { icon: GitPullRequest, fill: 'shapes' },
  calendar: { icon: Calendar, fill: 'shapes' },
  contacts: { icon: Contact, fill: 'shapes' },
  outreach: { icon: Send, fill: 'paths' },
  website: { icon: Globe, fill: 'shapes' },
  seo: { icon: SearchCheck, fill: 'shapes' },
  agents: { icon: Sparkles, fill: 'paths' },
}

export function NavIcon({ section, lone }: { section: string; lone?: LucideIcon }) {
  const own = SECTION_ICONS[section]
  const Icon = lone ?? own?.icon
  if (!Icon) return null
  return <Icon aria-hidden data-nav-icon="" data-fill={lone ? undefined : own?.fill} className="size-[17px] shrink-0" strokeWidth={1.75} />
}
