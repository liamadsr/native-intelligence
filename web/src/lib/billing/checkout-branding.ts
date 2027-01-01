import type Stripe from 'stripe'
import { DEFAULT_APP_URL } from '@/lib/app-url'

/**
 * The name, picture and colors at the top of Stripe's payment page. The Stripe
 * account is shared with another business, whose name and branding would show
 * there otherwise; the account's own settings are that business's too, so ours
 * are sent with each Checkout session.
 *
 * No `logo`: Stripe then shows the logo in place of the name. The icon's address
 * is the public one even in development: Stripe fetches the picture itself and
 * can't reach localhost. One it can't load is left out, and the page still opens.
 *
 * Stripe still writes the account's own name in the tab's title, the small print
 * under the card fields, the receipt, the invoice and the billing portal.
 */
export function checkoutBranding(): Stripe.Checkout.SessionCreateParams.BrandingSettings {
  return {
    display_name: 'Native Intelligence',
    icon: { type: 'url', url: `${DEFAULT_APP_URL}/brand/ni-app-icon.png` },
    background_color: '#ffffff',
    // --primary in styles/tailwind.css, the app's button.
    button_color: '#171717',
  }
}
