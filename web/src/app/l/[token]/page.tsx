import { getServiceClient } from '@/lib/supabase/service'
import { peekOneTimeLink } from '@/lib/links/one-time'
import { LINK_PURPOSES } from '@/lib/links/purposes'
import { linkedPhoneForUser } from '@/lib/sms/store'
import { mayRenew } from '@/lib/links/renew'
import { LinkCard, LinkConfirm, LinkExpired } from '../link-card'

export const dynamic = 'force-dynamic'

export const metadata = {
  title: { absolute: 'Native Intelligence' },
  // One person's single-use link: out of the search index, and its URL never sent to another site
  // as a referrer ('same-origin' still lets the button's POST carry a real Origin).
  robots: { index: false, follow: false },
  referrer: 'same-origin' as const,
}

/** Why a customer list wasn't taken (/api/links/<token> sends the page back with one of these). */
const FILE_PROBLEMS: Record<string, string> = {
  unread: 'We couldn’t read that file. Try a CSV, an Excel file (.xlsx) or a contacts file.',
  empty: 'There’s nobody on that list. Check the file and try again.',
  large: 'That file is too big. Try one under 5 MB.',
  failed: 'That didn’t work. Try again in a moment.',
}

/**
 * A single-use link Native Intelligence texted (src/lib/links/one-time.ts). Looking only
 * peeks, so a link preview can't use it up. The page says what the link does
 * and which (masked) number it was sent to, and its button POSTs to
 * /api/links/<token>, which uses it. A link whose account has no verified
 * number (links only ever go to one) works no more. A link that's used,
 * expired or unknown says so, without saying which.
 */
export default async function OneTimeLinkPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ file?: string }> }) {
  const [{ token }, { file }] = await Promise.all([params, searchParams])
  const supabase = getServiceClient()
  const peeked = await peekOneTimeLink(supabase, token)
  if (!peeked.ok) {
    return peeked.reason === 'lookup_failed' ? (
      <LinkCard orb="failed" title="That didn’t open" description="Try the link again in a moment." />
    ) : (
      <LinkExpired action={(await mayRenew(supabase, token)) ? `/api/links/${encodeURIComponent(token)}` : null} />
    )
  }
  const view = LINK_PURPOSES[peeked.link.purpose].view(peeked.link)
  if (!view) return <LinkExpired action={null} />
  const action = `/api/links/${encodeURIComponent(token)}`
  // Emailed, not texted: it names no number.
  if (peeked.link.purpose === 'sign_in') return <LinkConfirm view={view} lastFour={null} action={action} />
  let phone: Awaited<ReturnType<typeof linkedPhoneForUser>>
  try {
    phone = await linkedPhoneForUser(supabase, peeked.link.userId)
  } catch {
    return <LinkCard orb="failed" title="That didn’t open" description="Try the link again in a moment." />
  }
  if (!phone) return <LinkExpired action={null} />
  const list = peeked.link.purpose === 'customer_list'
  return <LinkConfirm view={view} lastFour={phone.phone.slice(-4)} action={action} file={list} problem={list && typeof file === 'string' ? (FILE_PROBLEMS[file] ?? FILE_PROBLEMS.unread) : null} />
}
