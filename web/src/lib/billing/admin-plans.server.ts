// Server-only: reading and saving the plans on the admin page. A price is set
// here and nowhere else.
import type { SupabaseClient } from '@supabase/supabase-js'
import type Stripe from 'stripe'
import { fetchAllRows } from '@/lib/supabase/paging'
import { activePrice, type AdminPlan, type AdminPlansData, type AdminPrice, type SavePlanInput } from './admin-plans'
import { runPriceMoves } from './notices.server'
import type { CompareSection, PlanInterval } from './plans'
import { clearPlansCache } from './plans.server'

export class SavePlanError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message)
  }
}

const INTERVALS: PlanInterval[] = ['month', 'year']

export async function readAdminPlans(service: SupabaseClient, stripeReady: boolean): Promise<AdminPlansData> {
  const [plans, prices, settings, subs, users] = await Promise.all([
    service
      .from('ai_plan_definitions')
      .select('id, display_name, description, cta_label, feature_highlights, is_default, is_visible, purchase_action, trial_days, monthly_cost_limit_usd')
      .or('is_default.eq.true,purchase_action.in.(plan,subscription)')
      .order('sort_order', { ascending: true }),
    service.from('plan_prices').select('id, plan_id, interval, amount_cents, stripe_price_id, active, created_at, created_by, retired_at').order('created_at', { ascending: false }),
    service.from('billing_settings').select('credit_amounts_usd, credit_percent_added, compare').maybeSingle(),
    fetchAllRows<{ stripe_price_id: string | null; user_id: string }>(() =>
      service.from('subscriptions').select('stripe_price_id, user_id').in('status', ['active', 'trialing', 'past_due']).not('stripe_price_id', 'is', null).order('id'),
    ),
    fetchAllRows<{ plan_id: string | null; user_id: string }>(() => service.from('ai_user_plans').select('plan_id, user_id').order('user_id')),
  ])
  const failed = plans.error ?? prices.error ?? settings.error ?? subs.error ?? users.error
  if (failed || !settings.data) throw new Error(`plans: ${failed?.message ?? 'no settings row'}`)

  const count = <T,>(rows: T[] | null, key: (r: T) => string | null) => {
    const n = new Map<string, number>()
    for (const r of rows ?? []) {
      const k = key(r)
      if (k) n.set(k, (n.get(k) ?? 0) + 1)
    }
    return n
  }
  const onPrice = count(subs.data, (r) => r.stripe_price_id)
  const onPlan = count(users.data, (r) => r.plan_id)

  return {
    stripeReady,
    settings: { creditAmounts: settings.data.credit_amounts_usd, percentAdded: Number(settings.data.credit_percent_added), compare: settings.data.compare },
    plans: (plans.data ?? [])
      // The hidden plan last: nothing on it is edited.
      .sort((a, b) => Number(a.purchase_action === 'subscription') - Number(b.purchase_action === 'subscription'))
      .map((p): AdminPlan => ({
      id: p.id,
      name: p.display_name,
      button: p.cta_label ?? '',
      description: p.description ?? '',
      features: p.feature_highlights ?? [],
      kind: p.is_default ? 'free' : p.purchase_action === 'plan' ? 'paid' : 'hidden',
      shown: p.is_visible,
      trialDays: p.trial_days,
      aiLimit: p.monthly_cost_limit_usd === null ? null : Number(p.monthly_cost_limit_usd),
      people: onPlan.get(p.id) ?? 0,
      prices: (prices.data ?? [])
        .filter((r) => r.plan_id === p.id)
        .map((r): AdminPrice => ({
          id: r.id,
          interval: r.interval,
          amount: r.amount_cents,
          stripePriceId: r.stripe_price_id,
          active: r.active,
          createdAt: r.created_at,
          createdBy: r.created_by?.startsWith('migration') ? null : r.created_by,
          retiredAt: r.retired_at,
          people: onPrice.get(r.stripe_price_id ?? '') ?? 0,
        })),
    })),
  }
}

const text = (v: unknown, name: string, max: number, optional = false): string => {
  if (typeof v !== 'string' || (!optional && !v.trim()) || v.length > max) throw new SavePlanError(`${name} is missing or too long.`)
  return v.trim()
}
const lines = (v: unknown): string[] => {
  if (!Array.isArray(v) || v.length > 20) throw new SavePlanError('List up to 20 things it includes.')
  return v.map((l) => text(l, 'A line of what it includes', 120, true)).filter(Boolean)
}

