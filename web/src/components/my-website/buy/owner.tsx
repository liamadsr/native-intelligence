'use client'

/** Whose the address is, as the registry asks for it. */
import * as React from 'react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { formatPhone } from './say'
import type { Owner } from '@/lib/sites/buy/types'
import { Pill } from '../parts'

export type OwnerInput = Owner
type Part = 'name' | 'address' | 'email' | 'phone'
const PARTS: Record<Part, { title: string; fields: Array<{ key: keyof Owner; label: string; auto: string; optional?: true; half?: true; type?: string }> }> = {
  name: { title: 'Who owns it', fields: [{ key: 'first', label: 'First name', auto: 'given-name', half: true }, { key: 'last', label: 'Last name', auto: 'family-name', half: true }, { key: 'company', label: 'Business', auto: 'organization', optional: true }] },
  address: { title: 'The owner’s address', fields: [{ key: 'street', label: 'Street', auto: 'street-address' }, { key: 'city', label: 'City', auto: 'address-level2' }, { key: 'state', label: 'State', auto: 'address-level1', half: true }, { key: 'zip', label: 'ZIP code', auto: 'postal-code', half: true }, { key: 'country', label: 'Country, two letters', auto: 'country' }] },
  email: { title: 'The owner’s email', fields: [{ key: 'email', label: 'Email', auto: 'email', type: 'email' }] },
  phone: { title: 'The owner’s phone', fields: [{ key: 'phone', label: 'Phone', auto: 'tel', type: 'tel' }] },
}
export const ownerName = (o: Owner) => [[o.first, o.last].filter(Boolean).join(' '), o.company].filter(Boolean).join(', ')
export const ownerAddress = (o: Owner) => [o.street, o.city, [o.state, o.zip].filter(Boolean).join(' '), o.country === 'US' ? '' : o.country].filter(Boolean).join(', ')
/** The first part that still needs something, or null when the registry has all it asks for. */
export function missing(o: Owner): Part | null {
  if (!o.first.trim() || !o.last.trim()) return 'name'
  if (!o.street.trim() || !o.city.trim() || (o.country === 'US' && (!o.state.trim() || !o.zip.trim()))) return 'address'
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(o.email)) return 'email'
  return o.phone.replace(/\D/g, '').length >= 8 ? null : 'phone'
}
export const shown = (o: Owner, part: Part): string => ({ name: ownerName(o), address: ownerAddress(o), email: o.email, phone: formatPhone(o.phone) })[part]

export function OwnerDialog({ part, owner, note, onClose, onSave }: { part: Part | null; owner: Owner; note?: string; onClose: () => void; onSave: (o: Owner) => Promise<boolean> | boolean }) {
  const [now, setNow] = React.useState(owner)
  const [busy, setBusy] = React.useState(false)
  React.useEffect(() => {
    if (part) setNow(owner)
    // What is typed isn't thrown away when the page reads again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part])
  const p = PARTS[part ?? 'name']
  return (
    <Dialog open={!!part} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>{p.title}</DialogTitle>
          <DialogDescription>{note ?? 'The registry asks for it. It isn’t shown to the public.'}</DialogDescription>
        </DialogHeader>
        <form
          className="flex flex-wrap gap-3"
          onSubmit={(e) => {
            e.preventDefault()
            // The switch behind the dialog isn't part of this form.
            e.stopPropagation()
            setBusy(true)
            void Promise.resolve(onSave({ ...now, country: now.country.trim().toUpperCase() })).then((ok) => ok && onClose()).finally(() => setBusy(false))
          }}
        >
          {p.fields.map((f) => (
            <label key={f.key} className={f.half ? 'min-w-[140px] flex-1 text-[13px]' : 'w-full text-[13px]'}>
              <span className="mb-1 block text-muted-foreground">{f.label}{f.optional ? ' (if there is one)' : ''}</span>
              <Input value={now[f.key]} type={f.type ?? 'text'} autoComplete={f.auto} maxLength={f.key === 'country' ? 2 : 120} required={!f.optional && !((f.key === 'state' || f.key === 'zip') && now.country !== 'US')} onChange={(e) => setNow({ ...now, [f.key]: e.target.value })} />
            </label>
          ))}
          <Pill type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save'}</Pill>
        </form>
      </DialogContent>
    </Dialog>
  )
}
