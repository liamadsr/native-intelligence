'use client'

/**
 * Eight kinds of business, one tab each (./shops.ts): a visitor picks the one
 * closest to theirs and sees the app with that kind of work in it.
 *
 * THE PICTURE IS THE APP ON A DESKTOP, AT EVERY WIDTH (components/demo). On a
 * phone it stays that wide window, cut by the edge of the screen and swiped
 * sideways, and opens on the busy part. It never becomes a phone layout.
 *
 * NOTHING MOVES WHEN A TAB IS PICKED. All eight texts stand in the same
 * place, only the picked one visible, so the tallest sets the height; every
 * picture has the same shape.
 *
 * ONLY THE PICKED PICTURE LOADS. Another tab's is fetched when the pointer or
 * the focus reaches it. Each business is its own workspace, so each gets a
 * frame of its own (`key`) rather than one frame changing screens.
 *
 * `#shops-gym` and the like lead here with that tab open: the address is the
 * tab's own id, so the browser scrolls to it, and this opens it.
 */
import { clsx } from 'clsx'
import { Check } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { AppScreen } from '@/components/demo/app-screen'
import { demoPoster } from '@/components/demo/demo-frame'
import { SHOPS, type Shop } from './shops'

const tabId = (shop: Shop) => `shops-${shop.key}`
const PANEL = 'shops-panel'

/** Fetches a business's picture, in the page's theme, before its tab is picked. */
function fetchPicture(shop: Shop) {
  new Image().src = demoPoster(shop.screen, document.documentElement.classList.contains('dark') ? 'dark' : 'light')
}

/** Eight texts in one place, the picked one visible: the place is as tall as the tallest. */
function Stack({ picked, className, children }: { picked: number; className?: string; children: (shop: Shop) => React.ReactNode }) {
  return (
    <div className={clsx('grid text-left', className)}>
      {SHOPS.map((shop, i) => (
        <div key={shop.key} className={clsx('[grid-area:1/1]', i !== picked && 'invisible')}>
          {children(shop)}
        </div>
      ))}
    </div>
  )
}

