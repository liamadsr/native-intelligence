/**
 * Who would buy from this company: the searches the Prospecting page fills in.
 *
 * One small model call reads the company profile the app already keeps and
 * writes four kinds of business, each with a place, who to reach and a search
 * in one line, plus one search for partners and one for investors. They are
 * kept with the profile (`company.metadata.prospecting_kinds`) under a
 * fingerprint of what was read, so they are made again only when the profile
 * says something else. Nothing here calls the search service.
 */
import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { z } from 'zod'
import { runUtilityTask, type UtilityUsageReport } from '@/lib/eve/utility/run-utility'
import { logRunUsage } from '@/lib/writing/review'
import { wrapUntrusted } from '@/lib/email/untrusted'
import { buildIcpDraft, ownWords } from './icp'
import { cleanKinds, readKinds, type ProspectKinds } from './kinds-view'
import type { SourceCompanyRow } from './source-company'

/** Raise it when the prompt changes what a good answer is: every profile is read again once. */
const KINDS_VERSION = 1

const Suggestion = z.object({
  label: z.string().describe('The kind of business in one to three words, plural: "Hotels", "Interior designers".'),
  search: z.string().describe('The search in one line, at most 14 words, starting with the kind: "Hotels in New York City with rugs in their rooms, halls or lobby".'),
  place: z.string().nullable().describe('The city, region or country to look in, exactly as the profile has it. Null when the profile names none.'),
  who: z.array(z.string()).describe('One to three job titles of who decides there, plural: "Housekeeping managers".'),
})

export const ProspectKindsSchema = z.object({
  does: z.string().nullable().describe('What the company does, as the end of "<name> …": "cleans and repairs rugs". At most 8 words, no place, no full stop. Null when the profile doesn’t say.'),
  place: z.string().nullable().describe('Where it works, exactly as the profile has it. Null when the profile names no place.'),
  kinds: z.array(Suggestion).describe('Exactly four different kinds of business that would buy.'),
  partners: Suggestion.nullable().describe('Businesses that serve the same buyers and could send people over.'),
  investors: Suggestion.nullable().describe('Investors who back companies like this one.'),
})

/** What the model reads, and what the fingerprint is of. Null when the profile says nothing about what the company does. */
export function profileText(company: SourceCompanyRow): string | null {
  const { icp } = buildIcpDraft(company, 'buyers')
  const blob = ((company.metadata as { enrichment?: { fields?: Record<string, { value?: unknown }> } } | null)?.enrichment?.fields ?? {}) as Record<string, { value?: unknown }>
  const field = (key: string) => (typeof blob[key]?.value === 'string' ? (blob[key].value as string).trim() : '')
  const what = icp.source.what_we_sell || (company.description ?? '').trim()
  if (!what) return null
  const place = [company.city, company.state, company.country].map((p) => (p ?? '').trim()).filter(Boolean).join(', ')
  return [
    `Name: ${company.name ?? ''}`,
    `Website: ${company.domain ?? ''}`,
    `What it does: ${what}`,
    `In the owner’s own words (this is right where the rest differs): ${ownWords(company.metadata)}`,
    `Description: ${(company.description ?? '').trim()}`,
    `Products and services: ${field('products_and_services')}`,
    `Sells to: ${field('target_customer')}`,
    `Buyers: ${field('buyer_titles')}`,
    `Problems it solves: ${field('use_cases')}`,
    `Customers: ${field('known_customers')}`,
    `Industry: ${(company.industry ?? '').trim()}`,
    `Address: ${[field('address'), place].filter(Boolean).join('; ')}`,
  ]
    .filter((line) => !/:\s*$/.test(line))
    .join('\n')
    .slice(0, 6_000)
}

export function profileFingerprint(text: string): string {
  return createHash('sha256').update(`${KINDS_VERSION}\n${text}`).digest('hex').slice(0, 24)
}

