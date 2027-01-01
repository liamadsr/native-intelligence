/**
 * What each single-use link purpose (./one-time.ts) shows and does:
 *
 *   view   the page's copy for an unused link (src/app/l/[token]/page.tsx),
 *          read with a peek, so nothing is used by looking.
 *   start  what the button does once the POST consumed the link
 *          (src/app/api/links/[token]/route.ts): a redirect, and the
 *          oauth_nonce binding cookie when the redirect starts an OAuth flow.
 *
 * A new purpose (Stripe Connect, track C) adds an entry here and to
 * the purpose check (migrations 457 and 764).
 */
import { GOOGLE_PRODUCT_LABEL, importsOnConnect, parseOAuthConnectPayload, providerLabel, startConnectFromLink } from './oauth-link'
import { accountRedirectTarget } from '@/lib/auth/login-redirect'
import { DEFAULT_ASSISTANT_NAME } from '@/lib/voice/assistant-name'
import type { OneTimeLink, OneTimeLinkPurpose } from './one-time'

export interface LinkPurposeView {
  title: string
  body: string
  button: string
  /** More facts, one a line, under the body. */
  facts?: string[]
  /** A Google sign-in: its mark goes on the button. */
  google?: boolean
}

export type LinkStart = { ok: true; redirect: string; oauthNonce: string | null } | { ok: false; error: string }

export interface LinkPurpose {
  view(link: OneTimeLink): LinkPurposeView | null
  start(link: OneTimeLink): LinkStart
}

const CAPABILITY_WORDS: Record<string, string> = { email: 'email', calendar: 'calendar', github: 'repositories', crm: 'contacts and companies', contacts: 'contacts', search_console: 'Search Console data (read only)', analytics: 'Google Analytics data (read only)' }

export const LINK_PURPOSES: Record<OneTimeLinkPurpose, LinkPurpose> = {
  oauth_connect: {
    view(link) {
      const payload = parseOAuthConnectPayload(link.payload)
      if (!payload) return null
      const name = providerLabel(payload.provider)
      // Mail: what it is for first, and that nothing is sent.
      if (payload.capabilities.includes('email')) {
        return {
          title: `Let ${DEFAULT_ASSISTANT_NAME} read your ${payload.provider === 'google' ? 'Gmail' : 'Outlook'}${payload.capabilities.includes('calendar') ? ' and calendar' : ''}`,
          body: 'Finds who’s waiting on you and writes a reply.',
          facts: ['Sends nothing until you say so.', 'You can disconnect it in Settings whenever you like.'],
          button: `Continue with ${name}`,
          google: payload.provider === 'google',
        }
      }
      const what = payload.capabilities.map((c) => CAPABILITY_WORDS[c] ?? c).join(' and ')
      return {
        // Google's contacts leg asked for on its own reads as its own product.
        title:
          payload.provider === 'google' && payload.capabilities.length === 1 && GOOGLE_PRODUCT_LABEL[payload.capabilities[0]]
            ? `Connect ${GOOGLE_PRODUCT_LABEL[payload.capabilities[0]]}`
            : `Connect ${name}`,
        body: payload.capabilities.every((c) => importsOnConnect(payload.provider, c))
          ? `Your Native Intelligence agent will read your ${what} to bring them into Native Intelligence. It only reads: nothing is sent or changed in ${name}. You sign in on ${name}'s own page: Native Intelligence never sees your password.`
          : payload.provider === 'github'
            ? // A business's website (roadmap track E): it reads the repo and proposes changes as pull requests, merged only on their yes.
              `Your Native Intelligence agent will be able to read your repositories and suggest changes to your website as pull requests. Nothing goes live until you say yes by text. You sign in on GitHub's own page: Native Intelligence never sees your password.`
            : `Your Native Intelligence agent will be able to read your ${what}. You sign in on ${name}'s own page: Native Intelligence never sees your password.`,
        button: `Continue to ${name}`,
      }
    },
    start(link) {
      const started = startConnectFromLink(link)
      if (!started.ok) return started
      return { ok: true, redirect: started.start.authUrl, oauthNonce: started.start.nonce }
    },
  },
  // Its page takes a file, and the link is used once the file is read (src/app/api/links/[token]/route.ts).
  customer_list: {
    view: () => ({ title: 'Add your customer list', body: 'A spreadsheet or a contacts file. Nobody on it is written to.', button: 'Add this list' }),
    start: () => ({ ok: false, error: 'no file' }),
  },
  // Used by its own route, which makes the session (src/lib/auth/sign-in-link.ts).
  sign_in: {
    view: (link) => (signInPayload(link) ? { title: 'Sign in to Native Intelligence', body: 'You asked for this link on our sign-in page.', button: 'Sign in' } : null),
    start: () => ({ ok: false, error: 'not started here' }),
  },
}

export interface SignInPayload {
  email: string
  next: string
}

/** A sign-in link's payload, checked: where it was sent, and the page it ends on (our own, by a short list). */
export function signInPayload(link: Pick<OneTimeLink, 'payload'>): SignInPayload | null {
  const { email, next } = link.payload
  if (typeof email !== 'string' || !email.includes('@')) return null
  return { email, next: next === '/new-number' ? '/new-number' : (accountRedirectTarget(typeof next === 'string' ? next : '') ?? '/account') }
}
