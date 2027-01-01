'use client'

/**
 * Settings → Environments (docs/plans/environments.md §6): every place your
 * agents' work can run, in one list. Your Macs first (shown only when you
 * have one), then the workspace's cloud environments you can see, with New,
 * Edit (Edit environment, components/environments/edit-environment-dialog.tsx)
 * and Archive. A cloud environment you can't change opens read-only, its env
 * vars and setup script masked.
 *
 * The data is the shared environments store (src/lib/local-agent/
 * environment-client.ts), read when the page opens and after an edit.
 */
import { useState } from 'react'
import { toast } from '@/lib/toast'
import { Plus, Settings2, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { ConfirmDialog } from '@/components/ui/confirm-dialog'
import { EditEnvironmentDialog } from '@/components/environments/edit-environment-dialog'
import { EnvironmentKindIcon, NETWORK_OPTIONS, OnlineDot } from '@/components/environments/environment-meta'
import { archiveEnvironment } from '@/components/environments/api'
import {
  forgetEnvironment,
  useEnvironments,
  useThisMac,
  type EnvironmentItem,
  type MacEnvironmentItem,
} from '@/lib/local-agent/environment-client'
import type { CloudEnvironment } from '@/lib/environments/types'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

/** The dialog: an environment to edit, or a new cloud one. */
type Editing = { environment: EnvironmentItem | null } | null

export function EnvironmentsView() {
  const { loaded, environments } = useEnvironments()
  const macs = environments.filter((e): e is MacEnvironmentItem => e.kind === 'mac')
  const thisMac = useThisMac()
  const clouds = environments.filter((e): e is CloudEnvironment => e.kind === 'cloud')
  const [editing, setEditing] = useState<Editing>(null)
  const [archiving, setArchiving] = useState<CloudEnvironment | null>(null)
  const [isArchiving, setIsArchiving] = useState(false)

  async function confirmArchive() {
    if (!archiving) return
    setIsArchiving(true)
    try {
      const res = await archiveEnvironment(archiving.id)
      // In use by a project or as the workspace default, or not yours: the server says which.
      if (res.ok) forgetEnvironment(archiving.id)
      else toast.error('Couldn’t archive the environment', { description: res.error })
      setArchiving(null)
    } finally {
      setIsArchiving(false)
    }
  }

  return (
    <SettingsPage
      title="Environments"
      line="Where your agents’ work runs. Each chat picks one under its message box."
      action={
        <Button data-environments-new="" onClick={() => setEditing({ environment: null })}>
          <Plus aria-hidden /> New
        </Button>
      }
    >
      {!loaded ? (
        <p className="st-foot">Loading…</p>
      ) : (
        <>
          {macs.length > 0 && (
            <div data-environments-section="macs" className="mb-10 [&>.st-sec]:!mt-0">
              <SettingsGroup title="Your Macs" line="Only you see these. Their folders are shared from the Mac app.">
                {macs.map((mac) => (
                  <MacRow key={mac.id} mac={mac} off={thisMac.off && thisMac.deviceId === mac.deviceId} onEdit={() => setEditing({ environment: mac })} />
                ))}
              </SettingsGroup>
            </div>
          )}

          <div data-environments-section="cloud" className="[&>.st-sec]:!mt-0">
            <SettingsGroup title="In the cloud">
              {clouds.length === 0 ? (
                <SettingsRow
                  label="No cloud environments yet"
                  hint="Make one to give cloud runs a network level, environment variables and a setup script."
                >
                  <Button size="sm" variant="secondary" onClick={() => setEditing({ environment: null })}>
                    New cloud environment
                  </Button>
                </SettingsRow>
              ) : (
                clouds.map((env) => (
                  <CloudRow key={env.id} env={env} onEdit={() => setEditing({ environment: env })} onArchive={() => setArchiving(env)} />
                ))
              )}
            </SettingsGroup>
          </div>
        </>
      )}

      {editing && (
        <EditEnvironmentDialog
          open
          onOpenChange={(open) => {
            if (!open) setEditing(null)
          }}
          environment={editing.environment}
        />
      )}

      <ConfirmDialog
        open={!!archiving}
        onOpenChange={(o) => !o && setArchiving(null)}
        title="Archive environment?"
        description={archiving ? archiveDescription(archiving) : ''}
        confirmLabel="Archive"
        busy={isArchiving}
        onConfirm={() => void confirmArchive()}
      />
    </SettingsPage>
  )
}

/** What archiving does, and what stops it (the server refuses an environment a project or the workspace default uses). */
export function archiveDescription(env: Pick<CloudEnvironment, 'name' | 'projectCount' | 'isWorkspaceDefault'>): string {
  const uses = [
    env.projectCount > 0 ? `${env.projectCount} ${env.projectCount === 1 ? 'project uses' : 'projects use'} it` : null,
    env.isWorkspaceDefault ? 'it is the workspace’s default' : null,
  ].filter(Boolean)
  return uses.length > 0
    ? `“${env.name}” can’t be archived while ${uses.join(' and ')}. Pick another environment for ${env.projectCount > 0 && env.isWorkspaceDefault ? 'them' : 'it'} first.`
    : `“${env.name}” leaves every list. Chats that used it move to the next default.`
}

const ICON_BUTTON =
  'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'

/** `off`: this page is in the app on that Mac, and agents are turned off there. Elsewhere it is only offline. */
function MacRow({ mac, off, onEdit }: { mac: MacEnvironmentItem; off: boolean; onEdit: () => void }) {
  const n = mac.folders.length
  return (
    <div className="st-row" data-environments-row={mac.id}>
      <button type="button" onClick={onEdit} className="flex min-w-0 flex-1 items-center gap-4 text-left">
        <EnvironmentKindIcon kind="mac" className="h-[22px] w-[22px] shrink-0 text-muted-foreground" />
        <span className="st-t">
          <span className="st-l truncate">{mac.name}</span>
          {off && (
            <span data-environments-off="" className="mt-0.5 block text-[14px] leading-5">
              Agents are turned off on this Mac. Turn them on from the Native Intelligence icon in the menu bar.
            </span>
          )}
          <span className="st-hint block truncate">
            {n === 0 ? 'No folders shared yet' : `${n} ${n === 1 ? 'folder' : 'folders'}: ${mac.folders.map((f) => f.label).join(', ')}`}
          </span>
        </span>
        <span className="st-hint !mt-0 inline-flex shrink-0 items-center gap-1.5">
          <OnlineDot online={mac.online && !off} />
          {off ? 'Off' : mac.online ? 'Online' : 'Offline'}
        </span>
      </button>
      <EditButton label={`Edit ${mac.name}`} onClick={onEdit} />
    </div>
  )
}

function CloudRow({ env, onEdit, onArchive }: { env: CloudEnvironment; onEdit: () => void; onArchive: () => void }) {
  const net = NETWORK_OPTIONS[env.networkAccess]
  const NetIcon = net.icon
  const used = env.projectCount > 0 ? `Used by ${env.projectCount} ${env.projectCount === 1 ? 'project' : 'projects'}` : 'Not linked to any project'
  return (
    <div className="st-row" data-environments-row={env.id}>
      <button
        type="button"
        onClick={onEdit}
        title={env.canEdit ? undefined : 'Only the person who made it or a workspace admin can change it'}
        className="flex min-w-0 flex-1 items-center gap-4 text-left"
      >
        <EnvironmentKindIcon kind="cloud" className="h-[22px] w-[22px] shrink-0 text-muted-foreground" />
        <span className="st-t">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="st-l truncate">{env.name}</span>
            <Badge variant="outline" className={`h-5 shrink-0 gap-1 text-[11px] ${net.badgeClass}`}>
              <NetIcon className="h-2.5 w-2.5" />
              {net.label}
            </Badge>
            {env.isWorkspaceDefault && (
              <Badge variant="outline" data-environments-default="" className="h-5 shrink-0 text-[11px] text-muted-foreground">
                Workspace default
              </Badge>
            )}
            {!env.shared && (
              <Badge variant="outline" data-environments-only-me="" className="h-5 shrink-0 text-[11px] text-muted-foreground">
                Only me
              </Badge>
            )}
          </span>
          <span className="st-hint block">{used}</span>
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-1">
        {env.canEdit && (
          <button
            type="button"
            onClick={onArchive}
            data-environments-archive={env.id}
            className={`${ICON_BUTTON} hover:!text-destructive`}
            title="Archive environment"
            aria-label={`Archive ${env.name}`}
          >
            <X className="h-4 w-4" />
          </button>
        )}
        <EditButton label={env.canEdit ? `Edit ${env.name}` : `View ${env.name}`} onClick={onEdit} />
      </div>
    </div>
  )
}

function EditButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button type="button" onClick={onClick} aria-label={label} title={label} className={ICON_BUTTON}>
      <Settings2 className="h-4 w-4" />
    </button>
  )
}
