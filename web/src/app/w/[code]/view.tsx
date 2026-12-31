'use client'

/** /w/<code> on a phone: the photos so far and a place for more, and the website once it is written. The yes is given in the texts or in the app, never here. */
import * as React from 'react'
import { Plus } from 'lucide-react'
import { OldChoices } from '@/components/my-website/bring'
import type { OldAction, OldFoundView } from '@/lib/sites/old/types'
import { PagePicker, Pill } from '@/components/my-website/parts'
import { SiteFrame, useSitePage } from '@/components/my-website/site-frame'

type Old = { found: OldFoundView; host: string }
type Props = { state: 'gone' } | { state: 'choose'; code: string; old: Old } | { state: 'ready' | 'photos'; code: string; name: string | null; photos: string[] }

export function SiteLinkView(props: Props) {
  return (
    <main className="mx-auto flex min-h-dvh w-full max-w-[560px] flex-col gap-5 bg-background px-4 py-8 text-foreground">
      {props.state === 'gone' ? (
        <div className="m-auto text-center">
          <h1 className="text-lg font-semibold">This link has ended</h1>
          <p className="mt-1 text-sm text-muted-foreground">Ask your agent for a new one.</p>
        </div>
      ) : props.state === 'choose' ? (
        <Choose {...props} />
      ) : (
        <Open {...props} />
      )}
    </main>
  )
}

/** What comes over from their old website, and the one yes that makes the new one. Nothing goes online here. */
function Choose({ code, old: first }: { code: string; old: Old }) {
  const [old, setOld] = React.useState(first)
  const [done, setDone] = React.useState<'make' | 'aside' | null>(null)
  const [busy, setBusy] = React.useState(false)
  const [wrong, setWrong] = React.useState<string | null>(null)
  const act = async (action: OldAction): Promise<boolean> => {
    setWrong(null)
    const res = await fetch(`/api/w/${code}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(action) }).catch(() => null)
    const json = (await res?.json().catch(() => null)) as { found?: OldFoundView | null; error?: string } | null
    if (!res?.ok) {
      setWrong(json?.error ?? 'That didn’t work. Try again.')
      return false
    }
    if (json?.found) setOld((now) => ({ ...now, found: json.found! }))
    return true
  }
  const end = async (what: 'make' | 'aside') => {
    setBusy(true)
    if (await act({ do: what })) setDone(what)
    setBusy(false)
  }
  if (done)
    return (
      <div className="m-auto text-center">
        <h1 className="font-heading text-[28px] font-light leading-9">{done === 'make' ? 'Your new website is being made' : 'Nothing was made'}</h1>
        <p className="mt-2 text-sm leading-[22px] text-muted-foreground">{done === 'make' ? 'It takes about a minute. Your agent tells you when it’s ready to look at.' : 'Your old website stays as it is.'}</p>
      </div>
    )
  return (
    <>
      <header>
        <h1 className="font-heading text-[28px] font-light leading-9">What comes over</h1>
        <p className="text-sm leading-[22px] text-muted-foreground">From <span className="break-all">{old.host}</span>. Take out what you don’t want.</p>
      </header>
      <OldChoices old={old} act={act} canChange compact photo={(id) => `/api/w/${code}/photos/${id}?of=${old.host}`} />
      <div className="sticky bottom-0 -mx-4 mt-auto border-t border-foreground/[0.08] bg-background px-4 pb-4 pt-3">
        <h2 className="pb-2.5 text-base font-medium">Make a new website from this?</h2>
        {wrong && <p role="alert" className="pb-2 text-sm text-destructive">{wrong}</p>}
        <div className="flex gap-2">
          <Pill className="h-11 flex-1" disabled={busy} onClick={() => void end('make')}>Make it</Pill>
          <Pill variant="secondary" className="h-11 flex-1" disabled={busy} onClick={() => void end('aside')}>Not now</Pill>
        </div>
      </div>
    </>
  )
}

function Open({ state, code, name, photos: first }: Extract<Props, { photos: string[] }>) {
  const [photos, setPhotos] = React.useState(first)
  const [adding, setAdding] = React.useState(0)
  const [wrong, setWrong] = React.useState<string | null>(null)
  const [slug, setSlug] = React.useState('')
  const file = React.useRef<HTMLInputElement>(null)
  const { page, failed, retry } = useSitePage(state === 'ready' ? `/api/w/${code}?page=${encodeURIComponent(slug)}` : null)
  const add = async (files: File[]) => {
    setWrong(null)
    setAdding(files.length)
    for (const f of files) {
      const body = new FormData()
      body.set('file', f)
      const res = await fetch(`/api/w/${code}`, { method: 'POST', body }).catch(() => null)
      const json = (await res?.json().catch(() => null)) as { photo?: { id: string }; error?: string } | null
      if (!res?.ok || !json?.photo) {
        setWrong(json?.error ?? 'The photo didn’t arrive. Try again.')
        break
      }
      const { id } = json.photo
      setPhotos((now) => [...now, id])
      setAdding((n) => n - 1)
    }
    setAdding(0)
  }
  return (
    <>
      <header>
        <h1 className="font-heading text-[28px] font-light leading-9">{name ?? 'Your website'}</h1>
        <p className="text-sm leading-[22px] text-muted-foreground">{state === 'ready' ? 'Only people with this link can see it. To change something or put it online, answer in the texts.' : 'Add a few photos for your website, then go back to the texts.'}</p>
      </header>
      <section aria-label="Photos" className="flex flex-col gap-3">
        {!!photos.length && (
          <ul className="grid grid-cols-3 gap-2">
            {photos.map((id) => (
              <li key={id}>
                <img src={`/api/w/${code}/photos/${id}`} alt="Your photo" className="aspect-[4/3] w-full rounded-xl object-cover" />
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
        <Pill variant={state === 'photos' ? 'default' : 'secondary'} className="h-11 self-start px-5" disabled={adding > 0} onClick={() => file.current?.click()}>
          <Plus />
          {adding > 0 ? `Adding ${adding}…` : 'Add photos'}
        </Pill>
        {wrong && <p role="alert" className="text-sm text-destructive">{wrong}</p>}
      </section>
      {state === 'ready' && (
        <section aria-label="Your website" className="flex flex-col gap-2.5">
          {page && page.pages.length > 1 && <PagePicker pages={page.pages} value={slug} onChange={setSlug} />}
          {page && <SiteFrame html={page.html} screen="phone" title="Your website" onPage={setSlug} />}
          {failed && (
            <p className="flex items-center gap-3 text-sm text-muted-foreground">
              The page didn’t load. <Pill size="sm" variant="secondary" onClick={retry}>Try again</Pill>
            </p>
          )}
        </section>
      )}
    </>
  )
}
