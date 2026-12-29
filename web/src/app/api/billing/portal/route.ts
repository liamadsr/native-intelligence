import { NextResponse } from 'next/server'
import type Stripe from 'stripe'
import { notFound } from '@/lib/api-errors'
import { billingFailure, billingUser } from '@/lib/billing/route'
import { getStripe, safeCheckoutOrigin } from '@/lib/stripe'

/**
 * Stripe's page for the card and the receipts, and nothing else. Changing plan and
 * stopping are ours (Settings, Billing): done in Stripe's page they would skip the
 * rules of lib/billing/change-plan.server.ts.
 */
const PORTAL = {
  metadata: { ni: 'card-and-receipts-1' },
  features: {
    customer_update: { enabled: true, allowed_updates: ['email', 'address', 'name', 'tax_id'] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: false },
    subscription_update: { enabled: false },
  },
} satisfies Stripe.BillingPortal.ConfigurationCreateParams

let portalId: string | null = null

/** The configuration above, made in Stripe the first time it is needed. */
async function portalConfiguration(stripe: Stripe): Promise<string> {
  if (portalId) return portalId
  const { data } = await stripe.billingPortal.configurations.list({ active: true, limit: 100 })
  portalId = (data.find((c) => c.metadata?.ni === PORTAL.metadata.ni) ?? (await stripe.billingPortal.configurations.create(PORTAL))).id
  return portalId
}

export async function POST(request: Request) {
  const who = await billingUser()
  if ('response' in who) return who.response
  try {
    const { data: subscription } = await who.supabase
      .from('subscriptions')
      .select('stripe_customer_id')
      .eq('user_id', who.user.id)
      .not('stripe_customer_id', 'is', null)
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle()
    if (!subscription?.stripe_customer_id) return notFound('There’s no card on file yet.')

    const stripe = getStripe()
    const session = await stripe.billingPortal.sessions.create({
      customer: subscription.stripe_customer_id,
      configuration: await portalConfiguration(stripe),
      return_url: `${safeCheckoutOrigin(request.headers.get('origin'))}/account/settings/billing`,
    })
    return NextResponse.json({ url: session.url })
  } catch (err) {
    return billingFailure(err, 'portal')
  }
}
