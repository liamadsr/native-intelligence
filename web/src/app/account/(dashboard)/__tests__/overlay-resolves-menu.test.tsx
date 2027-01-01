// @vitest-environment jsdom
/**
 * Every page of the settings menu opens in the settings overlay.
 *
 * Snippets and Import were in the menu but not among the overlay's pages, and
 * the overlay showed Preferences for a page it didn't know: clicking them
 * opened Preferences. The same happened with each settings page added before.
 * Now the menu's type only takes pages the overlay has, an unknown page says
 * so, and these cases come from the menu and from the page files themselves,
 * so a new page is covered without touching this file.
 */
import { readdirSync } from 'node:fs'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createRoot, type Root } from 'react-dom/client'
import { act, createElement as h, isValidElement } from 'react'

;(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const push = vi.fn()
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }), usePathname: () => '/account' }))
vi.mock('@/lib/navigation-events', () => ({ onOpenAppPage: () => () => {}, onOAuthCallback: () => () => {}, onSoftNavigate: () => () => {} }))
vi.mock('@/lib/toast', () => ({ toast: { success: vi.fn(), error: vi.fn() } }))
vi.mock('@/components/desktop-titlebar', () => ({ useIsDesktop: () => false }))
vi.mock('@/hooks/use-meeting-agent-on', () => ({ useMeetingAgentOn: () => false }))
vi.mock('@/components/agent-orb/agent-orb', () => ({ AgentOrb: () => null }))
vi.mock('../../settings/settings-area-page', async () => {
  const { useContext } = await import('react')
  const { SettingsShellContext } = await import('../../settings/settings-context')
  const { SettingsAnchor } = await import('../../settings/settings-parts')
  return {
    SettingsAreaPage: ({ id }: { id: string }) => {
      const area = useContext(SettingsShellContext)!.areas.find((a) => a.id === id)!
      return <div>AREA_{id}{area.pages.map((p) => <SettingsAnchor key={p.href} href={p.href}>{p.label}</SettingsAnchor>)}</div>
    },
  }
})
vi.mock('../../settings/workspace/workspace-settings-view', () => ({ WorkspaceSettingsView: ({ part }: { part: string }) => <div>WORKSPACE_{part}</div> }))
vi.mock('../../settings/preferences-view', () => ({ PreferencesView: () => <div>PREFERENCES_VIEW</div> }))
vi.mock('../../settings/snippets/snippets-settings-view', () => ({ SnippetsSettingsView: () => <div>SNIPPETS_VIEW</div> }))
vi.mock('../../settings/import/import-settings-view', () => ({ ImportSettingsView: () => <div>IMPORT_VIEW</div> }))
vi.mock('../../settings/models/models-view', () => ({ ModelsView: () => <div>MODELS_VIEW</div> }))

import { settingsAreas, type SettingsHref } from '../../settings/settings-areas'
import { SettingsOverlayProvider, movedSettingsPage, resolveView, useSettingsOverlay } from '../settings-overlay'

const subPathOf = (href: string) => href.replace(/^\/account\/settings\/?/, '')
const typeOf = (node: React.ReactNode) => (isValidElement(node) ? node.type : null)
const YOU = typeOf(resolveView(''))

const areas = settingsAreas('Robin')
const menu = [...areas.map((a) => ({ label: a.label, href: a.href })), ...areas.flatMap((a) => a.pages.map((p) => ({ label: p.label, href: p.href })))]

/** settings/**\/page.tsx as sub-paths; a dynamic page ([id]) has its cases in overlay-resolves-catalog. */
const SETTINGS_DIR = path.join(process.cwd(), 'src/app/account/settings')
const pageFiles = readdirSync(SETTINGS_DIR, { recursive: true, encoding: 'utf8' })
  .filter((f) => path.basename(f) === 'page.tsx')
  .map((f) => path.dirname(f).split(path.sep).join('/'))
  .map((d) => (d === '.' ? '' : d))
  .filter((d) => !d.includes('['))

// Checked by `npm run typecheck`: the menu refuses a page the overlay doesn't have.
// @ts-expect-error '/account/settings/not-registered' is not in settingsPages
export const REFUSED: SettingsHref = '/account/settings/not-registered'

describe('every settings page opens in the overlay', () => {
  it('has a menu and page files to go through', () => {
    expect(menu.length).toBeGreaterThan(25)
    expect(pageFiles).toEqual(expect.arrayContaining(['', 'snippets', 'import']))
    expect(YOU).not.toBeNull()
  })

  it.each(menu.map((i) => [i.label, subPathOf(i.href)]))('menu item %s opens its own page', (label, subPath) => {
    const type = typeOf(resolveView(subPath))
    expect(type, `add '${subPath}' to settingsPages in settings-overlay.tsx`).not.toBeNull()
    if (label !== 'You') expect(type).not.toBe(YOU)
  })

  it.each(pageFiles.map((p) => [p]))('settings/%s has a page in the overlay, or moved to a page of its own', (subPath) => {
    if (movedSettingsPage(subPath)) return
    expect(typeOf(resolveView(subPath)), `add '${subPath}' to settingsPages in settings-overlay.tsx`).not.toBeNull()
  })
})

describe('in the overlay itself, with the real menu', () => {
  let api: ReturnType<typeof useSettingsOverlay> | null = null
  function Probe() {
    api = useSettingsOverlay()
    return null
  }
  let container: HTMLDivElement
  let root: Root
  const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)) })
  const text = () => document.body.textContent ?? ''

  beforeEach(async () => {
    push.mockClear()
    container = document.createElement('div')
    document.body.appendChild(container)
    root = createRoot(container)
    await act(async () => root.render(h(SettingsOverlayProvider, null, h(Probe))))
  })
  afterEach(() => {
    act(() => root.unmount())
    container.remove()
  })

  it.each([['Snippets', 'SNIPPETS_VIEW'], ['Import', 'IMPORT_VIEW']])('clicking %s shows it', async (label, view) => {
    act(() => api!.openSettings(label === 'Import' ? 'apps' : undefined))
    await settle()
    expect(text()).toContain(label === 'Import' ? 'AREA_apps' : 'AREA_you')
    const link = [...document.querySelectorAll('a')].find((a) => a.textContent === label) as HTMLElement
    act(() => link.click())
    await settle()
    expect(text()).toContain(view)
    expect(text()).not.toContain('AREA_')
  })

  it('a link with a query opens its page', async () => {
    act(() => api!.openSettings('models?tab=engines'))
    await settle()
    expect(text()).toContain('MODELS_VIEW')
  })

  it.each([['workspace', 'general'], ['workspace#features', 'features'], ['features', 'features'], ['people', 'people']])('%s opens the workspace’s %s', async (path, part) => {
    act(() => api!.openSettings(path))
    await settle()
    expect(text()).toContain(`WORKSPACE_${part}`)
  })

  it('Preferences is a page of its own now', async () => {
    act(() => api!.openSettings('preferences'))
    await settle()
    expect(text()).toContain('PREFERENCES_VIEW')
  })

  it.each(['not-registered', 'constructor'])('an unknown page (%s) says so instead of showing another page', async (subPath) => {
    act(() => api!.openSettings(subPath))
    await settle()
    expect(text()).not.toContain('AREA_')
    const notice = document.querySelector('[data-settings-unknown]')!
    act(() => notice.querySelector('button')!.click())
    expect(push).toHaveBeenCalledWith(`/account/settings/${subPath}`)
    expect(api!.isOpen).toBe(false)
  })
})
