import type { PlansData } from '@/lib/billing/plans'

export const PRO = '00000000-0000-4000-8000-000000000901'
export const BUSINESS = '00000000-0000-4000-8000-000000000902'
export const MAX = '00000000-0000-4000-8000-000000000903'

/** The plans as getPlans() gives them. Odd amounts on purpose: a price that is typed somewhere shows up as a different one. */
export const PLANS: PlansData = {
  plans: [
    { id: '00000000-0000-4000-8000-000000000900', name: 'Free', description: 'Runs on your own Claude.', button: 'Start free', features: ['The whole workspace'], free: true, trialDays: 0, ai: { kind: 'none' }, month: null, year: null },
    { id: PRO, name: 'Pro', description: 'Our agent, always on.', button: 'Choose Pro', features: ['AI included every month'], free: false, trialDays: 0, ai: { kind: 'included' }, month: 3700, year: null },
    { id: BUSINESS, name: 'Business', description: 'For all day.', button: 'Choose Business', features: ['Everything in Pro'], free: false, trialDays: 0, ai: { kind: 'times', times: 3 }, month: 8700, year: 92400 },
    { id: MAX, name: 'Max', description: 'For the most.', button: 'Choose Max', features: ['Everything in Business'], free: false, trialDays: 0, ai: { kind: 'times', times: 10 }, month: 21700, year: 236400 },
  ],
  creditAmounts: [10, 25, 50, 100],
  compare: [{ title: 'Workspace', rows: [{ label: 'Mail and calendar', free: true, paid: true }, { label: 'Phone calls', free: false, paid: 'Included' }] }],
}
