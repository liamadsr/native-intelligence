/** Mail's lanes: which lane an email is in, what a lane may be, and the words on its line. */
import { describe, expect, it } from 'vitest'
import { currentAsk, homeLane, laneOf, lanesOf, needsYou, otherGroup, parseLane, parseLaneChange, parseMailSettingsPatch, ruledLane, type LanePeople, type LaneRow, type LaneThread } from '../lanes'
import { laneTime, lineWords, restLine } from '../lane-words'

const NOW = Date.parse('2026-12-29T15:00:00Z')
const OWN = '11111111-1111-4111-8111-111111111111'
const row = (over: Partial<LaneRow>): LaneRow => ({ id: OWN, kind: 'own', name: 'Suppliers', rule: 'Suppliers', people: [], domains: [], position: 1, ...over })
const people: LanePeople = { teamEmails: new Set(['pat@personal.example']), teamDomains: new Set(['fernhill.example']), customerEmails: new Set(['kit@mail.example']), customerDomains: new Set(['larkspur.example']) }
const mail = (over: Partial<LaneThread> = {}): LaneThread => ({ from_email: 'someone@elsewhere.example', auto_classified: 'personal', ...over })

describe('the lanes', () => {
  it('are Needs you, Customers, Team, the person’s own in their order, Everything else', () => {
    const lanes = lanesOf([row({ id: 'b', name: 'B', position: 2 }), row({ id: 'a', name: 'A', position: 1 }), row({ id: 'x', kind: 'team', name: null })])
    expect(lanes.map((l) => l.name)).toEqual(['Needs you', 'Customers', 'Team', 'A', 'B', 'Everything else'])
  })
})

describe('Needs you', () => {
  it('holds what waits on the person, and never what looks like phishing', () => {
    expect(needsYou(mail({ needs_reply: true }), NOW)).toBe(true)
    expect(needsYou(mail({ held: true }), NOW)).toBe(true)
    expect(needsYou(mail(), NOW)).toBe(false)
    expect(needsYou(mail({ needs_reply: true, trust: 'suspicious', trust_message_id: 'm', provider_message_id: 'm' }), NOW)).toBe(false)
  })
  it('lets an important email go a week after it was read', () => {
    const at = (days: number) => new Date(NOW - days * 86_400_000).toISOString()
    expect(needsYou(mail({ important_reason: 'money', important_at: at(30), is_unread: true }), NOW)).toBe(true)
    expect(needsYou(mail({ important_reason: 'money', important_at: at(6), is_unread: false }), NOW)).toBe(true)
    expect(needsYou(mail({ important_reason: 'money', important_at: at(8), is_unread: false }), NOW)).toBe(false)
  })
  it('borrows an email from its own lane', () => {
    const t = mail({ from_email: 'dana@larkspur.example' })
    expect(laneOf({ ...t, needs_reply: true }, [], people, NOW)).toBe('needs')
    expect(laneOf(t, [], people, NOW)).toBe('customers')
  })
})

describe('an email’s own lane', () => {
  it('goes by who wrote: a teammate, a company in Contacts, else Everything else', () => {
    expect(homeLane(mail({ from_email: 'Priya@Fernhill.example' }), [], people)).toBe('team')
    expect(homeLane(mail({ from_email: 'pat@personal.example' }), [], people)).toBe('team')
    expect(homeLane(mail({ from_email: 'kit@mail.example' }), [], people)).toBe('customers')
    expect(homeLane(mail({ from_email: 'news@larkspur.example', auto_classified: 'newsletter' }), [], people)).toBe('other')
    expect(homeLane(mail(), [], people)).toBe('other')
    expect(homeLane(mail({ from_email: null }), [], people)).toBe('other')
  })
  it('where the person put it beats their rule, their rule beats the app’s reading, that beats who wrote', () => {
    const rows = [row({}), row({ id: 'c', kind: 'customers', name: null, rule: null, people: ['dana@larkspur.example'] })]
    const dana = { from_email: 'dana@larkspur.example' }
    expect(homeLane(mail({ ...dana, lane: 'team', lane_by: 'person' }), rows, people)).toBe('team')
    expect(homeLane(mail({ ...dana, lane: OWN, lane_by: 'app' }), rows, people)).toBe('customers')
    expect(homeLane(mail({ from_email: 'sam@larkspur.example', lane: OWN, lane_by: 'app' }), rows, people)).toBe(OWN)
  })
  it('a lane since removed counts for nothing', () => {
    expect(homeLane(mail({ from_email: 'dana@larkspur.example', lane: 'gone', lane_by: 'person' }), [], people)).toBe('customers')
  })
  it('an address beats its domain', () => {
    const rows = [row({ id: 'a', domains: ['larkspur.example'] }), row({ id: 'b', people: ['dana@larkspur.example'] })]
    expect(ruledLane('Dana@larkspur.example', rows)).toBe('b')
    expect(ruledLane('sam@larkspur.example', rows)).toBe('a')
    expect(ruledLane('sam@sub.larkspur.example', rows)).toBeNull()
  })
  it('Everything else is grouped', () => {
    expect(otherGroup(mail())).toBe('mail')
    expect(otherGroup(mail({ auto_classified: 'transactional' }))).toBe('updates')
    expect(otherGroup(mail({ auto_classified: 'newsletter' }))).toBe('newsletters')
    expect(otherGroup({ ...mail(), folder: 'spam' })).toBe('junk')
  })
})