/** Check what the page sent. Amounts are cents of one bill; a yearly one is twelve whole months of them. */
export function parseSavePlan(body: unknown): SavePlanInput {
  const b = (body ?? {}) as Record<string, unknown>
  const prices = (b.prices ?? {}) as Record<string, { amount?: unknown; move?: unknown } | undefined>
  const price = (interval: PlanInterval) => {
    const amount = prices[interval]?.amount ?? null
    if (amount !== null && (typeof amount !== 'number' || !Number.isInteger(amount) || amount < 100 || amount > 5_000_000)) {
      throw new SavePlanError(`The ${interval === 'year' ? 'yearly' : 'monthly'} price has to be at least $1.`)
    }
    return { amount, move: prices[interval]?.move === true }
  }
  const trialDays = Number(b.trialDays ?? 0)
  if (!Number.isInteger(trialDays) || trialDays < 0 || trialDays > 90) throw new SavePlanError('The free trial is 0 to 90 days.')
  const aiLimit = b.aiLimit === null || b.aiLimit === undefined ? null : Number(b.aiLimit)
  if (aiLimit !== null && (!Number.isFinite(aiLimit) || aiLimit < 0 || aiLimit > 10_000)) throw new SavePlanError('Set the AI every month in dollars.')
  return {
    id: text(b.id, 'The plan', 40),
    name: text(b.name, 'The name', 40),
    button: text(b.button, 'The button', 40, true),
    description: text(b.description, 'The line under the price', 140, true),
    features: lines(b.features),
    shown: b.shown === true,
    trialDays,
    aiLimit,
    prices: { month: price('month'), year: price('year') },
  }
}

/** The plan's product in Stripe, made the first time. Its id comes from ours, so it is never made twice. */
async function stripeProduct(stripe: Stripe, planId: string, name: string): Promise<string> {
  const id = `ni_plan_${planId.replaceAll('-', '')}`
  try {
    await stripe.products.create({ id, name: `Native Intelligence ${name}`, metadata: { plan_id: planId } })
  } catch (err) {
    if ((err as { code?: string }).code !== 'resource_already_exists') throw err
    await stripe.products.update(id, { name: `Native Intelligence ${name}`, active: true })
  }
  return id
}

/**
 * Save a plan. A new amount becomes a new Stripe price first, then the row, the
 * old row's retirement and the plan's own fields in one transaction (save_plan,
 * migration 749). Either all of it is saved or none: when Stripe doesn't answer
 * nothing was written, and when the database refuses the new Stripe price is
 * archived again.
 */
export async function savePlan(deps: { service: SupabaseClient; stripe: Stripe | null; by: string }, input: SavePlanInput): Promise<{ moving: number }> {
  const { service, stripe, by } = deps
  const plan = (await readAdminPlans(service, !!stripe)).plans.find((p) => p.id === input.id)
  if (!plan) throw new SavePlanError('That plan isn’t there any more. Reload the page.', 404)
  if (plan.kind === 'hidden') throw new SavePlanError('This plan keeps the terms people were given, so it can’t be changed.')
  const paid = plan.kind === 'paid'
  if (paid && input.aiLimit === null) throw new SavePlanError('A paid plan needs a limit on its AI.')
  if (paid && input.shown && INTERVALS.every((i) => input.prices[i].amount === null)) throw new SavePlanError('A plan on the pricing page needs a price.')

  const changes = paid
    ? INTERVALS.flatMap((interval) => {
        const { amount, move } = input.prices[interval]
        const old = activePrice(plan, interval)
        if ((old?.amount ?? null) === amount && (amount === null || old?.stripePriceId)) return []
        return [{ interval, amount, move }]
      })
    : []

  const made = new Map<PlanInterval, string>()
  const archive = (id: string) => stripe!.prices.update(id, { active: false }).catch((err) => console.error(`[plans] could not archive ${id} in Stripe:`, err instanceof Error ? err.message : err))
  if (changes.some((c) => c.amount !== null)) {
    if (!stripe) throw new SavePlanError('This environment has no Stripe key, so a price can’t be made. Nothing was saved.', 503)
    try {
      const product = await stripeProduct(stripe, plan.id, input.name)
      for (const c of changes) {
        if (c.amount === null) continue
        const price = await stripe.prices.create({ product, currency: 'usd', unit_amount: c.amount, recurring: { interval: c.interval }, metadata: { plan_id: plan.id, by } })
        made.set(c.interval, price.id)
      }
    } catch (err) {
      console.error('[plans] Stripe refused a new price:', err instanceof Error ? err.message : err)
      await Promise.all([...made.values()].map(archive))
      throw new SavePlanError('Stripe didn’t answer, so nothing was saved.', 502)
    }
  }

  const { data, error } = await service.rpc('save_plan', {
    p_plan_id: plan.id,
    p_fields: {
      display_name: input.name,
      cta_label: input.button,
      description: input.description,
      feature_highlights: input.features,
      is_visible: input.shown,
      ...(paid ? { trial_days: input.trialDays, monthly_cost_limit_usd: input.aiLimit } : {}),
    },
    p_prices: changes.map((c) => ({ interval: c.interval, amount_cents: c.amount, stripe_price_id: made.get(c.interval) ?? null, move: c.move })),
    p_by: by,
  })
  if (error) {
    console.error('[plans] save_plan failed:', error.message)
    await Promise.all([...made.values()].map(archive))
    throw new SavePlanError('The database didn’t take it, so nothing was saved.', 500)
  }
  clearPlansCache()

  const rows = (data ?? []) as { retired_stripe_price_id: string | null; moving: number }[]
  // Archived in Stripe too: nobody new can pay it. Whoever is on it goes on paying it.
  if (stripe) await Promise.all(rows.flatMap((r) => (r.retired_stripe_price_id ? [archive(r.retired_stripe_price_id)] : [])))
  const moving = rows.reduce((n, r) => n + r.moving, 0)
  // The emails, and the lower prices, go now; the daily cron takes up what is left.
  if (moving && stripe) await runPriceMoves(service, stripe).catch((err) => console.error('[plans] price moves wait for the cron:', err))
  return { moving }
}