/** The saved suggestions when they still match the profile, and whether there is a profile to read. */
export function currentKinds(company: SourceCompanyRow | null): { kinds: ProspectKinds | null; stale: boolean } {
  if (!company) return { kinds: null, stale: false }
  const text = profileText(company)
  const saved = readKinds(company.metadata)
  if (!text) return { kinds: null, stale: false }
  const fresh = saved?.fingerprint === profileFingerprint(text)
  return { kinds: saved, stale: !fresh }
}

const lowerFirst = (s: string): string => s.replace(/[.\s]+$/, '').replace(/^[A-Z](?=[a-z])/, (c) => c.toLowerCase())

/** Keep what the person says their company does. */
export async function saveOwnWords(service: SupabaseClient, args: { company: SourceCompanyRow; does: string }): Promise<SourceCompanyRow> {
  const { company } = args
  const does = args.does.replace(/\s+/g, ' ').trim().slice(0, 300)
  const { data, error: readError } = await service.from('company').select('metadata, description').eq('id', company.id).eq('workspace_id', company.workspace_id).maybeSingle()
  if (readError || !data) throw new Error(readError?.message ?? 'company not found')
  const row = data as { metadata?: unknown; description?: string | null }
  const base = row.metadata && typeof row.metadata === 'object' && !Array.isArray(row.metadata) ? (row.metadata as Record<string, unknown>) : {}
  const patch = {
    metadata: { ...base, prospecting_does: does },
    // Contacts shows a description too: filled when there is none, never replaced.
    ...(row.description?.trim() ? {} : { description: does }),
  }
  const { error } = await service.from('company').update(patch).eq('id', company.id).eq('workspace_id', company.workspace_id)
  if (error) throw new Error(error.message)
  return { ...company, ...patch }
}

export interface MakeKindsDeps {
  run?: typeof runUtilityTask
}

/**
 * Write the suggestions for a company, once per profile. Returns what is saved
 * now. Throws when the model call fails; the page then shows the plain box.
 */
export async function makeKinds(
  service: SupabaseClient,
  args: { company: SourceCompanyRow; userId: string; chatgptPlan: boolean },
  deps: MakeKindsDeps = {},
): Promise<ProspectKinds | null> {
  const { company, userId } = args
  const now = currentKinds(company)
  if (!now.stale) return now.kinds
  const text = profileText(company)
  if (!text) return null

  const started = Date.now()
  let report: UtilityUsageReport | undefined
  let result: Awaited<ReturnType<typeof runUtilityTask>> | undefined
  try {
    result = await (deps.run ?? runUtilityTask)({
      kind: 'prospect_kinds',
      supabase: service,
      workspaceId: company.workspace_id,
      userId,
      ...(args.chatgptPlan ? { chatgptPlan: true } : {}),
      outputSchema: ProspectKindsSchema,
      message: `The company’s profile:\n\n${wrapUntrusted(text, 'WEB')}`,
      onUsage: (usage: UtilityUsageReport) => {
        report = usage
      },
    })
  } finally {
    await logRunUsage(userId, 'prospect_kinds', report, result, started, { workspace_id: company.workspace_id })
  }
  const kinds = cleanKinds(ProspectKindsSchema.parse((result as unknown as { object: unknown }).object), text, profileFingerprint(text))
  if (ownWords(company.metadata)) kinds.does = lowerFirst(ownWords(company.metadata))

  // Re-read right before the write, as the profile card does: an enrichment
  // may have written its own part of `metadata` while the model was thinking.
  const { data: fresh, error: readError } = await service.from('company').select('metadata').eq('id', company.id).eq('workspace_id', company.workspace_id).maybeSingle()
  if (readError || !fresh) return kinds
  const metadata = (fresh as { metadata?: unknown }).metadata
  const base = metadata && typeof metadata === 'object' && !Array.isArray(metadata) ? (metadata as Record<string, unknown>) : {}
  const { error } = await service
    .from('company')
    .update({ metadata: { ...base, prospecting_kinds: kinds } })
    .eq('id', company.id)
    .eq('workspace_id', company.workspace_id)
  if (error) console.error('[prospecting] saving the suggestions failed:', error.message)
  return kinds
}