describe('the ask', () => {
  it('counts only for the newest message', () => {
    expect(currentAsk({ ask: 'Wants a call', ask_message_id: 'm2', provider_message_id: 'm2' })).toBe('Wants a call')
    expect(currentAsk({ ask: 'Wants a call', ask_message_id: 'm1', provider_message_id: 'm2' })).toBeNull()
    expect(currentAsk({ ask: 'Wants a call', provider_message_id: null })).toBeNull()
  })
})

describe('what a person may set', () => {
  it('settings: known keys with the right kind of value', () => {
    expect(parseMailSettingsPatch({ tidy: false, followup_days: null })).toEqual({ tidy: false, followup_days: null })
    for (const bad of [null, {}, [], { tidy: 'no' }, { followup_days: 0 }, { followup_days: 31 }, { followup_days: 1.5 }, { receipts: true }]) expect(parseMailSettingsPatch(bad)).toBeNull()
  })
  it('a lane: a name and a line', () => {
    expect(parseLane({ name: ' Suppliers ', rule: 'Anyone\nwe buy from' })).toEqual({ name: 'Suppliers', rule: 'Anyone we buy from' })
    for (const bad of [null, { name: 'A' }, { name: '', rule: 'x' }, { name: 'x'.repeat(41), rule: 'x' }, { name: 'x', rule: 'x'.repeat(301) }]) expect(parseLane(bad)).toBeNull()
  })
  it('who always goes there: addresses and domains, sorted apart; the app’s lanes keep their names', () => {
    expect(parseLaneChange({ always: ['Dana@Larkspur.example', '@northgate.example', 'dana@larkspur.example'] }, { own: false })).toEqual({ people: ['dana@larkspur.example'], domains: ['northgate.example'] })
    expect(parseLaneChange({ always: ['not an address'] }, { own: true })).toBeNull()
    expect(parseLaneChange({ name: 'Clients' }, { own: false })).toBeNull()
    expect(parseLaneChange({}, { own: true })).toBeNull()
  })
})

describe('the words on a line', () => {
  const now = new Date(2026, 11, 29, 15, 0)
  it('when', () => {
    expect(laneTime(new Date(2026, 11, 29, 9, 12).toISOString(), now)).toMatch(/^9:12\sAM$/)
    expect(laneTime(new Date(2026, 11, 28, 23, 59).toISOString(), now)).toBe('Yesterday')
    expect(laneTime(new Date(2026, 11, 24, 9, 0).toISOString(), now)).toBe('Dec 24')
    expect(laneTime(new Date(2025, 11, 24, 9, 0).toISOString(), now)).toBe('Dec 24, 2025')
    expect(laneTime('nonsense', now)).toBe('')
  })
  it('what: the ask, else the subject, else the first words; nothing until the subject is here', () => {
    expect(lineWords({ ask: 'Wants a call', subject: 'January' })).toEqual({ main: 'Wants a call', rest: 'January' })
    expect(lineWords({ subject: 'January', snippet: 'Hi' })).toEqual({ main: 'January', rest: 'Hi' })
    expect(lineWords({ subject: '', snippet: 'Hi' })).toEqual({ main: 'Hi', rest: '' })
    expect(lineWords({ subject: '' })?.main).toBe('No subject')
    expect(lineWords({})).toBeNull()
    expect(lineWords({ header_unavailable: true })?.main).toBe('Couldn’t load this line')
  })
  it('the rest, counted', () => {
    expect(restLine(39, 26)).toBe('The other 39 are sorted, and 26 things are done.')
    expect(restLine(1, 1)).toBe('The other one is sorted, and 1 thing is done.')
    expect(restLine(0, 3)).toBe('3 things are done.')
    expect(restLine(0, 0)).toBeNull()
  })
})
