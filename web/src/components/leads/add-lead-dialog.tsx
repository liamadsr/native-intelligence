'use client'

/** Add a lead by hand: someone who called a number no service answers, or walked in. */
import * as React from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

const FIELDS = [
  { id: 'name', label: 'Name', type: 'text', max: 120 },
  { id: 'phone', label: 'Phone', type: 'tel', max: 40 },
  { id: 'email', label: 'Email', type: 'email', max: 200 },
  { id: 'request', label: 'What they asked for', type: 'text', max: 200 },
] as const

export function AddLeadDialog({ open, onOpenChange, onAdded }: { open: boolean; onOpenChange: (open: boolean) => void; onAdded: (contactId: string, name: string) => void }) {
  const [values, setValues] = React.useState<Record<string, string>>({})
  const [busy, setBusy] = React.useState(false)
  const [error, setError] = React.useState<string | null>(null)
  React.useEffect(() => {
    if (!open) return
    setValues({})
    setError(null)
  }, [open])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!values.name?.trim() || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await fetch('/api/account/leads', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(values) })
      const json = (await res.json().catch(() => ({}))) as { contact_id?: string; error?: string }
      if (!res.ok || !json.contact_id) return setError(json.error ?? 'Could not add the lead')
      onOpenChange(false)
      onAdded(json.contact_id, values.name.trim())
    } catch {
      setError('Could not reach the server')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>Add a lead</DialogTitle>
        </DialogHeader>
        <form onSubmit={submit} className="space-y-3" data-add-lead="">
          {FIELDS.map((f) => (
            <div key={f.id} className="space-y-1.5">
              <Label htmlFor={`add-lead-${f.id}`} className="text-xs text-muted-foreground">
                {f.label}
              </Label>
              <Input
                id={`add-lead-${f.id}`}
                type={f.type}
                maxLength={f.max}
                autoComplete="off"
                autoFocus={f.id === 'name'}
                value={values[f.id] ?? ''}
                onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
              />
            </div>
          ))}
          {error && (
            <p role="alert" className="text-sm text-red-600 dark:text-red-400">
              {error}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" size="sm" disabled={busy || !values.name?.trim()}>
              Add lead
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
