import '@/styles/tailwind.css'
import type { Metadata } from 'next'
import { PostHogProvider } from './providers'
import { DeepLinkHandler } from '@/components/desktop/deep-link-handler'
import { CloseStaleBotsOverlay } from '@/components/desktop/close-stale-bots-overlay'
import { DesktopNativeFeel } from '@/components/desktop/desktop-native-feel'
import { StorageRenameScript } from '@/components/storage-rename-script'
import { ThemeScript } from '@/components/theme-script'
import { SystemThemeListener } from '@/components/system-theme-listener'
import { StraightToSignInScript } from '@/components/desktop/straight-to-sign-in-script'
import { CacheBusterScript } from '@/components/desktop/cache-buster-script'
import { BootWatchdogScript } from '@/components/boot-watchdog-script'
import { BootMark } from '@/components/boot-mark'
import { Inter, Noto_Serif } from 'next/font/google'
import { appUrl } from '@/lib/app-url'
import { HOME_DESCRIPTION, HOME_TITLE } from './home-meta'

const inter = Inter({ subsets: ['latin'], variable: '--font-inter' })
const notoSerif = Noto_Serif({ subsets: ['latin'], variable: '--font-heading' })

// Site-wide defaults: what every page WITHOUT its own title falls back to,
// plus the og:/twitter: cards for those pages. The homepage says the same
// (./home-meta.ts).
const SITE_TITLE = HOME_TITLE
const SITE_DESCRIPTION = HOME_DESCRIPTION

export const metadata: Metadata = {
  metadataBase: new URL(appUrl()),
  title: {
    template: '%s - Native Intelligence',
    default: SITE_TITLE,
  },
  description: SITE_DESCRIPTION,
  applicationName: 'Native Intelligence',
  authors: [{ name: 'Native Intelligence' }],
  creator: 'Native Intelligence',
  publisher: 'Native Intelligence',
  alternates: {
    canonical: '/',
  },
  icons: {
    icon: [{ url: '/icon.png', type: 'image/png' }],
    apple: '/icon.png',
  },
  // OpenGraph/Twitter social-card images are provided by the
  // opengraph-image.tsx / twitter-image.tsx file conventions in this dir.
  openGraph: {
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
    type: 'website',
    siteName: 'Native Intelligence',
    url: appUrl(),
  },
  twitter: {
    card: 'summary_large_image',
    site: '@Dial8_ai',
    creator: '@Dial8_ai',
    title: SITE_TITLE,
    description: SITE_DESCRIPTION,
  },
}

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode
}>) {
  return (
    <html lang="en" className={`h-full ${inter.variable} ${notoSerif.variable}`} suppressHydrationWarning>
      <head>
        <link
          rel="alternate"
          type="application/rss+xml"
          title="Native Intelligence Blog"
          href="/blog/feed.xml"
        />
        {/* First: the theme script below already reads storage. */}
        <StorageRenameScript />
        <ThemeScript />
        <StraightToSignInScript />
        <CacheBusterScript />
        {/* A page whose scripts never ran is reloaded instead of left blank. */}
        <BootWatchdogScript />
      </head>
      <body className="flex min-h-screen flex-col bg-background text-foreground antialiased" suppressHydrationWarning>
        {/* PostHogProvider must stay <body>'s ONLY child: a client component
            beside siblings in a server layout is a forked child to React's
            useId, and if its chunk lands a moment after hydration reaches it,
            React's replay drops that fork from every useId in the app (see
            account/(dashboard)/layout.tsx). The listeners — all render null —
            ride inside it instead. */}
        <PostHogProvider>
          <BootMark />
          <SystemThemeListener />
          <DesktopNativeFeel />
          <DeepLinkHandler />
          <CloseStaleBotsOverlay />
          {children}
        </PostHogProvider>
      </body>
    </html>
  )
}
