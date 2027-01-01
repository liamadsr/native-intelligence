import { twilioPhoneNumber } from '@/lib/twilio/config'
import { LINK_DONE_COPY } from '../done-copy'
import { LinkCard } from '../link-card'

export const metadata = {
  title: { absolute: 'Native Intelligence' },
  robots: { index: false, follow: false },
}

const MAIL: Record<string, string> = { google: 'Gmail is connected', microsoft: 'Outlook is connected' }

/**
 * Where a single-use link's flow ends in the phone's browser
 * (src/lib/links/oauth-link.ts TEXT_CONNECT_DONE_PATH, src/app/api/links/[token]).
 * The agent says what happened in the text thread, so this only points back there.
 */
export default async function LinkDonePage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const { status, mail } = await searchParams
  const known = typeof status === 'string' && Object.hasOwn(LINK_DONE_COPY, status) ? status : 'invalid'
  const copy = LINK_DONE_COPY[known]
  const title = known === 'connected' && typeof mail === 'string' && Object.hasOwn(MAIL, mail) ? MAIL[mail] : copy.title
  return <LinkCard orb={copy.orb} title={title} description={copy.description} messages={twilioPhoneNumber()} />
}
