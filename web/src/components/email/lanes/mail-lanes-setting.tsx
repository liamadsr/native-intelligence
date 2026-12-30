'use client'

/** Last in Mail's View settings: the way to the lanes themselves (Settings › Mail). */
import { useRouter } from 'next/navigation'
import { useOptionalSettingsOverlay } from '@/app/account/(dashboard)/settings-overlay'

export function MailLanesSetting() {
  const settings = useOptionalSettingsOverlay()
  const router = useRouter()
  return (
    <div className="flex items-center justify-between text-[13px]">
      <span>Lanes</span>
      <button
        type="button"
        className="rounded-md px-1.5 py-1 text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none"
        onClick={() => (settings ? settings.openSettings('email-crm') : router.push('/account/settings/email-crm'))}
      >
        Change lanes
      </button>
    </div>
  )
}
