import { notFound } from 'next/navigation'
import IncomingMailPreview from './incoming-mail-preview'

/**
 * Important mail in Incoming, drawn standalone — DEV ONLY: the real list and
 * the real open email (inbox-view.tsx) on made-up mail, every request
 * answered in the browser, "Why it's here" and its Undo included. For a
 * screenshot without signing in.
 *
 * `?theme=dark` draws it dark. Outside /account, as /dev/mail-thread.
 * `notFound()` keeps it out of production.
 */
export const metadata = {
  robots: { index: false },
}

export default function IncomingMailPreviewPage() {
  if (process.env.NODE_ENV === 'production') notFound()
  return <IncomingMailPreview />
}
