'use client'

/**
 * What every settings page is made of (the master design file, "Settings by
 * itself"; the look is styles/settings.css): `SettingsPage` is the way back,
 * the title, one line and the page's main action; `SettingsGroup` a small
 * name and one white card; `SettingsRow` a setting with its control at the
 * right; `SettingsLink` a row that opens another page.
 */
import { useContext, type ComponentProps, type MouseEvent, type ReactNode } from 'react'
import Link from 'next/link'
import { ChevronLeft, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { SettingsShellContext, useSettingsNavigate } from './settings-context'

/** A link to a settings page: inside the overlay while it is open, else the page's own address. */
export function SettingsAnchor({ href, onClick, ...rest }: Omit<ComponentProps<typeof Link>, 'href'> & { href: string }) {
  const navigate = useSettingsNavigate()
  return (
    <Link
      href={href}
      onClick={(e: MouseEvent<HTMLAnchorElement>) => {
        onClick?.(e)
        // A new tab or window stays the browser's.
        if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
        e.preventDefault()
        navigate(href)
      }}
      {...rest}
    />
  )
}

/** Where a page goes back to: a connector to Connectors, a page to its group, Feedback to the group it was opened from. */
function useBack(): { href: string; label: string } | null {
  const ctx = useContext(SettingsShellContext)
  if (!ctx) return null
  const { place, lastArea } = ctx
  if (place?.below && place.page) return { href: place.page.href, label: place.page.label }
  const area = place?.area ?? lastArea ?? ctx.areas[0]
  return area ? { href: area.href, label: area.label } : null
}

export function SettingsPage({
  title,
  line,
  action,
  back,
  onBack,
  wide = false,
  mark,
  children,
}: {
  title: ReactNode
  /** One line on what the page is for. */
  line?: ReactNode
  /** The page's main action, beside the title. */
  action?: ReactNode
  /** Instead of the page's own place: a step inside a page (an import's) goes back to the page. */
  back?: { href?: string; label: string }
  onBack?: () => void
  /** 880px instead of 660: lists of models, plans, an import's check. */
  wide?: boolean
  /** A connector's logo, before the title. */
  mark?: ReactNode
  children?: ReactNode
}) {
  const own = useBack()
  const to = back ?? own
  const inner = to && (
    <>
      <ChevronLeft aria-hidden />
      {to.label}
    </>
  )
  return (
    <div className={cn('st-col', wide && 'is-wide')} data-settings-page="">
      {to && (onBack || !to.href ? (
        <button type="button" className="st-back" onClick={onBack}>{inner}</button>
      ) : (
        <SettingsAnchor className="st-back" href={to.href}>{inner}</SettingsAnchor>
      ))}
      <div className="st-title">
        <div className="st-name">
          {mark}
          <h1 className="st-h1">{title}</h1>
        </div>
        {action && <div className="st-act">{action}</div>}
      </div>
      {line && <p className="st-intro">{line}</p>}
      <div className="st-body">{children}</div>
    </div>
  )
}

export function SettingsGroup({
  title,
  line,
  action,
  id,
  bare = false,
  className,
  children,
}: {
  title?: ReactNode
  line?: ReactNode
  /** At the right of the name. */
  action?: ReactNode
  id?: string
  /** Without the card: for something that is its own (a grid of cards). */
  bare?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <section className={cn('st-sec', className)} id={id} aria-label={typeof title === 'string' ? title : undefined}>
      {(title || line || action) && (
        <div className="st-sh">
          <div>
            {title && <h2>{title}</h2>}
            {line && <p>{line}</p>}
          </div>
          {action}
        </div>
      )}
      {bare ? children : <div className="st-rows">{children}</div>}
    </section>
  )
}

export function SettingsRow({
  label,
  hint,
  icon,
  labelFor,
  top = false,
  className,
  children,
}: {
  label: ReactNode
  hint?: ReactNode
  /** A picture or logo at the left. */
  icon?: ReactNode
  /** The control's id, when the name should press it. */
  labelFor?: string
  /** A tall control: the words stay at the top. */
  top?: boolean
  className?: string
  /** The control, at the right. */
  children?: ReactNode
}) {
  return (
    <div className={cn('st-row', top && 'is-top', className)}>
      {icon}
      <div className="st-t">
        {labelFor ? <label className="st-l" htmlFor={labelFor}>{label}</label> : <div className="st-l">{label}</div>}
        {hint && <div className="st-hint">{hint}</div>}
      </div>
      {children && <div className="st-c">{children}</div>}
    </div>
  )
}

export function SettingsLink({
  href,
  label,
  small,
  icon,
  value,
  needsYou = false,
}: {
  href: string
  label: string
  small?: string
  icon?: ReactNode
  /** What it is set to now. Empty until it is known. */
  value?: string | null
  /** The person has to do something there: the value in amber. */
  needsYou?: boolean
}) {
  return (
    <SettingsAnchor href={href} className="st-into">
      {icon}
      <span className="n">
        {label}
        {small && <small>{small}</small>}
      </span>
      {value ? <span className={cn('v', needsYou && 'is-you')}>{value}</span> : null}
      <ChevronRight aria-hidden />
    </SettingsAnchor>
  )
}
