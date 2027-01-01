'use client'

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Check,
  Plus,
  Trash2,
  MoreHorizontal,
  Search,
  ChevronDown,
  ChevronRight,
  Pencil,
} from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import { Label } from '@/components/ui/label'
import { Checkbox } from '@/components/ui/checkbox'
import { cn } from '@/lib/utils'
import {
  ALL_LABEL_SCOPES,
  groupLabelsByGroupName,
  type LabelScope,
  type LabelWithScope,
} from '@/lib/labels/utils'
import {
  emitEntityCreated,
  emitEntityUpdated,
  emitEntityDeleted,
} from '@/lib/entity-events'
import { format } from 'date-fns'
import { toast } from '@/lib/toast'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

const COLOR_PALETTE = [
  '#ef4444', '#f97316', '#f59e0b', '#eab308', '#22c55e', '#14b8a6', '#06b6d4', '#3b82f6',
  '#6366f1', '#8b5cf6', '#a855f7', '#ec4899', '#f43f5e', '#6b7280', '#78716c', '#0ea5e9',
]

export function LabelsSettingsView() {
  const [labels, setLabels] = useState<LabelWithScope[]>([])
  const [isLoading, setIsLoading] = useState(true)
  const [filterText, setFilterText] = useState('')
  const [showCreateDialog, setShowCreateDialog] = useState(false)
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set())

  // Create form state
  const [newLabelName, setNewLabelName] = useState('')
  const [newLabelColor, setNewLabelColor] = useState('#3b82f6')
  const [newLabelGroup, setNewLabelGroup] = useState('')
  const [newLabelScopes, setNewLabelScopes] = useState<LabelScope[]>([])
  const [addingLabel, setAddingLabel] = useState(false)
  const [labelError, setLabelError] = useState('')

  const filteredLabels = useMemo(() => {
    if (!filterText) return labels
    const lower = filterText.toLowerCase()
    return labels.filter(
      (l) =>
        l.name.toLowerCase().includes(lower) ||
        (l.group_name && l.group_name.toLowerCase().includes(lower)),
    )
  }, [labels, filterText])

  const grouped = useMemo(() => groupLabelsByGroupName(filteredLabels), [filteredLabels])
  const existingGroups = useMemo(
    () => Array.from(new Set(labels.map((l) => l.group_name).filter(Boolean))) as string[],
    [labels],
  )

  useEffect(() => {
    fetchLabels()
  }, [])

  async function fetchLabels() {
    setIsLoading(true)
    try {
      const res = await fetch('/api/account/labels')
      if (res.ok) {
        const data = await res.json()
        setLabels(data.labels)
      }
    } finally {
      setIsLoading(false)
    }
  }

  function resetCreateForm() {
    setNewLabelName('')
    setNewLabelColor('#3b82f6')
    setNewLabelGroup('')
    setNewLabelScopes([])
    setLabelError('')
  }

  async function handleAddLabel() {
    const name = newLabelName.trim()
    if (!name) return

    setAddingLabel(true)
    setLabelError('')
    try {
      const res = await fetch('/api/account/labels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name,
          color: newLabelColor,
          group_name: newLabelGroup.trim() || null,
          scopes: newLabelScopes.length > 0 ? newLabelScopes : null,
        }),
      })
      if (!res.ok) {
        const data = await res.json()
        throw new Error(data.error ?? 'Failed to create label')
      }
      const data = await res.json()
      setLabels((prev) => [...prev, data.label])
      // Update same-tab pickers immediately (and other tabs via BroadcastChannel)
      // instead of waiting for the realtime echo.
      emitEntityCreated({ entityType: 'label', id: data.label.id })
      resetCreateForm()
      setShowCreateDialog(false)
    } catch (err) {
      setLabelError(err instanceof Error ? err.message : 'Failed to create label')
    } finally {
      setAddingLabel(false)
    }
  }

  async function handleUpdateLabel(id: string, updates: Partial<LabelWithScope>) {
    setLabels((prev) => prev.map((l) => (l.id === id ? { ...l, ...updates } : l)))
    try {
      const res = await fetch(`/api/account/labels/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(updates),
      })
      if (res.ok) {
        const data = await res.json()
        setLabels((prev) => prev.map((l) => (l.id === id ? data.label : l)))
        // Refresh same-tab pickers with the rename/recolor/scope change.
        emitEntityUpdated({ entityType: 'label', id, fields: data.label })
      } else {
        // Non-ok: re-sync with the server and surface the failure.
        toast.error('Failed to update label')
        fetchLabels()
      }
    } catch {
      toast.error('Failed to update label')
      fetchLabels()
    }
  }

  async function handleDeleteLabel(id: string) {
    setLabels((prev) => prev.filter((l) => l.id !== id))
    try {
      const res = await fetch(`/api/account/labels/${id}`, { method: 'DELETE' })
      if (!res.ok) {
        toast.error('Failed to delete label')
        fetchLabels()
        return
      }
      // Drop the option from same-tab pickers immediately.
      emitEntityDeleted({ entityType: 'label', id })
    } catch {
      toast.error('Failed to delete label')
      fetchLabels()
    }
  }

  /**
   * Set group_name on every label of a group (one PATCH each). Other pickers
   * hear only about the labels that saved; any failure (a non-OK response or
   * a network error) toasts and refetches so the list shows the server's truth.
   */
  async function patchGroupName(labelsInGroup: LabelWithScope[], groupName: string | null, failMessage: string) {
    const results = await Promise.allSettled(
      labelsInGroup.map((l) =>
        fetch(`/api/account/labels/${l.id}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ group_name: groupName }),
        }),
      ),
    )
    let failed = false
    results.forEach((r, i) => {
      if (r.status === 'fulfilled' && r.value.ok) {
        emitEntityUpdated({ entityType: 'label', id: labelsInGroup[i].id, fields: { group_name: groupName } })
      } else {
        failed = true
      }
    })
    if (failed) {
      toast.error(failMessage)
      fetchLabels()
    }
  }

  async function handleRenameGroup(oldName: string, newName: string) {
    const trimmed = newName.trim()
    if (!trimmed || trimmed === oldName) return
    const labelsInGroup = labels.filter((l) => l.group_name === oldName)
    setLabels((prev) =>
      prev.map((l) => (l.group_name === oldName ? { ...l, group_name: trimmed } : l)),
    )
    await patchGroupName(labelsInGroup, trimmed, 'Failed to rename group')
  }

  async function handleDeleteGroup(groupName: string) {
    const labelsInGroup = labels.filter((l) => l.group_name === groupName)
    setLabels((prev) =>
      prev.map((l) => (l.group_name === groupName ? { ...l, group_name: null } : l)),
    )
    await patchGroupName(labelsInGroup, null, 'Failed to ungroup labels')
  }

  function toggleGroupCollapse(groupName: string) {
    setCollapsedGroups((prev) => {
      const next = new Set(prev)
      if (next.has(groupName)) next.delete(groupName)
      else next.add(groupName)
      return next
    })
  }

  const openCreate = () => {
    resetCreateForm()
    setShowCreateDialog(true)
  }

  return (
    <SettingsPage
      title="Labels"
      line="Colored words to sort by."
      action={
        <Button disabled={isLoading} onClick={openCreate}>
          <Plus aria-hidden /> New label
        </Button>
      }
    >
      {isLoading ? (
        <Skeleton className="h-64 w-full rounded-3xl" />
      ) : (
        <>
          <div className="relative mb-7">
            <Search className="absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <Input
              value={filterText}
              onChange={(e) => setFilterText(e.target.value)}
              aria-label="Filter labels by name"
              placeholder="Filter by name..."
              className="h-11 rounded-full pl-11"
            />
          </div>

          {filteredLabels.length > 0 ? (
            <div className="space-y-10 [&>.st-sec]:!mt-0">
              {grouped.map((group) => {
                const isNamed = group.groupName !== null
                const isCollapsed = isNamed && collapsedGroups.has(group.groupName!)
                const rows = group.labels.map((label) => (
                  <LabelRow
                    key={label.id}
                    label={label}
                    existingGroups={existingGroups}
                    onUpdate={handleUpdateLabel}
                    onDelete={handleDeleteLabel}
                  />
                ))
                return isNamed ? (
                  <NamedGroup
                    key={group.groupName}
                    name={group.groupName!}
                    isCollapsed={isCollapsed}
                    onToggleCollapse={() => toggleGroupCollapse(group.groupName!)}
                    onRename={(newName) => handleRenameGroup(group.groupName!, newName)}
                    onDelete={() => handleDeleteGroup(group.groupName!)}
                  >
                    {!isCollapsed && rows}
                  </NamedGroup>
                ) : (
                  <SettingsGroup key="__ungrouped">{rows}</SettingsGroup>
                )
              })}
            </div>
          ) : (
            <SettingsGroup>
              <SettingsRow label={<span className="font-normal">{filterText ? 'No labels match your filter.' : 'No labels yet.'}</span>}>
                {!filterText && (
                  <Button variant="secondary" size="sm" onClick={openCreate}>
                    Create your first label
                  </Button>
                )}
              </SettingsRow>
            </SettingsGroup>
          )}
        </>
      )}

      {/* Create label dialog */}
      <Dialog
        open={showCreateDialog}
        onOpenChange={(open) => {
          setShowCreateDialog(open)
          if (!open) resetCreateForm()
        }}
      >
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>New label</DialogTitle>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="flex items-end gap-3">
              <div className="flex-1">
                <Label htmlFor="create-label-name" className="text-sm">Name</Label>
                <Input
                  id="create-label-name"
                  autoFocus
                  value={newLabelName}
                  onChange={(e) => setNewLabelName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && !addingLabel) handleAddLabel()
                  }}
                  placeholder="e.g. Bug, Feature, Urgent"
                  className="mt-1.5"
                />
              </div>
              <Popover>
                <PopoverTrigger asChild>
                  <button
                    type="button"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md border"
                  >
                    <span
                      className="h-5 w-5 rounded-full"
                      style={{ backgroundColor: newLabelColor }}
                    />
                  </button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-3" align="end">
                  <div className="grid grid-cols-8 gap-1.5">
                    {COLOR_PALETTE.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className="flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110"
                        style={{ backgroundColor: c }}
                        onClick={() => setNewLabelColor(c)}
                      >
                        {c === newLabelColor && <Check className="h-3 w-3 text-white" />}
                      </button>
                    ))}
                  </div>
                </PopoverContent>
              </Popover>
            </div>

            <div>
              <Label htmlFor="create-label-group" className="text-sm">
                Group <span className="text-muted-foreground">(optional)</span>
              </Label>
              <Input
                id="create-label-group"
                list="create-group-suggestions"
                value={newLabelGroup}
                onChange={(e) => setNewLabelGroup(e.target.value)}
                placeholder="e.g. Type, Priority"
                className="mt-1.5"
              />
              <datalist id="create-group-suggestions">
                {existingGroups.map((g) => (
                  <option key={g} value={g} />
                ))}
              </datalist>
            </div>

            <div>
              <Label className="text-sm">
                Visible in <span className="text-muted-foreground">(all if none selected)</span>
              </Label>
              <div className="mt-2 grid grid-cols-2 gap-2">
                {ALL_LABEL_SCOPES.map((s) => (
                  <label
                    key={s.value}
                    className={cn(
                      'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors',
                      newLabelScopes.includes(s.value)
                        ? 'border-primary/50 bg-primary/5'
                        : 'border-border hover:bg-muted/50',
                    )}
                  >
                    <Checkbox
                      checked={newLabelScopes.includes(s.value)}
                      onCheckedChange={() =>
                        setNewLabelScopes((prev) =>
                          prev.includes(s.value)
                            ? prev.filter((x) => x !== s.value)
                            : [...prev, s.value],
                        )
                      }
                      className="h-3.5 w-3.5"
                    />
                    {s.label}
                  </label>
                ))}
              </div>
            </div>

            {labelError && (
              <p className="text-sm text-destructive">{labelError}</p>
            )}
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => setShowCreateDialog(false)}>
              Cancel
            </Button>
            <Button onClick={handleAddLabel} disabled={addingLabel || !newLabelName.trim()}>
              {addingLabel ? 'Creating...' : 'Create label'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </SettingsPage>
  )
}

