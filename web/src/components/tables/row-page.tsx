'use client'

/**
 * A deal (or any table's row) open as a page, over the view it was opened
 * from, laid out as an action's page is:
 *
 *   Header    "Deals › Sales › Three new stores": the page, the pipeline (back
 *             to the same view, where it was), the row; Previous and Next in
 *             the view's order, a new task about it, and its menu.
 *   Details   its name, every field (the grid's own cells and editors), Add a
 *             field, what references it, its comments, and its Activity with
 *             Undo on each change.
 *   Actions   the tasks about it, the app's own action views.
 *   Files     its files, a form's uploads among them.
 *   Agents    what agents did with it.
 *
 * On a phone the sections follow one another, without tabs. Someone who can't
 * change the table reads it all, and nothing here offers a change.
 */
import { useEffect, useState, type ReactNode } from 'react'
import dynamic from 'next/dynamic'
import { Archive, ArchiveRestore, Calendar, Link2, MoreHorizontal, PenLine, Plus, Undo2, type LucideIcon } from 'lucide-react'
import { toast } from '@/lib/toast'
import { cn } from '@/lib/utils'
import { copyTextToClipboard } from '@/lib/clipboard'
import { Button } from '@/components/ui/button'
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu'
import { ScrollArea } from '@/components/ui/scroll-area'
import { useIsMobile } from '@/hooks/use-mobile'
import { useCurrentMemberId } from '@/app/account/workspace-switcher'
import { DetailBreadcrumbHeader } from '@/app/account/(dashboard)/views/detail-breadcrumb-header'
import { CARD_HEADER_ICON_BUTTON } from '@/components/chat-cards/card-header-button'
import { CreateHereButton } from '@/components/create/create-here-button'
import { EntityIcon } from '@/components/entities/entity-icon'
import { ReferencedIn } from '@/components/entity-links/referenced-in'
import { RecordFilesList } from '@/components/files/record-files-list'
import { EntityTitleInput } from '@/components/views/entity-title-input'
import { DETAIL_TAB_ROW, DetailTabs } from '@/components/views/page-tabs'
import { RecordActivity, RecordActivityEntry, RecordComments } from '@/components/views/record-sections'
import { UnifiedViewLayout } from '@/components/views/unified-view-layout'
import { EntityRow } from '@/components/views/list/entity-row'
import { useAssistantName } from '@/lib/voice/assistant-name-store'
import { entityLink } from '@/lib/entities/entity-actions-registry'
import { openTarget } from '@/lib/chat-cards/open-card'
import { entityOpenTarget } from '@/lib/entity-links/open-entity'
import { relativeTime } from '@/lib/work/presentation'
import { canOfferUndo, describeRowChange, type RowActivityKind } from '@/lib/tables/describe'
import { touchedBy } from '@/lib/tables/ops'
import { isComputedType, type DataChange, type DataColumn, type DataRow } from '@/lib/tables/types'
import { CellDisplay, CellEditor, ColumnLabel } from './cells'
import { ComputedCell, readColumn } from './computed-cells'
import { AddField } from './fields-section'
import { rowIconKind, rowNoun } from './row-words'
import { aboutRowFilter, useRowActions, useRowChanges } from './use-row-page'
import type { TableData } from './use-table-data'

const EntityActivitySection = dynamic(() => import('@/components/work/entity-activity-tab').then((m) => m.EntityActivitySection), { ssr: false })

type RowTab = 'details' | 'actions' | 'files' | 'agents'

const ACTIVITY_ICONS: Record<Exclude<RowActivityKind, 'moved'>, { Icon: LucideIcon; color: string }> = {
  added: { Icon: Plus, color: 'text-green-500' },
  date: { Icon: Calendar, color: 'text-orange-500' },
  edited: { Icon: PenLine, color: 'text-muted-foreground' },
  archived: { Icon: Archive, color: 'text-muted-foreground' },
  restored: { Icon: ArchiveRestore, color: 'text-muted-foreground' },
  undone: { Icon: Undo2, color: 'text-muted-foreground' },
}

/** Who made a change that no person did: an import is its importer's. */
const SOURCE_NAMES: Partial<Record<DataChange['source'], string>> = { form: 'A form', email: 'An email', capture: 'A meeting', sms: 'A text' }

const tableDot = <span className="h-2.5 w-2.5 rounded-full bg-violet-500" aria-hidden />

