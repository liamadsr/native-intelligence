import { Link } from './link'

function SocialIconX(props: React.ComponentPropsWithoutRef<'svg'>) {
  return (
    <svg viewBox="0 0 16 16" fill="currentColor" {...props}>
      <path d="M12.6 0h2.454l-5.36 6.778L16 16h-4.937l-3.867-5.594L2.771 16H.316l5.733-7.25L0 0h5.063l3.495 5.114L12.6 0zm-.86 14.376h1.36L4.323 1.539H2.865l8.875 12.837z" />
    </svg>
  )
}

function SocialIconGitHub(props: React.ComponentPropsWithoutRef<'svg'>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  )
}

function SocialIconDiscord(props: React.ComponentPropsWithoutRef<'svg'>) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" {...props}>
      <path d="M20.317 4.3698a19.7913 19.7913 0 00-4.8851-1.5152.0741.0741 0 00-.0785.0371c-.211.3753-.4447.8648-.6083 1.2495-1.8447-.2762-3.68-.2762-5.4868 0-.1636-.3933-.4058-.8742-.6177-1.2495a.077.077 0 00-.0785-.037 19.7363 19.7363 0 00-4.8852 1.515.0699.0699 0 00-.0321.0277C.5334 9.0458-.319 13.5799.0992 18.0578a.0824.0824 0 00.0312.0561c2.0528 1.5076 4.0413 2.4228 5.9929 3.0294a.0777.0777 0 00.0842-.0276c.4616-.6304.8731-1.2952 1.226-1.9942a.076.076 0 00-.0416-.1057c-.6528-.2476-1.2743-.5495-1.8722-.8923a.077.077 0 01-.0076-.1277c.1258-.0943.2517-.1923.3718-.2914a.0743.0743 0 01.0776-.0105c3.9278 1.7933 8.18 1.7933 12.0614 0a.0739.0739 0 01.0785.0095c.1202.099.246.1981.3728.2924a.077.077 0 01-.0066.1276 12.2986 12.2986 0 01-1.873.8914.0766.0766 0 00-.0407.1067c.3604.698.7719 1.3628 1.225 1.9932a.076.076 0 00.0842.0286c1.961-.6067 3.9495-1.5219 6.0023-3.0294a.077.077 0 00.0313-.0552c.5004-5.177-.8382-9.6739-3.5485-13.6604a.061.061 0 00-.0312-.0286zM8.02 15.3312c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9555-2.4189 2.157-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.9555 2.4189-2.1569 2.4189zm7.9748 0c-1.1825 0-2.1569-1.0857-2.1569-2.419 0-1.3332.9554-2.4189 2.1569-2.4189 1.2108 0 2.1757 1.0952 2.1568 2.419 0 1.3332-.946 2.4189-2.1568 2.4189Z" />
    </svg>
  )
}

function SocialLinks({ brandName = 'Native Intelligence' }: { brandName?: string }) {
  return (
    <div className="flex items-center gap-4">
      <Link
        href="https://github.com/liamadsr/native-intelligence"
        target="_blank"
        aria-label="View the source on GitHub"
        className="text-foreground data-hover:text-muted-foreground"
      >
        <SocialIconGitHub className="size-5" />
      </Link>
      <Link
        href="https://discord.gg/sHtYGtkWga"
        target="_blank"
        aria-label={`Join ${brandName} Discord`}
        className="text-foreground data-hover:text-muted-foreground"
      >
        <SocialIconDiscord className="size-5" />
      </Link>
      <Link
        href="https://x.com/Dial8_ai"
        target="_blank"
        aria-label={`Follow ${brandName} on X`}
        className="text-foreground data-hover:text-muted-foreground"
      >
        <SocialIconX className="size-4" />
      </Link>
    </div>
  )
}

function Copyright() {
  return (
    <div className="flex items-center gap-4 text-sm/6 text-muted-foreground">
      <span>&copy; {new Date().getFullYear()} Bridgebound Studio.</span>
      <Link href="/roadmap" className="hover:text-foreground">
        Roadmap
      </Link>
      <Link href="/terms" className="hover:text-foreground">
        Terms
      </Link>
      <Link href="/privacy" className="hover:text-foreground">
        Privacy
      </Link>
    </div>
  )
}

/** `brandName`: the name to use in place of the app icon and in the link labels (only /sms passes it; see Logo). */
export function Footer({ brandName }: { brandName?: string } = {}) {
  return (
    <footer>
      <div className="relative">
        <div className="mx-auto max-w-4xl px-6 py-8">
          <div className="h-px bg-linear-to-r from-transparent via-border to-transparent" />
          <div className="pt-8 flex flex-wrap justify-between items-center gap-x-6 gap-y-4">
            <div className="flex items-center gap-4">
              {/* The app icon, the logo on dark, in light and dark alike. The .svg is its drawing for small sizes. */}
              {!brandName && (
                <img
                  src="/brand/ni-app-icon.svg"
                  alt="Native Intelligence"
                  className="h-9 w-9"
                />
              )}
              <Copyright />
            </div>
            <SocialLinks brandName={brandName} />
          </div>
        </div>
      </div>
    </footer>
  )
}