export function ShopTabs() {
  const [picked, setPicked] = useState(0)
  const tabs = useRef<(HTMLButtonElement | null)[]>([])
  const view = useRef<HTMLDivElement>(null)
  const shop = SHOPS[picked]

  useEffect(() => {
    const open = () => {
      const at = SHOPS.findIndex((one) => `#${tabId(one)}` === window.location.hash)
      if (at !== -1) setPicked(at)
    }
    open()
    window.addEventListener('hashchange', open)
    return () => window.removeEventListener('hashchange', open)
  }, [])

  // Where the picture is wider than its place, it opens on its busy part, and the picked tab is in sight.
  useEffect(() => {
    const box = view.current
    if (box) box.scrollLeft = box.scrollWidth * SHOPS[picked].from
    const tab = tabs.current[picked]
    const row = tab?.parentElement
    if (tab && row) row.scrollTo({ left: tab.offsetLeft - (row.clientWidth - tab.offsetWidth) / 2 })
  }, [picked])

  const onKeyDown = (event: React.KeyboardEvent) => {
    const to = { ArrowRight: picked + 1, ArrowLeft: picked - 1, Home: 0, End: SHOPS.length - 1 }[event.key]
    if (to === undefined || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return
    event.preventDefault()
    const at = (to + SHOPS.length) % SHOPS.length
    setPicked(at)
    tabs.current[at]?.focus({ preventScroll: true })
  }

  return (
    <div className="@container mx-auto mt-10 max-w-[908px] sm:mt-[52px]">
      <div
        role="tablist"
        aria-label="Kinds of business"
        onKeyDown={onKeyDown}
        className="relative -mx-6 flex gap-2 overflow-x-auto px-6 py-1 [scrollbar-width:none] @min-[680px]:mx-0 @min-[680px]:gap-1 @min-[680px]:rounded-[20px] @min-[680px]:bg-foreground/[0.04] @min-[680px]:p-[5px] [&::-webkit-scrollbar]:hidden"
      >
        {SHOPS.map((one, i) => (
          <button
            key={one.key}
            ref={(element) => {
              tabs.current[i] = element
            }}
            id={tabId(one)}
            type="button"
            role="tab"
            aria-selected={i === picked}
            aria-controls={PANEL}
            tabIndex={i === picked ? 0 : -1}
            onClick={() => setPicked(i)}
            onPointerEnter={() => fetchPicture(one)}
            onFocus={() => fetchPicture(one)}
            className={clsx(
              'flex h-10 shrink-0 scroll-mt-56 items-center justify-center gap-[7px] rounded-full px-[15px] text-sm font-medium whitespace-nowrap transition-colors',
              '@min-[680px]:h-[74px] @min-[680px]:min-w-0 @min-[680px]:flex-1 @min-[680px]:flex-col @min-[680px]:rounded-2xl @min-[680px]:px-0 @min-[680px]:text-[13.5px]/[18px]',
              i === picked
                ? 'bg-primary text-primary-foreground @min-[680px]:bg-background @min-[680px]:text-foreground @min-[680px]:shadow-[0_1px_4px_rgb(0_0_0/.12)] dark:@min-[680px]:bg-[#2a2a2a]'
                : 'bg-foreground/[0.04] text-muted-foreground hover:text-foreground @min-[680px]:bg-transparent'
            )}
          >
            <one.icon aria-hidden className="h-4 w-4 @min-[680px]:h-[22px] @min-[680px]:w-[22px]" strokeWidth={1.5} />
            {one.kind}
          </button>
        ))}
      </div>

      <div
        id={PANEL}
        role="tabpanel"
        aria-labelledby={tabId(shop)}
        className="mt-6 grid @min-[680px]:mt-10 @min-[680px]:grid-cols-[minmax(0,1fr)_minmax(0,.76fr)] @min-[680px]:gap-x-10 @min-[860px]:gap-x-12"
      >
        <Stack picked={picked}>
          {(one) => (
            <>
              <p className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
                <one.icon aria-hidden className="h-4 w-4" strokeWidth={1.75} />
                {one.name}
              </p>
              <h3 className="mt-2 font-heading text-[27px]/8 font-light tracking-[-0.02em] text-foreground text-balance @min-[680px]:mt-2.5 @min-[680px]:text-[34px]/[39px]">{one.title}</h3>
              <p className="mt-3 text-base/6 text-muted-foreground text-pretty @min-[680px]:text-[17px]/[26px]">{one.line}</p>
            </>
          )}
        </Stack>

        {/* On a phone the points follow the picture. */}
        <Stack picked={picked} className="order-last mt-6 @min-[680px]:order-none @min-[680px]:mt-0 @min-[680px]:border-l @min-[680px]:border-border @min-[680px]:pl-6">
          {(one) => (
            <ul className="grid gap-2.5 text-[15px]/[22px] text-foreground @min-[680px]:gap-[13px]">
              {one.points.map((point) => (
                <li key={point} className="flex gap-2.5">
                  <Check aria-hidden className="mt-1 h-[15px] w-[15px] shrink-0 text-[#2563eb] dark:text-[#60a5fa]" />
                  {point}
                </li>
              ))}
            </ul>
          )}
        </Stack>

        <div
          ref={view}
          tabIndex={-1}
          className="-mx-6 mt-6 overflow-x-auto overscroll-x-contain px-6 -mb-10 pb-10 [scrollbar-width:none] @min-[680px]:col-span-2 @min-[680px]:mx-0 @min-[680px]:mt-[30px] @min-[680px]:overflow-visible @min-[680px]:px-0 @min-[680px]:pb-0 @min-[680px]:mb-0 [&::-webkit-scrollbar]:hidden"
        >
          <div className="w-[708px] @min-[680px]:w-full">
            <AppScreen key={shop.key} screen={shop.screen} className="shadow-[0_12px_28px_rgb(0_0_0/.13)] @min-[680px]:shadow-[0_24px_60px_rgb(0_0_0/.13)]" />
          </div>
        </div>
      </div>
    </div>
  )
}