export function RowPage({
  row,
  data,
  /** The list of tables or pipelines this table is in ("Deals"). */
  pageName,
  onBackToPage,
  onClose,
  onPrev,
  onNext,
  onArchive,
  onOpenRecord,
}: {
  row: DataRow
  data: TableData
  pageName: string
  onBackToPage: () => void
  onClose: () => void
  onPrev?: () => void
  onNext?: () => void
  onArchive: () => void
  /** Opens a task over the page (in its card); without it, as a card of its own. */
  onOpenRecord?: (type: string, id: string, title: string) => void
}) {
  const { table, canEdit } = data
  const [tab, setTab] = useState<RowTab>('details')
  const [files, setFiles] = useState<number | null>(null)
  const phone = useIsMobile()
  const actions = useRowActions(row.id)
  const noun = rowNoun(table)
  const name = row.title || 'Untitled'

  // How many files, before their tab is opened (a phone's section counts its own).
  useEffect(() => {
    let live = true
    void fetch(`/api/account/attachments?data_row_id=${encodeURIComponent(row.id)}`)
      .then((r) => (r.ok ? (r.json() as Promise<{ attachments?: unknown[] }>) : null))
      .then((j) => live && j && setFiles(j.attachments?.length ?? 0))
      .catch(() => {})
    return () => {
      live = false
    }
  }, [row.id])

  const openAction = (id: string, title: string) => {
    if (onOpenRecord) return onOpenRecord('action', id, title)
    const target = entityOpenTarget('action', id, title)
    if (target) openTarget(target, { from: 'row-page' })
  }

  const copyLink = () => {
    const link = entityLink('data_row', row.id, window.location.origin)
    if (!link) return
    void copyTextToClipboard(link)
    toast(`Copied the link to this ${noun}`)
  }

  const menu = (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button type="button" aria-label="More" title="More" data-row-menu="" className={cn('grid size-6 shrink-0 place-items-center', CARD_HEADER_ICON_BUTTON)}>
          <MoreHorizontal className="size-3.5" strokeWidth={1.75} aria-hidden />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        <DropdownMenuItem onSelect={copyLink} className="gap-2">
          <Link2 className="size-3.5" aria-hidden />
          Copy link
        </DropdownMenuItem>
        {canEdit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={onArchive} className="gap-2" data-row-archive="">
              <Archive className="size-3.5" aria-hidden />
              Archive {noun}
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  )

  const details = <RowDetails key={row.id} row={row} data={data} phone={phone} />
  const talk = <RowTalk key={`talk-${row.id}`} row={row} data={data} />
  const agents = <EntityActivitySection entityType="data_row" entityId={row.id} />

  return (
    <div className="flex h-full min-h-0 flex-col" data-row-page={row.id}>
      <DetailBreadcrumbHeader
        // A phone's header has room for one way back: to the view.
        viewTitle={phone ? (table?.name ?? pageName) : pageName}
        onBack={phone ? onClose : onBackToPage}
        middle={phone ? undefined : { label: table?.name ?? 'Table', onBack: onClose }}
        detailTitle={name}
        detailIcon={<EntityIcon kind={rowIconKind(table)} size="sm" />}
        // The view is one step back there, and the header has no room for more.
        onPrev={phone ? undefined : onPrev}
        onNext={phone ? undefined : onNext}
        showNav={!phone}
        actions={
          <>
            <CreateHereButton container={{ kind: table?.kind === 'pipeline' && !table.record_kind ? 'deal' : 'row', id: row.id, name: row.title || `this ${noun}` }} types={['action']} />
            {menu}
          </>
        }
      />
      {phone ? (
        <ScrollArea className="min-h-0 flex-1" scrollbar={false}>
          <div className="space-y-8 px-4 pb-28" data-row-sections="">
            {details}
            <PhoneSection title="Actions" count={actions.total}>
              {actions.items.length ? (
                <div className="-mx-4">
                  {actions.items.map((a) => (
                    <EntityRow
                      key={String(a.id)}
                      entityType="action"
                      item={a}
                      displayProperties={['status', 'assignee']}
                      isSelected={false}
                      onItemSelect={(id, title) => openAction(id, title)}
                    />
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">No actions yet</p>
              )}
            </PhoneSection>
            <PhoneSection title="Files" count={files}>
              <RecordFilesList key={row.id} parent={{ rowId: row.id }} noun={noun} readOnly={!canEdit} stacked onCount={setFiles} />
            </PhoneSection>
            <PhoneSection title="Agents">{agents}</PhoneSection>
            {talk}
          </div>
        </ScrollArea>
      ) : (
        <>
          <div className={DETAIL_TAB_ROW}>
            <DetailTabs<RowTab>
              label={noun.charAt(0).toUpperCase() + noun.slice(1)}
              value={tab}
              onChange={setTab}
              tabs={[
                { id: 'details', label: 'Details' },
                { id: 'actions', label: 'Actions', count: actions.total },
                { id: 'files', label: 'Files', count: files },
                { id: 'agents', label: 'Agents' },
              ]}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col">
            {tab === 'details' && (
              <ScrollArea className="min-h-0 flex-1" scrollbar={false}>
                <div className="mx-auto w-full min-w-0 max-w-[736px] space-y-8 px-8 pb-28">
                  {details}
                  {talk}
                </div>
              </ScrollArea>
            )}
            {tab === 'actions' && (
              <UnifiedViewLayout
                key={`row-actions-${row.id}`}
                entityType="action"
                onItemSelect={(id, title) => openAction(id, title)}
                scopeFilters={aboutRowFilter(row.id)}
                viewScope={{ type: 'data_row', id: row.id }}
              />
            )}
            {tab === 'files' && <RecordFilesList key={row.id} parent={{ rowId: row.id }} noun={noun} readOnly={!canEdit} onCount={setFiles} />}
            {tab === 'agents' && <div className="min-h-0 flex-1 overflow-y-auto pl-10 pr-3.5">{agents}</div>}
          </div>
        </>
      )}
    </div>
  )
}

function PhoneSection({ title, count, children }: { title: string; count?: number | null; children: ReactNode }) {
  return (
    <section className="space-y-3" data-row-section={title.toLowerCase()}>
      <h2 className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
        {title}
        {count ? ` (${count})` : ''}
      </h2>
      {children}
    </section>
  )
}

function RowDetails({ row, data, phone }: { row: DataRow; data: TableData; phone: boolean }) {
  const { table, columns, canEdit, cellErrors } = data
  const [title, setTitle] = useState(row.title ?? '')
  useEffect(() => setTitle(row.title ?? ''), [row.title])
  const edit = (key: string, value: unknown, names?: Record<string, string>) => {
    const errors = data.edit([{ rowId: row.id, key, value }], [], names)
    // The refusal stands under its field too; one that names another field is said here.
    const other = errors.find((e) => e.key !== key)
    if (other) toast.error(other.error)
  }
  const titleError = cellErrors.get(`${row.id}:title`)
  return (
    <div className="space-y-8">
      <div className="pb-2 pt-6">
        {canEdit ? (
          <EntityTitleInput
            aria-label="Name"
            placeholder="Untitled"
            value={title}
            autoFocus={!row.title}
            onChange={setTitle}
            onCommit={() => {
              if (title !== (row.title ?? '')) edit('title', title)
            }}
          />
        ) : (
          <h1 className="text-xl font-semibold leading-snug">{row.title || 'Untitled'}</h1>
        )}
        {titleError && <p className="text-xs text-destructive">{titleError}</p>}
      </div>
      <div>
        <div className="space-y-0.5" data-row-fields="">
          {columns.map((c) => (
            <RowField key={c.key} row={row} column={c} data={data} onEdit={edit} />
          ))}
        </div>
        {canEdit && table && <AddField table={table} columns={columns} onAdd={(ops) => data.columnOps(ops)} className="mt-1" formClassName={phone ? undefined : 'max-w-72'} />}
      </div>
      {/* The section keeps a side panel's 12px inset; here it stands in line with the fields. */}
      <div className="-mx-3 empty:hidden">
        <ReferencedIn entityType="data_row" entityId={row.id} />
      </div>
    </div>
  )
}

/** Its comments, then what happened to it. */
function RowTalk({ row, data }: { row: DataRow; data: TableData }) {
  const currentMemberId = useCurrentMemberId()
  return (
    <>
      <RecordComments type="data_row" id={row.id} currentMemberId={currentMemberId} />
      <RowActivity row={row} data={data} />
    </>
  )
}

function RowField({ row, column: c, data, onEdit }: { row: DataRow; column: DataColumn; data: TableData; onEdit: (key: string, value: unknown, names?: Record<string, string>) => void }) {
  const { labels, members, canEdit, cellErrors } = data
  const [editing, setEditing] = useState(false)
  const computed = isComputedType(c.field_type)
  const value = row.custom_fields?.[c.key] ?? null
  const error = cellErrors.get(`${row.id}:${c.key}`)
  // A formula or a rollup is worked out, never edited; a box is ticked where it stands.
  const opens = canEdit && !computed && c.field_type !== 'checkbox'
  const col = readColumn(c)
  return (
    <div className="grid grid-cols-[132px_1fr] items-start" data-row-field={c.key}>
      <span className="flex h-8 min-w-0 items-center -ml-2 text-xs text-muted-foreground max-md:h-11">
        <ColumnLabel type={c.field_type} label={c.label} />
      </span>
      <div className="min-w-0">
        {computed ? (
          <div className="flex h-8 items-center max-md:h-11">
            <ComputedCell column={c} row={row} labels={labels} />
          </div>
        ) : (
          <div
            role={opens ? 'button' : undefined}
            tabIndex={opens ? 0 : undefined}
            aria-label={opens ? `Edit ${c.label}` : undefined}
            className={cn('relative flex h-8 items-center rounded-md max-md:h-11', opens && !editing && 'cursor-pointer hover:bg-muted/50', error && 'ring-1 ring-inset ring-destructive')}
            onClick={(e) => {
              // A picker's click (portaled, but bubbling through React) is not a click here.
              if (!e.currentTarget.contains(e.target as Node)) return
              if (opens && !editing) setEditing(true)
            }}
            onKeyDown={(e) => {
              if (e.target !== e.currentTarget || !opens || e.key !== 'Enter') return
              e.preventDefault()
              setEditing(true)
            }}
          >
            {editing ? (
              <CellEditor
                column={col}
                value={value}
                labels={labels}
                members={members}
                inPage
                onCommit={(raw, names) => onEdit(c.key, raw, names)}
                done={() => setEditing(false)}
                cancel={() => setEditing(false)}
              />
            ) : (
              <CellDisplay inPage column={col} value={value} labels={labels} onToggle={canEdit ? () => onEdit(c.key, value !== true) : undefined} />
            )}
            {!editing && value === null && c.field_type !== 'checkbox' && <span className="px-2 text-sm text-muted-foreground/60">Empty</span>}
          </div>
        )}
        {error && <p className="px-2 pt-0.5 text-xs text-destructive">{error}</p>}
      </div>
    </div>
  )
}

/** What happened to the row, newest first, each change with its Undo. */
function RowActivity({ row, data }: { row: DataRow; data: TableData }) {
  const { table, columns, labels, canEdit, loadMembers } = data
  const { name: agentName } = useAssistantName()
  const changes = useRowChanges(row.table_id, row.id, data.changes)

  // The people behind the changes: a table with no person column hasn't read the members.
  const unnamed = changes.some((c) => c.actor_member_id && !(c.actor_member_id in labels))
  useEffect(() => {
    if (unnamed) void loadMembers()
  }, [unnamed, loadMembers])

  const lines = changes.flatMap((change) => {
    const said = describeRowChange(change, row.id, columns, labels, { stageKey: table?.kind === 'pipeline' ? 'stage' : null })
    return said ? [{ change, ...said }] : []
  })
  if (!lines.length) return null
  const who = (c: DataChange) => (c.source === 'agent' ? agentName : SOURCE_NAMES[c.source]) || (c.actor_member_id && labels[c.actor_member_id]) || 'Someone'
  return (
    <RecordActivity>
      {lines.map(({ change, kind, parts }) => {
        const { Icon, color } = kind === 'moved' ? { Icon: null, color: '' } : ACTIVITY_ICONS[kind]
        const others = touchedBy(change).rowIds.length - 1
        return (
          <RecordActivityEntry
            key={change.id}
            icon={Icon ? <Icon className={cn('h-2.5 w-2.5', color)} aria-hidden /> : tableDot}
            action={
              canEdit && canOfferUndo(change) ? (
                <Button
                  size="sm"
                  variant="ghost"
                  className="-my-1 h-7 shrink-0 px-2 text-xs"
                  // One change can hold several rows (a paste, a group drag): its Undo takes all of it back.
                  title={others > 0 ? `Takes back the whole change, on ${others + 1} rows` : undefined}
                  onClick={() => void data.undo(change.id)}
                >
                  <Undo2 className="h-3 w-3" />
                  Undo
                </Button>
              ) : undefined
            }
          >
            <span className={change.undone_at ? 'line-through' : undefined} data-row-change={change.id}>
              {who(change)}{' '}
              {parts.map((p, i) => (p.strong ? <span key={i} className="font-medium text-foreground">{p.text}</span> : p.text))}
            </span>{' '}
            · {ago(change.created_at)}
          </RecordActivityEntry>
        )
      })}
    </RecordActivity>
  )
}

/** "2d ago", "just now", and a date as it is ("Dec 7"). */
function ago(iso: string): string {
  const t = relativeTime(iso)
  return t === 'now' ? 'just now' : /^\d+[mhd]$/.test(t) ? `${t} ago` : t
}
