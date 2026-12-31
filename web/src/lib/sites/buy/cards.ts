/**
 * The card they already pay us with. The money of a purchase is held first and
 * taken only once the name is theirs, so nobody pays for something they didn't
 * get. Nothing here ever sees a card's number.
 */
import type Stripe from 'stripe'
import { getServiceClient } from '@/lib/supabase/service'
import { getStripe } from '@/lib/stripe'
import type { OrderWhy } from './types'

export type Hold = { ok: true; id: string; card: string } | { ok: false; why: Extract<OrderWhy, 'card' | 'no-card' | 'bank'> }
export interface Cards {
  /** "Visa ending 4242", or null without one. */
  card(userId: string): Promise<string | null>
  /** Asked once for one key: Stripe refuses a key whose details changed, and the card may have. Throws when nobody can say whether it was made. */
  hold(args: { userId: string; cents: number; key: string; what: string; present: boolean }): Promise<Hold>
  /** Null: the hold is gone. */
  take(id: string): Promise<{ receipt: string | null } | null>
  letGo(id: string): Promise<void>
  /** A hold made under this key whose answer never reached us. Null: there is none, or it is off already. */
  find(userId: string, key: string): Promise<string | null>
}

const label = (c: { brand?: string; last4?: string } | null | undefined) => (c?.last4 ? `${(c.brand ?? 'card').replace(/^./, (x) => x.toUpperCase())} ending ${c.last4}` : 'Your card')

export function stripeCards(stripe: Pick<Stripe, 'customers' | 'subscriptions' | 'paymentMethods' | 'paymentIntents'> = getStripe()): Cards {
  const account = async (userId: string): Promise<{ stripe_customer_id: string; stripe_subscription_id: string | null } | null> => {
    const { data, error } = await getServiceClient().from('subscriptions').select('stripe_customer_id, stripe_subscription_id').eq('user_id', userId).not('stripe_customer_id', 'is', null).order('created_at', { ascending: false }).limit(1).maybeSingle<{ stripe_customer_id: string; stripe_subscription_id: string | null }>()
    if (error) throw new Error(`card not looked up: ${error.message}`)
    return data
  }
  const find = async (userId: string): Promise<{ customer: string; method: Stripe.PaymentMethod } | null> => {
    const data = await account(userId)
    if (!data) return null
    const customer = await stripe.customers.retrieve(data.stripe_customer_id, { expand: ['invoice_settings.default_payment_method'] })
    if (customer.deleted) return null
    // The one they pay their plan with, then the customer's own, then any.
    const sub = data.stripe_subscription_id ? await stripe.subscriptions.retrieve(data.stripe_subscription_id, { expand: ['default_payment_method'] }).catch(() => null) : null
    const known = [sub?.default_payment_method, customer.invoice_settings?.default_payment_method].find((m): m is Stripe.PaymentMethod => !!m && typeof m === 'object' && m.type === 'card')
    const method = known ?? (await stripe.paymentMethods.list({ customer: customer.id, type: 'card', limit: 1 })).data[0]
    return method ? { customer: customer.id, method } : null
  }
  return {
    async card(userId) {
      const got = await find(userId)
      return got ? label(got.method.card) : null
    },
    async hold({ userId, cents, key, what, present }) {
      const got = await find(userId)
      if (!got) return { ok: false, why: 'no-card' }
      try {
        const intent = await stripe.paymentIntents.create(
          { amount: cents, currency: 'usd', customer: got.customer, payment_method: got.method.id, payment_method_types: ['card'], capture_method: 'manual', confirm: true, ...(present ? { error_on_requires_action: true } : { off_session: true }), description: what, metadata: { ni: 'domain', order: key } },
          { idempotencyKey: `domain-hold-${key}` },
        )
        if (intent.status === 'requires_capture') return { ok: true, id: intent.id, card: label(got.method.card) }
        await stripe.paymentIntents.cancel(intent.id).catch(() => undefined)
        return { ok: false, why: 'bank' }
      } catch (err) {
        const e = err as { type?: string; code?: string }
        if (e.code === 'authentication_required' || e.code === 'payment_intent_authentication_failure') return { ok: false, why: 'bank' }
        if (e.type === 'StripeCardError') return { ok: false, why: 'card' }
        throw err
      }
    },
    async take(id) {
      const receiptOf = (i: Stripe.PaymentIntent) => ({ receipt: typeof i.latest_charge === 'object' ? (i.latest_charge?.receipt_url ?? null) : null })
      const now = await stripe.paymentIntents.retrieve(id, { expand: ['latest_charge'] })
      if (now.status === 'succeeded') return receiptOf(now)
      if (now.status !== 'requires_capture') return null
      return receiptOf(await stripe.paymentIntents.capture(id, { expand: ['latest_charge'] }, { idempotencyKey: `domain-take-${id}` }))
    },
    async letGo(id) {
      const now = await stripe.paymentIntents.retrieve(id)
      if (now.status !== 'canceled' && now.status !== 'succeeded') await stripe.paymentIntents.cancel(id)
    },
    // The list, not the search: what was made a moment ago is in it.
    async find(userId, key) {
      const data = await account(userId)
      const all = data ? (await stripe.paymentIntents.list({ customer: data.stripe_customer_id, limit: 100 })).data : []
      return all.find((i) => i.metadata?.ni === 'domain' && i.metadata.order === key && i.status !== 'canceled')?.id ?? null
    },
  }
}

/** Beside the made-up seller: always the same card, never any money. */
export const madeUpCards: Cards = {
  card: async () => 'Visa ending 4242',
  hold: async ({ what, key }) => (what.includes('nocard-') ? { ok: false, why: 'card' } : { ok: true, id: `made-up-${key}`, card: 'Visa ending 4242' }),
  take: async () => ({ receipt: null }),
  letGo: async () => undefined,
  find: async () => null,
}