/** A plan nobody sees until it is shown. */
export async function addPlan(service: SupabaseClient, name: string): Promise<string> {
  const { data: last } = await service.from('ai_plan_definitions').select('sort_order').eq('purchase_action', 'plan').order('sort_order', { ascending: false }).limit(1).maybeSingle()
  const clean = text(name, 'The name', 40)
  const { data, error } = await service
    .from('ai_plan_definitions')
    .insert({
      name: `plan_${clean.toLowerCase().replace(/[^a-z0-9]+/g, '_')}_${Date.now().toString(36)}`,
      display_name: clean,
      cta_label: `Choose ${clean}`,
      purchase_action: 'plan',
      is_visible: false,
      is_default: false,
      monthly_cost_limit_usd: 15,
      feature_highlights: [],
      sort_order: (last?.sort_order ?? 0) + 10,
    })
    .select('id')
    .single()
  if (error) throw new Error(`add plan: ${error.message}`)
  return data.id
}

function parseCompare(v: unknown): CompareSection[] {
  if (!Array.isArray(v) || v.length > 12) throw new SavePlanError('The compare list has up to 12 groups.')
  const cell = (c: unknown) => (typeof c === 'boolean' ? c : text(c, 'A cell of the compare list', 40))
  return v.map((s) => {
    const rows = (s as { rows?: unknown }).rows
    if (!Array.isArray(rows) || rows.length > 40) throw new SavePlanError('A group has up to 40 rows.')
    return { title: text((s as { title?: unknown }).title, 'A group’s name', 40), rows: rows.map((r) => ({ label: text(r?.label, 'A row’s name', 80), free: cell(r?.free), paid: cell(r?.paid) })) }
  })
}

export async function saveSettings(service: SupabaseClient, by: string, body: unknown): Promise<void> {
  const b = (body ?? {}) as Record<string, unknown>
  const update: Record<string, unknown> = {}
  if (b.creditAmounts !== undefined) {
    const amounts = b.creditAmounts
    if (!Array.isArray(amounts) || !amounts.length || amounts.length > 6 || amounts.some((n) => !Number.isInteger(n) || n < 1 || n > 10_000)) throw new SavePlanError('Set one to six amounts, in whole dollars.')
    update.credit_amounts_usd = [...new Set(amounts as number[])].sort((x, y) => x - y)
  }
  if (b.percentAdded !== undefined) {
    const percent = Number(b.percentAdded)
    if (!Number.isFinite(percent) || percent < 0 || percent > 500) throw new SavePlanError('What we add to the AI’s cost is 0% to 500%.')
    update.credit_percent_added = percent
  }
  if (b.compare !== undefined) update.compare = parseCompare(b.compare)
  if (!Object.keys(update).length) throw new SavePlanError('Nothing to save.')
  const { error } = await service.from('billing_settings').update({ ...update, updated_at: new Date().toISOString(), updated_by: by }).eq('id', true)
  if (error) throw new Error(`billing_settings: ${error.message}`)
  clearPlansCache()
}
