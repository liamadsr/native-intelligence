'use client'

/**
 * Mail's name in its header while the left column has the folders (the wide
 * layout): the folder, and beside it which mailboxes are listed, a menu to
 * pick them or connect another. In the floating layout both are the Mail
 * panel's (mail-panel.tsx).
 */
import { useRouter } from 'next/navigation'
import { ChevronDown, Plus } from 'lucide-react'
import { useConnectedAccounts } from '@/components/account-filter-dropdown'
import { MAIL_FOLDER_ENTRIES } from '@/components/email/mail-folders'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { useOptionalSettingsOverlay } from '../settings-overlay'

const ALL = 'all'

export function MailTitle({ folder, name, accounts: picked, onAccounts, onFolder }: {
  folder: string
  /** A tag's, in place of the folder's. */
  name?: string | null
  accounts: string[] | null
  onAccounts: (ids: string[] | null) => void
  /** Where nothing else on screen has the folders (a phone): they lead this menu. */
  onFolder?: (id: string) => void
}) {
  const accounts = useConnectedAccounts('email')
  const settings = useOptionalSettingsOverlay()
  const router = useRouter()
  const connect = () => {
    if (settings) settings.openSettings('connectors')
    else router.push('/account/settings/connectors')
  }
  const one = picked?.length === 1 ? accounts.find((a) => a.id === picked[0]) : accounts.length === 1 ? accounts[0] : undefined
  const label = accounts.length === 0 ? 'Connect an account' : one ? one.account_email : picked ? `${picked.length} accounts` : 'All accounts'
  return (
    <span className="flex min-w-0 items-center gap-1">
      <span className="shrink-0">{name ?? MAIL_FOLDER_ENTRIES.find((f) => f.id === folder)?.label ?? 'Mail'}</span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            data-mail-accounts-menu=""
            aria-label={`Accounts: ${label}`}
            className="inline-flex h-7 min-w-0 items-center gap-1 rounded-lg px-2 text-[13px] font-normal text-muted-foreground transition-colors hover:bg-foreground/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring data-[state=open]:bg-foreground/[0.05] motion-reduce:transition-none"
          >
            <span className="min-w-0 truncate">{label}</span>
            <ChevronDown aria-hidden className="size-3.5 shrink-0" strokeWidth={1.75} />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="ph-no-capture w-64">
          {onFolder && (
            <>
              <DropdownMenuRadioGroup value={folder} onValueChange={onFolder}>
                {MAIL_FOLDER_ENTRIES.map((f) => (
                  <DropdownMenuRadioItem key={f.id} value={f.id}>{f.label}</DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          {accounts.length > 0 && (
            <>
              <DropdownMenuRadioGroup value={one?.id ?? (picked ? '' : ALL)} onValueChange={(id) => onAccounts(id === ALL || accounts.length === 1 ? null : [id])}>
                {accounts.length > 1 && <DropdownMenuRadioItem value={ALL}>All accounts</DropdownMenuRadioItem>}
                {accounts.map((a) => (
                  <DropdownMenuRadioItem key={a.id} value={a.id} data-mail-account={a.id}>
                    <span className="min-w-0 truncate">{a.account_email}</span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
            </>
          )}
          <DropdownMenuItem onSelect={connect}>
            <Plus aria-hidden className="size-4" strokeWidth={1.75} />
            {accounts.length > 0 ? 'Connect another account' : 'Connect an account'}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </span>
  )
}
