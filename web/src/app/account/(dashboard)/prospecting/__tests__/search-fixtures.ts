/**
 * What the first page reads: whether a search can start, and the searches kept
 * with a company. Typed against the product's own shapes, so a renamed field
 * breaks here. Every company in it is made up.
 */
import type { ProspectingReady } from '@/lib/prospecting/ready'
import type { ProspectKinds } from '@/lib/prospecting/kinds-view'
import type { SourceCompanyRow } from '@/lib/prospecting/source-company'
import type { SourcePayload } from '../api'
import { sourcePayload } from './fixtures'

export function ready(overrides: Partial<ProspectingReady> = {}): ProspectingReady {
  return {
    reason: null,
    month_spent_dollars: 0,
    cap_dollars: 20,
    resets_at: '2027-01-01T00:00:00.000Z',
    runs_server: false,
    own_plan: false,
    refused: null,
    ...overrides,
  }
}

/** A rug cleaner: four kinds of buyer, partners and investors. */
export const KINDS: ProspectKinds = {
  fingerprint: 'f1',
  does: 'cleans and repairs rugs',
  place: 'Port Harlow',
  kinds: [
    { label: 'Hotels', search: 'Hotels in Port Harlow with rugs in their rooms', place: 'Port Harlow', who: ['Housekeeping managers', 'General managers'] },
    { label: 'Law firms', search: 'Law firms in Port Harlow with rugs in their lobby', place: 'Port Harlow', who: ['Office managers'] },
    { label: 'Interior designers', search: 'Interior designers in Port Harlow who buy rugs', place: 'Port Harlow', who: ['Owners'] },
    { label: 'Property managers', search: 'Property managers in Port Harlow with furnished halls', place: 'Port Harlow', who: ['Building managers'] },
  ],
  partners: { label: 'Movers', search: 'Movers in Port Harlow who handle rugs', place: 'Port Harlow', who: ['Owners'] },
  investors: { label: 'Funds', search: 'Funds that back home services', place: null, who: ['Partners'] },
}

export const RUG_CARE: SourceCompanyRow = {
  id: 'company-1',
  workspace_id: 'ws-1',
  name: 'Harlow Rug Care',
  domain: 'harlowrugcare.example',
  description: 'Rug cleaning and repair.',
  is_workspace_company: true,
  enrichment_status: 'enriched',
  metadata: {},
}

export function sourceWith(company: SourceCompanyRow | null, overrides: Partial<SourcePayload> = {}, suggested: string | null = null): SourcePayload {
  return { ...sourcePayload(company, suggested), kinds: null, kinds_stale: false, ...overrides } as SourcePayload
}

/** The usual page: the company is known and its searches are written. */
export const readySource = (overrides: Partial<SourcePayload> = {}): SourcePayload => sourceWith(RUG_CARE, { kinds: KINDS, ...overrides })
