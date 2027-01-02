'use client'

/** Write to the visitor: words that grow with the field, and photos while they are there. */
import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { ArrowUp, Plus, X } from 'lucide-react'
import { LIMITS, type Photo } from '@/lib/site-chat/types'
import { cn } from '@/lib/utils'
import { sendPhoto } from './use-site-chats'

/** What was being written in each chat, kept while the window lives. */
const drafts = new Map<string, string>()

export function Composer({ id, field, hint, photosToo, disabled, onTyping, onSend }: {
  id: string
  field: string
  hint: string
  /** An email carries words alone. */
  photosToo: boolean
  disabled: boolean
  onTyping: () => void
  onSend: (text: string, photos: Photo[]) => void
}) {
  const [text, setText] = useState(() => drafts.get(id) ?? '')
  const [photos, setPhotos] = useState<Array<Photo & { see: string }>>([])
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const area = useRef<HTMLTextAreaElement>(null)
  const file = useRef<HTMLInputElement>(null)
  const said = useRef(0)
  useEffect(() => {
    const el = area.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`
  }, [text])
  const made = useRef<string[]>([])
  useEffect(() => () => made.current.forEach((u) => URL.revokeObjectURL(u)), [])

  const write = (v: string) => {
    setText(v)
    if (v) drafts.set(id, v)
    else drafts.delete(id)
    if (v.trim() && Date.now() - said.current > 3000) {
      said.current = Date.now()
      onTyping()
    }
  }
  const kept = photosToo ? photos : []
  const ready = !disabled && !busy && (!!text.trim() || kept.length > 0)
  const send = () => {
    if (!ready) return
    onSend(text.trim(), kept.map(({ path, width, height }) => ({ path, width, height })))
    write('')
    setPhotos([])
    area.current?.focus()
  }
  const onKey = (e: KeyboardEvent) => {
    if (e.key !== 'Enter' || e.shiftKey || e.nativeEvent.isComposing) return
    e.preventDefault()
    send()
  }
  const add = async (files: FileList | null) => {
    const picked = [...(files ?? [])].slice(0, LIMITS.photos - photos.length)
    if (!picked.length) return
    setBusy(true)
    setProblem(null)
    for (const f of picked) {
      const out = await sendPhoto(id, f)
      if (!out.ok) {
        setProblem(out.words)
        break
      }
      const see = URL.createObjectURL(f)
      made.current.push(see)
      setPhotos((now) => [...now, { ...out.photo, see }])
    }
    setBusy(false)
    if (file.current) file.current.value = ''
  }
  return (
    <div data-site-chat-composer="">
      {kept.length > 0 && (
        <ul className="mb-2 flex gap-2 pl-4">
          {kept.map((p, i) => (
            <li key={p.path} className="relative">
              <img src={p.see} alt={`Photo ${i + 1} to send`} className="size-14 rounded-xl object-cover" />
              <button type="button" aria-label={`Take photo ${i + 1} out`} onClick={() => setPhotos((now) => now.filter((x) => x !== p))} className="absolute -right-1.5 -top-1.5 flex size-5 items-center justify-center rounded-full bg-foreground text-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                <X className="size-3" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          send()
        }}
        className="flex items-end gap-1 rounded-[28px] border border-border bg-foreground/[0.03] p-[9px] focus-within:border-foreground/25"
      >
        {photosToo && (
          <>
            <input ref={file} type="file" accept="image/*" multiple hidden onChange={(e) => void add(e.target.files)} />
            <button type="button" aria-label="Add a photo" title="Add a photo" disabled={disabled || busy || photos.length >= LIMITS.photos} onClick={() => file.current?.click()} className="flex size-9 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50">
              <Plus className="size-5" strokeWidth={1.75} />
            </button>
          </>
        )}
        <textarea ref={area} rows={1} aria-label={field} placeholder={field} value={text} maxLength={4000} disabled={disabled} onChange={(e) => write(e.target.value)} onKeyDown={onKey} className={cn('ph-no-capture min-h-9 min-w-0 flex-1 resize-none bg-transparent py-1.5 text-base leading-6 outline-none placeholder:text-muted-foreground', !photosToo && 'pl-3')} />
        <button type="submit" aria-label="Send" disabled={!ready} className="flex size-9 shrink-0 items-center justify-center rounded-full bg-foreground text-background transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background disabled:opacity-40">
          <ArrowUp className="size-4" />
        </button>
      </form>
      <p className="mt-2 pl-4 text-[12.5px] leading-[18px] text-muted-foreground" role={problem ? 'alert' : undefined}>
        {problem ?? hint}
      </p>
    </div>
  )
}
