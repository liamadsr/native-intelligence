'use client'

/**
 * Settings › Import (docs/plans/imports.md): bring tasks in from a CSV, issues
 * from Linear, pages and databases from a Notion export. Every import is
 * previewed first, runs in the background with its progress here and in the
 * work ledger, and can be undone as a whole.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { AlertTriangle, Check, ChevronRight, FileText, Folder, Info, Loader2, Table2, Undo2, Upload } from 'lucide-react'
import { toast } from '@/lib/toast'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { SettingsSelect } from '@/components/settings/settings-select'
import { cn } from '@/lib/utils'
import { TASK_FIELDS, type TaskField } from '@/lib/imports/tasks/columns'
import type { ImportView, TreeNode } from '@/lib/imports/preview'
import { SettingsGroup, SettingsPage, SettingsRow } from '../settings-parts'

type Team = { id: string; name: string; key: string | null }
type Overview = { imports: ImportView[]; teams: Team[]; linear: { connected: boolean; mine: boolean } }
type Step = { kind: 'home' } | { kind: 'csv' } | { kind: 'linear' } | { kind: 'notion' } | { kind: 'preview'; id: string }

const FIELD_LABEL: Record<TaskField, string> = {
  title: 'Title',
  description: 'Description',
  status: 'Status',
  priority: 'Priority',
  assignee: 'Assignee',
  due_date: 'Due date',
  project: 'Project',
  labels: 'Labels',
  skip: 'Don’t import',
}

const SOURCE_LABEL: Record<ImportView['source'], string> = { task_csv: 'Task CSV', linear: 'Linear', notion: 'Notion' }

const STATUS_LABEL: Record<ImportView['status'], string> = {
  staged: 'Ready to import',
  running: 'Importing…',
  done: 'Imported',
  failed: 'Stopped',
  undoing: 'Undoing…',
  undone: 'Undone',
  discarded: 'Discarded',
}

/** A step inside the page goes back to the page. */
const BACK = { label: 'Import' }

const FIELD_OPTIONS = TASK_FIELDS.map((f) => ({ value: f, label: FIELD_LABEL[f] }))
const teamOptions = (teams: Team[]) => teams.map((t) => ({ value: t.id, label: t.name }))

async function readError(res: Response): Promise<string> {
  const body = (await res.json().catch(() => null)) as { error?: string } | null
  return body?.error || `Something went wrong (${res.status}).`
}

export function ImportSettingsView() {
  const [overview, setOverview] = useState<Overview | null>(null)
  const [step, setStep] = useState<Step>({ kind: 'home' })

  const load = useCallback(async () => {
    const res = await fetch('/api/account/imports', { cache: 'no-store' })
    if (res.ok) setOverview((await res.json()) as Overview)
    else toast.error(await readError(res))
  }, [])

  useEffect(() => {
    void load()
    // A link from the assistant (?open=<id>) opens that import's preview.
    const id = new URLSearchParams(window.location.search).get('open')
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setStep({ kind: 'preview', id })
  }, [load])

  const open = (id: string) => setStep({ kind: 'preview', id })
  const home = () => {
    setStep({ kind: 'home' })
    void load()
  }

  if (step.kind === 'csv') return <CsvStep teams={overview?.teams ?? []} onStaged={open} onBack={home} />
  if (step.kind === 'linear') return <LinearStep onStaged={open} onBack={home} />
  if (step.kind === 'notion') return <NotionStep onStaged={open} onBack={home} />
  if (step.kind === 'preview') return <PreviewStep id={step.id} onDone={home} />
  return <Home overview={overview} onPick={(kind) => setStep({ kind })} onOpen={open} onChanged={load} />
}

// ── Home ─────────────────────────────────────────────────────────────────────

