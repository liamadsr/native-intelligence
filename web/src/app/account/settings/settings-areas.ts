import {
  AudioLines, BotMessageSquare, Bot, Bug, Building2, Blocks, CircleDot, CircleUserRound, Contact, Cpu, CreditCard,
  Hand, Keyboard, Laptop, Lightbulb, ListPlus, Mail, Mic, Microchip, Phone, PhoneCall, Plug, Server, Smartphone, SpellCheck, SunMoon,
  Tag, Tags, TextQuote, ToggleRight, Upload, User, UserRoundPlus, UsersRound, type LucideIcon,
} from 'lucide-react'
import type { SettingsPath } from '../(dashboard)/settings-overlay'

/**
 * A settings link's address: only a page the dashboard's settings overlay has.
 * A type error on a new page here means it is missing from `settingsPages` in
 * ../(dashboard)/settings-overlay.tsx: add it there.
 */
export type SettingsHref = '/account/settings' | `/account/settings/${Exclude<SettingsPath, ''>}`

export type SettingsAreaId = 'you' | 'agent' | 'apps' | 'talking' | 'customers' | 'computers' | 'workspace'

export interface SettingsPageItem {
  href: SettingsHref
  label: string
  icon: LucideIcon
  /** Only while the meeting assistant is on (roadmap #12). */
  meetingsOnly?: boolean
  /** Only on a developer's own machine. */
  localOnly?: boolean
  /** The settings on the page, and the other words people use for them: what "Find a setting" searches. */
  finds?: readonly SettingsFind[]
  /** Other words for the page itself. */
  words?: string
}

export interface SettingsFind {
  label: string
  words?: string
}

export interface SettingsArea {
  id: SettingsAreaId
  href: SettingsHref
  label: string
  /** The line under the group's name. */
  line: string
  icon: LucideIcon
  /** The app's section whose color it has (styles/settings.css); the agent has its orb instead. */
  section?: string
  /** How the icon is part-filled (rail/nav-icon.tsx). */
  fill?: 'shapes' | 'first'
  pages: SettingsPageItem[]
}

/**
 * Settings' seven groups and their pages, in order (the master design file,
 * "Settings by itself"). `name` is the agent's own name, which its group and
 * one of its pages carry.
 */
export function settingsAreas(name: string): SettingsArea[] {
  return [
    {
      id: 'you', href: '/account/settings', label: 'You', line: '', icon: CircleUserRound, section: 'home', fill: 'shapes',
      pages: [
        { href: '/account/settings/profile', label: 'Profile', icon: User, words: 'account picture photo avatar', finds: [{ label: 'Full name' }, { label: 'Email' }, { label: 'Your workspaces', words: 'leave' }] },
        {
          href: '/account/settings/preferences', label: 'Preferences', icon: SunMoon, words: 'appearance',
          finds: [
            { label: 'Theme', words: 'dark light mode colors' },
            { label: 'Style', words: 'midnight paper retro evergreen look' },
            { label: 'Layout', words: 'full width floating panels' },
            { label: 'Background', words: 'glass wallpaper picture photo' },
            { label: 'Sound effects', words: 'sounds mute alerts' },
          ],
        },
        { href: '/account/settings/snippets', label: 'Snippets', icon: TextQuote, words: 'templates shortcuts canned signature' },
      ],
    },
    {
      id: 'agent', href: '/account/settings/agent', label: name, line: 'Your agent, and how it works for you.', icon: BotMessageSquare,
      pages: [
        { href: '/account/settings/name-and-model', label: 'Name and model', icon: Tag, words: 'assistant wake word rename', finds: [{ label: 'Model', words: 'claude main agent' }] },
        { href: '/account/settings/autonomy', label: `What ${name} can do`, icon: Hand, words: 'autonomy permission approve first passes', finds: [{ label: 'Agents work on their own', words: 'automatic start' }, { label: 'Chat delegation', words: 'help researcher writer' }, { label: 'Roles', words: 'teammates' }] },
        { href: '/account/settings/memory', label: 'Memory', icon: Lightbulb, words: 'learned remember knows' },
        { href: '/account/settings/models', label: 'Models', icon: Cpu, words: 'model providers ollama claude code chatgpt jobs cost usage' },
        { href: '/account/settings/meetings', label: 'Meetings', icon: PhoneCall, meetingsOnly: true, words: 'attend call in' },
      ],
    },
    {
      id: 'apps', href: '/account/settings/apps', label: 'Connected apps', line: `What ${name} can use, and where you can use ${name}.`, icon: Blocks, section: 'team-chat', fill: 'shapes',
      pages: [
        { href: '/account/settings/connectors', label: 'Connectors', icon: Plug, words: 'integrations gmail outlook google calendar slack linear github mcp servers' },
        { href: '/account/settings/import', label: 'Import', icon: Upload, words: 'csv notion linear spreadsheet' },
        { href: '/account/settings/mcp', label: 'Other AI apps', icon: Bot, words: 'ni mcp claude chatgpt cursor' },
      ],
    },
    {
      id: 'talking', href: '/account/settings/talking', label: 'Talking and recording', line: 'Meetings, your voice and your phone.', icon: Mic, section: 'calendar', fill: 'shapes',
      pages: [
        { href: '/account/settings/recording', label: 'Recording', icon: CircleDot, words: 'audio microphone meetings capture transcription' },
        { href: '/account/settings/voice', label: 'Voice', icon: AudioLines, words: 'voiceprint read aloud speech' },
        { href: '/account/settings/dictation', label: 'Dictation', icon: Keyboard, words: 'type with your voice speak', finds: [{ label: 'Remove filler words', words: 'um uh' }] },
        { href: '/account/settings/vocabulary', label: 'Vocabulary', icon: SpellCheck, words: 'spelling names terms words' },
        { href: '/account/settings/phone', label: 'Phone', icon: Smartphone, words: 'text sms number call' },
      ],
    },
    {
      id: 'customers', href: '/account/settings/customers', label: 'Customers', line: 'How people reach you, and what happens next.', icon: Contact, section: 'contacts', fill: 'shapes',
      pages: [
        { href: '/account/settings/leads', label: 'Leads', icon: UserRoundPlus, words: 'enquiries new customers alerts' },
        { href: '/account/settings/calls', label: 'Calls', icon: Phone, words: 'phone answer answering number forwarding receptionist voicemail bookings prices minutes' },
        { href: '/account/settings/email-crm', label: 'Email and CRM', icon: Mail, words: 'inbox sync contacts companies lanes stages mail' },
      ],
    },
    {
      id: 'computers', href: '/account/settings/computers', label: 'Computers and devices', line: 'Where your agents work, and what you’ve signed in on.', icon: Laptop, section: 'seo', fill: 'shapes',
      pages: [
        { href: '/account/settings/environments', label: 'Environments', icon: Server, words: 'mac cloud sandbox folders' },
        { href: '/account/settings/devices', label: 'Devices', icon: Microchip, words: 'hardware token button display' },
      ],
    },
    {
      id: 'workspace', href: '/account/settings/organization', label: 'Workspace', line: 'This workspace, and everyone in it.', icon: Building2, section: 'drive', fill: 'first',
      pages: [
        { href: '/account/settings/workspace', label: 'General', icon: Building2, words: 'slug transfer merge leave delete', finds: [{ label: 'Workspace name' }, { label: 'Product facts', words: 'document calls' }, { label: 'Delete this workspace' }] },
        { href: '/account/settings/features', label: 'Features', icon: ToggleRight, words: 'turn on off crm seo studio flows' },
        { href: '/account/settings/people', label: 'People', icon: UsersRound, words: 'members invite team roles admin', finds: [{ label: 'Invite link', words: 'join' }] },
        { href: '/account/settings/labels', label: 'Labels', icon: Tags, words: 'tags colors' },
        { href: '/account/settings/custom-fields', label: 'Custom fields', icon: ListPlus, words: 'properties' },
        { href: '/account/settings/billing', label: 'Billing', icon: CreditCard, words: 'plan payment invoice credits subscription upgrade' },
        { href: '/account/settings/developer', label: 'Developer', icon: Bug, localOnly: true },
      ],
    },
  ]
}

