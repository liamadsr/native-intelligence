'use client'

/** The photos for the website: add some, say what is on each. A photo stands beside a thing for sale only when its words name it. */
import * as React from 'react'
import { Plus, X } from 'lucide-react'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import type { SitePhotoView } from '@/lib/sites/view-types'
import { toast } from '@/lib/toast'
import { Pill } from './parts'

const URL = '/api/account/my-website/photos'
const said = async (res: Response | null, or: string) => ((await res?.json().catch(() => null)) as { error?: string } | null)?.error ?? or

export function PhotosDialog({ open, onOpenChange, onChanged }: { open: boolean; onOpenChange: (open: boolean) => void; onChanged: () => void }) {
  const [photos, setPhotos] = React.useState<SitePhotoView[] | null>(null)
  const [adding, setAdding] = React.useState(0)
  const file = React.useRef<HTMLInputElement>(null)
  const load = React.useCallback(async () => {
    const res = await fetch(URL).catch(() => null)
    if (!res?.ok) return void toast.error(await said(res, 'Your photos didn’t load.'))
    setPhotos(((await res.json()) as { photos: SitePhotoView[] }).photos)
  }, [])
  React.useEffect(() => {
    if (open) void load()
  }, [open, load])

  const add = async (files: File[]) => {
    setAdding(files.length)
    for (const f of files) {
      const body = new FormData()
      body.set('file', f)
      const res = await fetch(URL, { method: 'POST', body }).catch(() => null)
      if (!res?.ok) {
        toast.error(await said(res, 'The photo didn’t arrive. Try again.'))
        break
      }
      setAdding((n) => n - 1)
    }
    setAdding(0)
    await load()
    onChanged()
  }
  const remove = async (id: string) => {
    const res = await fetch(`${URL}/${id}`, { method: 'DELETE' }).catch(() => null)
    if (!res?.ok) return void toast.error(await said(res, 'The photo is still there. Try again.'))
    setPhotos((now) => now?.filter((p) => p.id !== id) ?? null)
    onChanged()
  }
  const note = async (id: string, words: string) => {
    const res = await fetch(`${URL}/${id}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ note: words }) }).catch(() => null)
    if (!res?.ok) toast.error(await said(res, 'That didn’t save. Try again.'))
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>Photos</DialogTitle>
          <DialogDescription>Say what’s on each one, and your agent puts it in the right place.</DialogDescription>
        </DialogHeader>
        {!!photos?.length && (
          <ul className="grid max-h-[50vh] grid-cols-2 gap-4 overflow-y-auto sm:grid-cols-3">
            {photos.map((p) => (
              <li key={p.id} className="group relative">
                <img src={`${URL}/${p.id}`} alt={p.note ?? 'Your photo'} className="aspect-[4/3] w-full rounded-xl object-cover" />
                <button type="button" aria-label="Take this photo off" onClick={() => void remove(p.id)} className="absolute right-1.5 top-1.5 grid size-7 place-items-center rounded-full bg-background/90 text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <X className="size-3.5" />
                </button>
                <Input
                  aria-label="What’s on it"
                  placeholder="What’s on it?"
                  defaultValue={p.note ?? ''}
                  maxLength={160}
                  className="mt-1.5 h-8 text-[13px]"
                  onBlur={(e) => e.target.value.trim() !== (p.note ?? '') && void note(p.id, e.target.value)}
                />
              </li>
            ))}
          </ul>
        )}
        <input
          ref={file}
          type="file"
          accept="image/*"
          multiple
          hidden
          onChange={(e) => {
            const files = [...(e.target.files ?? [])]
            e.target.value = ''
            if (files.length) void add(files)
          }}
        />
        <Pill variant="secondary" className="self-start" disabled={adding > 0} onClick={() => file.current?.click()}>
          <Plus />
          {adding > 0 ? `Adding ${adding}…` : 'Add photos'}
        </Pill>
      </DialogContent>
    </Dialog>
  )
}