function Home({ overview, onPick, onOpen, onChanged }: { overview: Overview | null; onPick: (k: 'csv' | 'linear' | 'notion') => void; onOpen: (id: string) => void; onChanged: () => void }) {
  const linearHint = !overview ? null : !overview.linear.connected ? 'Connect Linear in Connectors first.' : !overview.linear.mine ? 'Only the person who connected Linear can import from it.' : null
  return (
    <SettingsPage title="Import" line="Bring work in from your other tools. You see it first, and you can undo it.">
      {!overview ? (
        <Skeleton className="h-48 rounded-3xl" />
      ) : (
        <>
          <SettingsGroup title="Bring in">
            <SourceRow title="Tasks from a spreadsheet" text="Match its columns to title, status, person and more." onClick={() => onPick('csv')} />
            <SourceRow title="Linear" text="Issues, with their projects, statuses, labels and people." onClick={() => onPick('linear')} disabled={!!linearHint} hint={linearHint} />
            <SourceRow title="Notion" text="Pages, databases and images from Notion’s export." onClick={() => onPick('notion')} />
          </SettingsGroup>
          <SettingsGroup title="Your imports">
            {overview.imports.length === 0 ? (
              <p className="py-4 text-[15px] text-muted-foreground">Nothing imported yet.</p>
            ) : (
              overview.imports.map((imp) => <ImportRow key={imp.id} imp={imp} onOpen={() => onOpen(imp.id)} onChanged={onChanged} />)
            )}
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  )
}

function SourceRow({ title, text, onClick, disabled, hint }: { title: string; text: string; onClick: () => void; disabled?: boolean; hint?: string | null }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} className="st-into disabled:cursor-not-allowed disabled:opacity-60">
      <span className="n">
        {title}
        <small>{hint ?? text}</small>
      </span>
      <ChevronRight aria-hidden />
    </button>
  )
}

function ImportRow({ imp, onOpen, onChanged }: { imp: ImportView; onOpen: () => void; onChanged: () => void }) {
  const [busy, setBusy] = useState(false)
  const undo = async () => {
    if (!window.confirm('Undo this import? What it made is removed (documents and tables go to Archive). Anything changed since is kept.')) return
    setBusy(true)
    const res = await fetch(`/api/account/imports/${imp.id}/undo`, { method: 'POST' })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    toast.success('Undoing the import…')
    onOpen()
  }
  return (
    <SettingsRow
      label={
        <button type="button" onClick={onOpen} className="max-w-full truncate text-left hover:underline">
          {imp.label || SOURCE_LABEL[imp.source]}
        </button>
      }
      hint={
        <>
          {SOURCE_LABEL[imp.source]} · {STATUS_LABEL[imp.status]} · {new Date(imp.created_at).toLocaleDateString()}
          {imp.summary ? ` · ${imp.summary}` : ''}
        </>
      }
    >
      {(imp.status === 'done' || imp.status === 'failed') && (
        <Button variant="secondary" size="sm" onClick={undo} disabled={busy}>
          <Undo2 className="mr-1.5 h-3.5 w-3.5" /> Undo
        </Button>
      )}
      {imp.status === 'staged' && (
        <Button variant="ghost" size="sm" onClick={async () => {
          const res = await fetch(`/api/account/imports/${imp.id}`, { method: 'DELETE' })
          if (!res.ok) return toast.error(await readError(res))
          onChanged()
        }}>
          Discard
        </Button>
      )}
    </SettingsRow>
  )
}

// ── Task CSV ─────────────────────────────────────────────────────────────────

type SheetInfo = { file_name: string; headers: string[]; mapping: TaskField[]; samples: string[][]; rows: number; over: number }

