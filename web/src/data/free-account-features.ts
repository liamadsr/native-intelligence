/**
 * What the free account has beside our agent's seat and a company plan: the
 * rows of the public pricing page and of Settings › Billing, so the two can't
 * say different things. Free (migration 746): the whole workspace, and the
 * person's own Claude Code for the agent's work.
 */
export type PlanValue = boolean | string

export interface PlanSection {
  title: string
  rows: { name: string; free: PlanValue; pro: PlanValue; enterprise: PlanValue }[]
}

const everyone = (name: string) => ({ name, free: true, pro: true, enterprise: true })
const withOurAgent = (name: string) => ({ name, free: false, pro: true, enterprise: true })
const companies = (name: string) => ({ name, free: false, pro: false, enterprise: true })

export const FREE_ACCOUNT_SECTIONS: PlanSection[] = [
  {
    title: 'Workspace',
    rows: [
      everyone('Contacts and customers'),
      everyone('Tasks and projects'),
      everyone('Documents'),
      everyone('Mail'),
      everyone('Calendar'),
      everyone('Team chat'),
    ],
  },
  {
    title: 'Your agent',
    rows: [
      { name: 'Runs in', free: 'Your own Claude Code', pro: 'Our agent', enterprise: 'Our agent' },
      everyone('Chat'),
      everyone('Check-ins and briefings'),
      everyone('Helpers'),
      everyone('Meeting notes'),
      everyone('Drafts'),
    ],
  },
  {
    title: 'With our agent',
    rows: [
      withOurAgent('Our agent on our models'),
      withOurAgent('Skills and flows'),
      withOurAgent('Replies spoken in a call'),
      withOurAgent('Assistant joins your meetings'),
      withOurAgent('Cloud coding'),
      withOurAgent('Texting and phone'),
      withOurAgent('Search data'),
      withOurAgent('Finding customers'),
    ],
  },
  {
    title: 'For companies',
    rows: [
      withOurAgent('Priority support'),
      companies('Custom integrations'),
      companies('SSO and advanced sign-in'),
      companies('Dedicated support'),
      companies('SLA guarantees'),
    ],
  },
]

/** Under the list, wherever it is shown. */
export const FREE_ACCOUNT_MAC_NOTE = 'The workspace works on Windows too. Your own agent needs a Mac.'