const ICON_BUTTON =
  'grid h-[34px] w-[34px] shrink-0 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground'

/* ─── A named group: its name, and its labels in one card ────── */

function NamedGroup({
  name,
  isCollapsed,
  onToggleCollapse,
  onRename,
  onDelete,
  children,
}: {
  name: string
  isCollapsed: boolean
  onToggleCollapse: () => void
  onRename: (newName: string) => void
  onDelete: () => void
  children: ReactNode
}) {
  const [editing, setEditing] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editing) {
      inputRef.current?.focus()
      inputRef.current?.select()
    }
  }, [editing])

  function commit() {
    const val = inputRef.current?.value.trim()
    if (val && val !== name) onRename(val)
    setEditing(false)
  }

  return (
    <SettingsGroup
      title={
        <span className="flex items-center gap-1">
          <button
            type="button"
            onClick={onToggleCollapse}
            aria-expanded={!isCollapsed}
            aria-label={isCollapsed ? `Show ${name}` : `Hide ${name}`}
            className="-ml-1.5 grid h-6 w-6 shrink-0 place-items-center rounded-full hover:text-foreground"
          >
            {isCollapsed ? <ChevronRight className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
          {/* Press the name to change it. */}
          {editing ? (
            <input
              ref={inputRef}
              defaultValue={name}
              aria-label="Group name"
              onBlur={commit}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commit()
                if (e.key === 'Escape') setEditing(false)
              }}
              className="h-7 w-48 rounded-lg border bg-background px-2 text-sm font-medium text-foreground focus:outline-none focus:ring-1 focus:ring-ring"
            />
          ) : (
            <button type="button" onClick={() => setEditing(true)} className="min-w-0 truncate transition-colors hover:text-foreground">
              {name}
            </button>
          )}
        </span>
      }
      action={
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button type="button" aria-label={`More for ${name}`} className={`${ICON_BUTTON} -my-1.5`}>
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-40">
            <DropdownMenuItem onClick={() => setEditing(true)}>
              <Pencil className="mr-2 h-3.5 w-3.5" />
              Rename
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem
              onClick={onDelete}
              className="text-destructive focus:text-destructive"
            >
              <Trash2 className="mr-2 h-3.5 w-3.5" />
              Ungroup labels
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      }
    >
      {children}
    </SettingsGroup>
  )
}