function CsvStep({ teams, onStaged, onBack }: { teams: Team[]; onStaged: (id: string) => void; onBack: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [sheet, setSheet] = useState<SheetInfo | null>(null)
  const [mapping, setMapping] = useState<TaskField[]>([])
  const [teamId, setTeamId] = useState(teams[0]?.id ?? '')
  const [busy, setBusy] = useState(false)

  const read = async (f: File) => {
    setFile(f)
    setBusy(true)
    const body = new FormData()
    body.append('file', f)
    const res = await fetch('/api/account/imports/read', { method: 'POST', body })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    const info = (await res.json()) as SheetInfo
    setSheet(info)
    setMapping(info.mapping)
  }

  const stage = async () => {
    if (!file || !sheet) return
    setBusy(true)
    const body = new FormData()
    body.append('source', 'task_csv')
    body.append('file', file)
    body.append('mapping', JSON.stringify(mapping))
    body.append('team_id', teamId)
    const res = await fetch('/api/account/imports/stage', { method: 'POST', body })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    onStaged(((await res.json()) as { import: ImportView }).import.id)
  }

  return (
    <SettingsPage
      title="Tasks from a spreadsheet"
      line="A .csv or .xlsx with a header row, up to 5 MB and 5,000 rows."
      back={BACK}
      onBack={onBack}
      action={
        sheet && (
          <Button onClick={stage} disabled={busy || !teamId || !mapping.includes('title')}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            See what it makes
          </Button>
        )
      }
    >
      <SettingsGroup>
        <FileRow accept=".csv,.tsv,.xlsx" file={file} onFile={read} busy={busy && !sheet} />
      </SettingsGroup>
      {sheet && (
        <>
          <SettingsGroup title="Map the columns" line={`${sheet.rows.toLocaleString()} rows${sheet.over ? '; only the first 5,000 are imported' : ''}.`}>
            <table className="my-2 w-full text-[15px]">
              <thead>
                <tr className="text-left text-sm text-muted-foreground">
                  <th className="py-2 pr-3 font-medium">Column</th>
                  <th className="py-2 pr-3 font-medium">Sample</th>
                  <th className="py-2 font-medium">Goes to</th>
                </tr>
              </thead>
              <tbody>
                {sheet.headers.map((h, i) => (
                  <tr key={i} className="st-line">
                    <td className="py-2 pr-3 font-medium">{h || `Column ${i + 1}`}</td>
                    <td className="max-w-[14rem] truncate py-2 pr-3 text-muted-foreground">{sheet.samples[i]?.join(' · ') || 'Empty'}</td>
                    <td className="w-44 py-2">
                      <SettingsSelect
                        ariaLabel={`Field for ${h || `column ${i + 1}`}`}
                        value={mapping[i] ?? 'skip'}
                        options={FIELD_OPTIONS}
                        onChange={(field) => setMapping((m) => m.map((f, k) => (k === i ? field : f)))}
                        width="w-44"
                        panelWidth="w-56"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <SettingsRow label="Team">
              <SettingsSelect ariaLabel="Team" value={teamId} options={teamOptions(teams)} onChange={setTeamId} panelWidth="w-64" />
            </SettingsRow>
          </SettingsGroup>
          {!mapping.includes('title') && <p className="st-foot !text-destructive">Choose the column that holds each task’s title.</p>}
        </>
      )}
    </SettingsPage>
  )
}

function FileRow({ accept, file, onFile, busy }: { accept: string; file: File | null; onFile: (f: File) => void; busy: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <SettingsRow label="File" hint={file?.name}>
      <input ref={input} type="file" accept={accept} className="hidden" data-testid="import-file" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      <Button variant="secondary" size="sm" onClick={() => input.current?.click()} disabled={busy}>
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Upload className="h-3.5 w-3.5" />}
        {file ? 'Choose another file' : 'Choose a file'}
      </Button>
    </SettingsRow>
  )
}

// ── Linear ───────────────────────────────────────────────────────────────────

function LinearStep({ onStaged, onBack }: { onStaged: (id: string) => void; onBack: () => void }) {
  const [data, setData] = useState<{ linear: Array<{ id: string; key: string; name: string }>; teams: Team[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [picked, setPicked] = useState<Record<string, string>>({})
  const [includeClosed, setIncludeClosed] = useState(false)
  const [createStates, setCreateStates] = useState(true)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    void (async () => {
      const res = await fetch('/api/account/imports/linear', { cache: 'no-store' })
      if (!res.ok) return setError(await readError(res))
      setData(await res.json())
    })()
  }, [])

  const stage = async () => {
    setBusy(true)
    const res = await fetch('/api/account/imports/stage', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ source: 'linear', teams: Object.entries(picked).map(([linear_team_id, team_id]) => ({ linear_team_id, team_id })), include_closed: includeClosed, create_states: createStates }),
    })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    onStaged(((await res.json()) as { import: ImportView }).import.id)
  }

  return (
    <SettingsPage
      title="Import from Linear"
      line="Issues come in with their projects, statuses, labels, parents and due dates. Assignees match people already in this workspace by email; anyone else stays unassigned."
      back={BACK}
      onBack={onBack}
      action={
        data && (
          <Button onClick={stage} disabled={busy || !Object.keys(picked).length}>
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
            See what it makes
          </Button>
        )
      }
    >
      {error && <p className="st-note is-warn !mt-0">{error}</p>}
      {!data && !error && <Skeleton className="h-32 rounded-3xl" />}
      {data && (
        <>
          <SettingsGroup title="Teams">
            {data.linear.map((t) => (
              <SettingsRow
                key={t.id}
                label={
                  <>
                    {t.name} <span className="font-normal text-muted-foreground">({t.key})</span>
                  </>
                }
              >
                {t.id in picked && (
                  <>
                    <span className="text-sm text-muted-foreground">into</span>
                    <SettingsSelect
                      ariaLabel={`Team for ${t.name}`}
                      value={picked[t.id]}
                      options={teamOptions(data.teams)}
                      onChange={(team) => setPicked((p) => ({ ...p, [t.id]: team }))}
                      panelWidth="w-64"
                    />
                  </>
                )}
                <Switch
                  aria-label={`Import ${t.name}`}
                  checked={t.id in picked}
                  onCheckedChange={(on) =>
                    setPicked((p) => {
                      const next = { ...p }
                      if (on) next[t.id] = data.teams.find((o) => o.name.toLowerCase() === t.name.toLowerCase())?.id ?? data.teams[0]?.id ?? ''
                      else delete next[t.id]
                      return next
                    })
                  }
                />
              </SettingsRow>
            ))}
          </SettingsGroup>
          <SettingsGroup title="What comes in">
            <SettingsRow label="Include completed and canceled issues" labelFor="linear-include-closed">
              <Switch id="linear-include-closed" checked={includeClosed} onCheckedChange={setIncludeClosed} />
            </SettingsRow>
            <SettingsRow label="Add Linear statuses our team doesn’t have" hint="Otherwise they fold into one of the same kind." labelFor="linear-create-states">
              <Switch id="linear-create-states" checked={createStates} onCheckedChange={setCreateStates} />
            </SettingsRow>
          </SettingsGroup>
        </>
      )}
    </SettingsPage>
  )
}