/** What this person sees: the pages behind a switch left out, and a group with none. Pure. */
export function shownAreas(areas: SettingsArea[], on: { meetings: boolean; local: boolean }): SettingsArea[] {
  return areas
    .map((a) => ({ ...a, pages: a.pages.filter((p) => (!p.meetingsOnly || on.meetings) && (!p.localOnly || on.local)) }))
    .filter((a) => a.pages.length > 0)
}

export const settingsSubPath = (href: string): string => href.replace(/^\/account\/settings\/?/, '').replace(/[?#].*$/, '').replace(/\/+$/, '')

export interface SettingsPlace {
  area: SettingsArea
  /** The page under the group; null on the group itself. */
  page: SettingsPageItem | null
  /** Below that page (a connector's own page). */
  below: boolean
}

/** Where a sub-path is among the groups; null when it is in none of them (Feedback, an unknown page). Pure. */
export function placeOf(areas: SettingsArea[], subPath: string): SettingsPlace | null {
  const at = settingsSubPath(subPath)
  for (const area of areas) {
    if (settingsSubPath(area.href) === at) return { area, page: null, below: false }
    for (const page of area.pages) {
      const own = settingsSubPath(page.href)
      if (own === at) return { area, page, below: false }
      if (at.startsWith(`${own}/`)) return { area, page, below: true }
    }
  }
  return null
}

export interface SettingsHit {
  key: string
  label: string
  /** Where it is: "Talking and recording", or "Talking and recording, Voice". */
  where: string
  href: SettingsHref
  /** The setting to light on the page. */
  light?: string
}

const plain = (s: string) => s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f’']/g, '')

/** "Find a setting": pages and settings holding every word typed, those whose own name does first. Pure. */
export function findSettings(areas: SettingsArea[], query: string): SettingsHit[] {
  const words = plain(query).split(/\s+/).filter(Boolean)
  if (words.length === 0) return []
  const hits: { hit: SettingsHit; rank: number }[] = []
  const add = (hit: SettingsHit, other: string) => {
    const name = plain(hit.label)
    const all = `${name} ${plain(other)}`
    if (!words.every((w) => all.includes(w))) return
    hits.push({ hit, rank: words.every((w) => name.includes(w)) ? (name.startsWith(words[0]) ? 0 : 1) : 2 })
  }
  for (const area of areas) {
    for (const page of area.pages) {
      add({ key: page.href, label: page.label, where: area.label, href: page.href }, `${page.words ?? ''} ${area.label}`)
      for (const f of page.finds ?? []) add({ key: `${page.href}#${f.label}`, label: f.label, where: `${area.label}, ${page.label}`, href: page.href, light: f.label }, f.words ?? '')
    }
  }
  return hits.sort((a, b) => a.rank - b.rank).map((h) => h.hit)
}
