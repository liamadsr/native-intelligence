'use client'

/**
 * A page of the website as visitors get it, at a computer's or a phone's
 * width, drawn as wide as the room it has. The page is the renderer's own
 * HTML (lib/sites/render.ts) in a frame that can run nothing: `sandbox` has
 * no scripts, no forms and no way out. A press on a link to another page of
 * the site shows that page; any other link does nothing here.
 */
import * as React from 'react'
import { cn } from '@/lib/utils'

export type Screen = 'computer' | 'phone'
const WIDTH: Record<Screen, number> = { computer: 1232, phone: 390 }

export function useSitePage(url: string | null) {
  const [at, setAt] = React.useState<{ url: string; html: string; pages: Array<{ slug: string; title: string }> } | null>(null)
  const [failed, setFailed] = React.useState(false)
  const [again, setAgain] = React.useState(0)
  React.useEffect(() => {
    if (!url) return
    let gone = false
    setFailed(false)
    void fetch(url)
      .then(async (res) => (res.ok ? ((await res.json()) as { html: string; pages: Array<{ slug: string; title: string }> }) : null))
      .catch(() => null)
      .then((page) => {
        if (gone) return
        if (page) setAt({ url, ...page })
        else setFailed(true)
      })
    return () => {
      gone = true
    }
  }, [url, again])
  // The page before stays until the next is here.
  return { page: at, failed, retry: () => setAgain((n) => n + 1) }
}

export function SiteFrame({ html, screen, title, onPage, className }: { html: string; screen: Screen; title: string; onPage?: (slug: string) => void; className?: string }) {
  const box = React.useRef<HTMLDivElement>(null)
  const frame = React.useRef<HTMLIFrameElement>(null)
  const [room, setRoom] = React.useState(0)
  const [height, setHeight] = React.useState(800)
  React.useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const measure = () => setRoom(el.clientWidth)
    measure()
    const watch = new ResizeObserver(measure)
    watch.observe(el)
    return () => watch.disconnect()
  }, [])

  const watching = React.useRef<ResizeObserver | null>(null)
  React.useEffect(() => () => watching.current?.disconnect(), [])
  const go = React.useRef(onPage)
  React.useEffect(() => {
    go.current = onPage
  })
  const onLoad = () => {
    const doc = frame.current?.contentDocument
    if (!doc?.body) return
    const measure = () => doc.body && setHeight(Math.max(200, Math.ceil(doc.body.getBoundingClientRect().height)))
    measure()
    watching.current?.disconnect()
    watching.current = new ResizeObserver(measure)
    watching.current.observe(doc.body)
    doc.addEventListener('click', (e) => {
      const link = (e.target as Element | null)?.closest?.('a')
      if (!link) return
      const href = link.getAttribute('href') ?? ''
      const [page, id] = href.startsWith('#page:') ? href.slice(6).split('#') : [null, href.startsWith('#') ? href.slice(1) : null]
      e.preventDefault()
      if (page !== null) go.current?.(page)
      if (id) doc.getElementById(id)?.scrollIntoView({ block: 'start', behavior: 'smooth' })
    })
  }

  const width = WIDTH[screen]
  const shown = screen === 'phone' ? Math.min(room, 390) : room
  const scale = shown ? shown / width : 1
  return (
    <div ref={box} data-site-frame={screen} className={cn('w-full', className)}>
      <div className="relative mx-auto overflow-hidden rounded-2xl border border-foreground/[0.1] bg-white" style={{ width: shown || '100%', height: height * scale }}>
        <iframe
          ref={frame}
          title={title}
          srcDoc={html}
          sandbox="allow-same-origin"
          onLoad={onLoad}
          scrolling="no"
          className="absolute left-0 top-0 origin-top-left border-0"
          style={{ width, height, transform: `scale(${scale})`, visibility: room ? 'visible' : 'hidden' }}
        />
      </div>
    </div>
  )
}

/** Where the page will be, while the first one is made. */
export function SiteSkeleton({ name }: { name: string }) {
  const bar = 'rounded-full bg-[#ece6d8]'
  return (
    <div aria-hidden data-site-skeleton="" className="flex w-full flex-col gap-8 overflow-hidden rounded-2xl border border-foreground/[0.1] bg-[#fdf9f2] px-[4%] pb-12 pt-5">
      <p className="truncate font-heading text-[17px] text-[#22452f]">{name}</p>
      <div className="flex animate-pulse flex-col gap-8 motion-reduce:animate-none">
        <div className="flex items-center gap-6">
          <div className="flex flex-1 flex-col gap-3">
            <div className={cn(bar, 'h-9 w-[90%]')} />
            <div className={cn(bar, 'h-9 w-[70%]')} />
            <div className={cn(bar, 'mt-2 h-3 w-[80%]')} />
            <div className={cn(bar, 'mt-3 h-9 w-28')} />
          </div>
          <div className="aspect-[7/5] w-[45%] rounded-2xl bg-[#ece6d8]" />
        </div>
        <div className="grid grid-cols-3 gap-4">
          {[0, 1, 2].map((i) => (
            <div key={i}>
              <div className="aspect-[2/1] rounded-xl bg-[#ece6d8]" />
              <div className={cn(bar, 'mt-3 h-3 w-[60%]')} />
            </div>
          ))}
        </div>
        <div className={cn(bar, 'h-6 w-40')} />
        <div className="grid grid-cols-2 gap-4">
          <div className="h-28 rounded-2xl bg-[#ece6d8]" />
          <div className="h-28 rounded-2xl bg-[#ece6d8]" />
        </div>
      </div>
    </div>
  )
}