// ── Notion ───────────────────────────────────────────────────────────────────

function NotionStep({ onStaged, onBack }: { onStaged: (id: string) => void; onBack: () => void }) {
  const [file, setFile] = useState<File | null>(null)
  const [visibility, setVisibility] = useState<'workspace' | 'private'>('workspace')
  const [busy, setBusy] = useState(false)

  const stage = async () => {
    if (!file) return
    setBusy(true)
    const body = new FormData()
    body.append('source', 'notion')
    body.append('file', file)
    body.append('visibility', visibility)
    const res = await fetch('/api/account/imports/stage', { method: 'POST', body })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    onStaged(((await res.json()) as { import: ImportView }).import.id)
  }

  return (
    <SettingsPage
      title="Import from Notion"
      line="In Notion, open Settings › Export, choose “Markdown & CSV” and include subpages, then upload the .zip (up to 50 MB). Pages become documents, nested pages become folders in Drive, databases become tables, and links between pages are kept."
      back={BACK}
      onBack={onBack}
      action={
        <Button onClick={stage} disabled={busy || !file}>
          {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
          See what it makes
        </Button>
      }
    >
      <SettingsGroup>
        <FileRow accept=".zip" file={file} onFile={setFile} busy={false} />
      </SettingsGroup>
      <SettingsGroup title="Who can see what comes in">
        <div role="radiogroup" aria-label="Who can see what comes in">
          <SettingsRow label="Everyone in the workspace" labelFor="notion-visible-workspace">
            <input id="notion-visible-workspace" type="radio" name="visibility" className="size-4" checked={visibility === 'workspace'} onChange={() => setVisibility('workspace')} />
          </SettingsRow>
          <SettingsRow label="Only me" labelFor="notion-visible-private" className="st-line">
            <input id="notion-visible-private" type="radio" name="visibility" className="size-4" checked={visibility === 'private'} onChange={() => setVisibility('private')} />
          </SettingsRow>
        </div>
      </SettingsGroup>
    </SettingsPage>
  )
}

// ── Preview and progress ─────────────────────────────────────────────────────

function PreviewStep({ id, onDone }: { id: string; onDone: () => void }) {
  const [view, setView] = useState<ImportView | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    const res = await fetch(`/api/account/imports/${id}`, { cache: 'no-store' })
    if (res.ok) setView(((await res.json()) as { import: ImportView }).import)
    else toast.error(await readError(res))
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  const live = view?.status === 'running' || view?.status === 'undoing'
  useEffect(() => {
    if (!live) return
    const t = setInterval(() => void load(), 1500)
    return () => clearInterval(t)
  }, [live, load])

  const act = async (what: 'apply' | 'undo' | 'discard') => {
    if (what === 'undo' && !window.confirm('Undo this import? What it made is removed (documents and tables go to Archive). Anything changed since is kept.')) return
    setBusy(true)
    const res = what === 'discard' ? await fetch(`/api/account/imports/${id}`, { method: 'DELETE' }) : await fetch(`/api/account/imports/${id}/${what}`, { method: 'POST' })
    setBusy(false)
    if (!res.ok) return toast.error(await readError(res))
    if (what === 'discard') return onDone()
    await load()
  }

  if (!view) {
    return (
      <SettingsPage title="Import" back={BACK} onBack={onDone} wide>
        <Skeleton className="h-64 rounded-3xl" />
      </SettingsPage>
    )
  }
  const p = view.progress
  const pct = p.total ? Math.round(((p.created + p.matched + p.failed) / p.total) * 100) : 0
  return (
    <SettingsPage
      title={view.label || SOURCE_LABEL[view.source]}
      line={`${SOURCE_LABEL[view.source]} · ${STATUS_LABEL[view.status]}`}
      back={BACK}
      onBack={onDone}
      wide
      action={
        view.status === 'staged' || view.status === 'failed' || view.status === 'done' ? (
          <>
            {view.status === 'staged' && (
              <>
                <Button variant="ghost" onClick={() => act('discard')} disabled={busy}>
                  Discard
                </Button>
                <Button onClick={() => act('apply')} disabled={busy}>
                  <Check className="h-4 w-4" /> Import
                </Button>
              </>
            )}
            {view.status === 'failed' && (
              <Button onClick={() => act('apply')} disabled={busy}>
                Carry on
              </Button>
            )}
            {(view.status === 'done' || view.status === 'failed') && (
              <Button variant="secondary" onClick={() => act('undo')} disabled={busy}>
                <Undo2 className="h-4 w-4" /> Undo
              </Button>
            )}
          </>
        ) : undefined
      }
    >
      {live && (
        <div className="mb-7 px-5">
          <div className="h-1.5 w-full overflow-hidden rounded bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${view.status === 'running' ? pct : 50}%` }} />
          </div>
          <p className="mt-2 text-sm text-muted-foreground">{view.status === 'running' ? `${pct}%` : 'Undoing…'} · you can leave this page; it carries on.</p>
        </div>
      )}
      {view.summary && <p className="st-note first:!mt-0">{view.summary}</p>}
      {view.error && <p className="st-note is-warn first:!mt-0">{view.error}</p>}

      <Counts view={view} />
      {view.notes.length > 0 && (
        <ul className="mt-4 space-y-1.5 px-5">
          {view.notes.map((n, i) => (
            <li key={i} className="flex items-start gap-2 text-[15px] leading-[22px]">
              {n.level === 'warn' ? <AlertTriangle className="mt-1 h-3.5 w-3.5 shrink-0 text-[var(--st-warn)]" /> : <Info className="mt-1 h-3.5 w-3.5 shrink-0 text-muted-foreground" />}
              <span>{n.text}</span>
            </li>
          ))}
        </ul>
      )}
      {view.tasks && <TaskTable view={view} />}
      {view.tree && <Tree nodes={view.tree} />}
    </SettingsPage>
  )
}

function Counts({ view }: { view: ImportView }) {
  const c = view.counts
  const parts: string[] = []
  const add = (n: number | undefined, one: string, many: string) => n && parts.push(`${n.toLocaleString()} ${n === 1 ? one : many}`)
  add(c.action, 'task', 'tasks')
  add(c.document, 'document', 'documents')
  add(c.data_table, 'table', 'tables')
  add(c.drive_folder, 'folder', 'folders')
  add(c.asset, 'file', 'files')
  add(c.label, 'new label', 'new labels')
  add(c.project, 'new project', 'new projects')
  add(c.workflow_state, 'new status', 'new statuses')
  if (!parts.length) return null
  return <p className="mt-7 px-5 text-base font-medium first:mt-0">{view.status === 'staged' ? 'Will make' : 'Planned'}: {parts.join(', ')}</p>
}

const NONE = <span className="text-muted-foreground">None</span>

function TaskTable({ view }: { view: ImportView }) {
  const tasks = view.tasks ?? []
  if (!tasks.length) return null
  return (
    <SettingsGroup className="!mt-7">
      <div className="overflow-x-auto py-2">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th className="py-1.5 pr-3 font-medium">From</th>
              <th className="py-1.5 pr-3 font-medium">Title</th>
              <th className="py-1.5 pr-3 font-medium">Status</th>
              <th className="py-1.5 pr-3 font-medium">Priority</th>
              <th className="py-1.5 pr-3 font-medium">Assignee</th>
              <th className="py-1.5 pr-3 font-medium">Due</th>
              <th className="py-1.5 pr-3 font-medium">Project</th>
              <th className="py-1.5 font-medium">Labels</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--st-line)]">
            {tasks.map((t, i) => (
              <tr key={i} className={cn(t.outcome === 'failed' && 'text-destructive')}>
                <td className="whitespace-nowrap py-1.5 pr-3 text-muted-foreground">{t.source}</td>
                <td className="max-w-[18rem] truncate py-1.5 pr-3">{t.title}</td>
                <td className="py-1.5 pr-3">{t.status ?? NONE}</td>
                <td className="py-1.5 pr-3 capitalize">{t.priority === 'none' ? NONE : t.priority}</td>
                <td className="py-1.5 pr-3">{t.assignee ?? NONE}</td>
                <td className="whitespace-nowrap py-1.5 pr-3">{t.due_date ?? NONE}</td>
                <td className="py-1.5 pr-3">{t.project ?? NONE}</td>
                <td className="py-1.5">{t.labels.join(', ') || NONE}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {(view.counts.action ?? 0) > tasks.length && <p className="mt-2 text-xs text-muted-foreground">The first {tasks.length} of {(view.counts.action ?? 0).toLocaleString()}.</p>}
      </div>
    </SettingsGroup>
  )
}

function Tree({ nodes }: { nodes: TreeNode[] }) {
  const children = useMemo(() => {
    const m = new Map<string | null, TreeNode[]>()
    for (const n of nodes) m.set(n.parent, [...(m.get(n.parent) ?? []), n])
    return m
  }, [nodes])
  const render = (parent: string | null, depth: number): React.ReactNode =>
    (children.get(parent) ?? []).map((n) => (
      <div key={n.ref}>
        <div className="flex items-center gap-2 py-0.5 text-sm" style={{ paddingLeft: depth * 16 }}>
          {n.kind === 'drive_folder' ? <Folder className="h-3.5 w-3.5 text-muted-foreground" /> : n.kind === 'data_table' ? <Table2 className="h-3.5 w-3.5 text-muted-foreground" /> : <FileText className="h-3.5 w-3.5 text-muted-foreground" />}
          <span className={cn(n.outcome === 'failed' && 'text-destructive')}>{n.name}</span>
          {n.kind === 'data_table' && <span className="text-xs text-muted-foreground">{n.rows?.toLocaleString()} rows · {n.columns?.join(', ')}</span>}
        </div>
        {n.kind === 'drive_folder' && render(n.ref, depth + 1)}
      </div>
    ))
  return (
    <SettingsGroup className="!mt-7">
      <div className="py-4">{render(null, 0)}</div>
    </SettingsGroup>
  )
}