/* ─── Label row ──────────────────────────────────────────────── */

function LabelRow({
  label,
  existingGroups,
  onUpdate,
  onDelete,
}: {
  label: LabelWithScope
  existingGroups: string[]
  onUpdate: (id: string, updates: Partial<LabelWithScope>) => void
  onDelete: (id: string) => void
}) {
  const [editingName, setEditingName] = useState(false)
  const nameRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (editingName) {
      nameRef.current?.focus()
      nameRef.current?.select()
    }
  }, [editingName])

  function commitName() {
    const val = nameRef.current?.value.trim()
    if (val && val !== label.name) onUpdate(label.id, { name: val })
    setEditingName(false)
  }

  const scopeLabel = label.scopes && label.scopes.length > 0
    ? label.scopes.map((s) => ALL_LABEL_SCOPES.find((x) => x.value === s)?.label).filter(Boolean).join(', ')
    : ''

  return (
    <SettingsRow
      className="!min-h-[60px] !py-2.5"
      icon={
        <Popover>
          <PopoverTrigger asChild>
            <button type="button" aria-label={`Color of ${label.name}`} className="grid h-6 w-6 shrink-0 place-items-center">
              <span
                className="h-3.5 w-3.5 rounded-full transition-transform hover:scale-125"
                style={{ backgroundColor: label.color }}
              />
            </button>
          </PopoverTrigger>
          <PopoverContent className="w-auto p-3" align="start">
            <div className="grid grid-cols-8 gap-1.5">
              {COLOR_PALETTE.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="flex h-6 w-6 items-center justify-center rounded-full transition-transform hover:scale-110"
                  style={{ backgroundColor: c }}
                  onClick={() => onUpdate(label.id, { color: c })}
                >
                  {c === label.color && <Check className="h-3 w-3 text-white" />}
                </button>
              ))}
            </div>
          </PopoverContent>
        </Popover>
      }
      // Press the name to change it.
      label={
        editingName ? (
          <input
            ref={nameRef}
            defaultValue={label.name}
            aria-label="Label name"
            onBlur={commitName}
            onKeyDown={(e) => {
              if (e.key === 'Enter') commitName()
              if (e.key === 'Escape') setEditingName(false)
            }}
            className="h-8 w-56 max-w-full rounded-lg border bg-background px-2 text-[15px] focus:outline-none focus:ring-1 focus:ring-ring"
          />
        ) : (
          <button
            type="button"
            onClick={() => setEditingName(true)}
            className="max-w-full truncate text-left transition-colors hover:text-primary"
          >
            {label.name}
          </button>
        )
      }
      hint={`${scopeLabel || 'Everywhere'}, made ${format(new Date(label.created_at), 'MMM d')}`}
    >
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button type="button" aria-label={`More for ${label.name}`} className={ICON_BUTTON}>
            <MoreHorizontal className="h-4 w-4" />
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-48">
          <DropdownMenuItem onClick={() => setEditingName(true)}>
            <Pencil className="mr-2 h-3.5 w-3.5" />
            Rename
          </DropdownMenuItem>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Move to group</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem
                onClick={() => onUpdate(label.id, { group_name: null })}
                className={!label.group_name ? 'font-medium' : ''}
              >
                No group
              </DropdownMenuItem>
              {existingGroups.map((g) => (
                <DropdownMenuItem
                  key={g}
                  onClick={() => onUpdate(label.id, { group_name: g })}
                  className={label.group_name === g ? 'font-medium' : ''}
                >
                  {g}
                </DropdownMenuItem>
              ))}
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSub>
            <DropdownMenuSubTrigger>Visible in</DropdownMenuSubTrigger>
            <DropdownMenuSubContent>
              <DropdownMenuItem
                onClick={() => onUpdate(label.id, { scopes: null })}
                className={!label.scopes || label.scopes.length === 0 ? 'font-medium' : ''}
              >
                All
              </DropdownMenuItem>
              <DropdownMenuSeparator />
              {ALL_LABEL_SCOPES.map((s) => {
                const isActive = label.scopes?.includes(s.value) ?? false
                return (
                  <DropdownMenuItem
                    key={s.value}
                    onClick={(e) => {
                      e.preventDefault()
                      const current = label.scopes ?? []
                      const newScopes = isActive
                        ? current.filter((x) => x !== s.value)
                        : [...current, s.value]
                      onUpdate(label.id, {
                        scopes: newScopes.length > 0 ? newScopes : null,
                      })
                    }}
                  >
                    <Checkbox
                      checked={isActive}
                      className="h-3.5 w-3.5 mr-2 pointer-events-none"
                    />
                    {s.label}
                  </DropdownMenuItem>
                )
              })}
            </DropdownMenuSubContent>
          </DropdownMenuSub>

          <DropdownMenuSeparator />

          <DropdownMenuItem
            onClick={() => onDelete(label.id)}
            className="text-destructive focus:text-destructive"
          >
            <Trash2 className="mr-2 h-3.5 w-3.5" />
            Delete
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </SettingsRow>
  )
}
