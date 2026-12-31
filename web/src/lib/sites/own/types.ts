/** A customer's website at an address they own (migration 758). Client-safe. */

export type DomainState = 'waiting' | 'on' | 'broken'
export type DomainWhy = 'lines' | 'expired' | 'certificate'

/** One line at the place that keeps their domain, and whether it says what it should. */
export interface DnsLine {
  type: 'CNAME' | 'A' | 'TXT' | 'AAAA'
  /** As such places write it: "www", "@". */
  name: string
  value: string
  ok: boolean
  /** A line that has to go: it sends some people elsewhere. */
  remove?: boolean
}

export interface DomainLink {
  /** The old address, without its domain: "/about-us". */
  from: string
  title: string
  /** The page it leads to ('' is the front page), or null: "This page is gone". */
  to: string | null
}

export interface DomainView {
  host: string
  domain: string
  state: DomainState
  why: DomainWhy | null
  /** Who they bought it from, and who keeps its lines, when the public records say. */
  registrar: { name: string; url: string | null } | null
  linesAt: { name: string; url: string | null } | null
  expiresAt: string | null
  /** Bought here: its lines and its renewal are ours to look after. */
  bought: boolean
  lines: DnsLine[]
  /** The lines are right, and the padlock isn't there yet. */
  certificate: boolean
  /** Its email lines aren't what they were before. */
  mailChanged: boolean
  checkedAt: string | null
  /** Their old website is still there today: this is a move, and its old links are kept. */
  move: { links: DomainLink[]; changed: Array<{ title: string; lines: string[] }> } | null
}

export type DomainAction =
  | { do: 'connect'; address: string }
  | { do: 'check' }
  | { do: 'remove' }
  | { do: 'link'; from: string; to: string | null }
