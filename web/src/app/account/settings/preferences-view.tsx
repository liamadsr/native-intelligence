'use client'

import { useCallback, useEffect, useState, useRef } from 'react'
import { ThinkingOrb } from 'thinking-orbs'
import { Moon, Sun, Check, Upload, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { Switch } from '@/components/ui/switch'
import { SettingsSelect, type SettingsSelectOption } from '@/components/settings/settings-select'
import { isDesktopApp } from '@/lib/platform'
import { useDesktopOS } from '@/components/desktop-titlebar'
import { tauriBridge } from '@/lib/tauri-bridge'
import { setSoundEffectsEnabled, useSoundEffectsEnabled } from '@/lib/sounds/settings'
import { playSound, unlockSounds } from '@/lib/sounds/engine'
import { isSoundQuiet } from '@/lib/sounds/quiet'
import {
  themes,
  getStoredThemeId,
  applyThemeVariables,
  THEME_STORAGE_KEY,
  type ThemeDefinition,
} from '@/lib/themes'
import {
  availableBackgrounds,
  getStoredBackgroundId,
  applyBackground,
  showStoredBackground,
  reconcileCustomBackground,
  CUSTOM_BACKGROUND_ID,
  DEFAULT_BACKGROUND_ID,
  isGlassBackground,
  type BackgroundDefinition,
} from '@/lib/app-background'
import {
  getGlassOpacity,
  setGlassOpacity,
  DEFAULT_GLASS_OPACITY,
  GLASS_WINDOW_UNSUPPORTED_ATTR,
} from '@/lib/window-backdrop'
import {
  processBackgroundFile,
  setCustomBackground,
  getCustomBackground,
  BackgroundImageError,
  type BackgroundMode,
} from '@/lib/custom-background'
import { SettingsGroup, SettingsPage, SettingsRow } from './settings-parts'
import { mediaMatches, subscribeMedia } from '@/lib/media-query'
import { applyAppLayout, type AppLayout } from '@/lib/app-layout'
import { useAppLayout } from '@/components/use-app-layout'

type ThemeMode = 'system' | 'light' | 'dark'

function getStoredTheme(): ThemeMode {
  if (typeof window === 'undefined') return 'system'
  const stored = localStorage.getItem('theme')
  if (stored === 'light' || stored === 'dark') return stored
  return 'system'
}

function isDarkActive(): boolean {
  return document.documentElement.classList.contains('dark')
}

function applyTheme(mode: ThemeMode) {
  const isDark =
    mode === 'dark' ||
    (mode === 'system' && mediaMatches('(prefers-color-scheme: dark)'))

  if (isDark) {
    document.documentElement.classList.add('dark')
    document.documentElement.style.colorScheme = 'dark'
  } else {
    document.documentElement.classList.remove('dark')
    document.documentElement.style.colorScheme = 'light'
  }

  if (mode === 'system') {
    localStorage.removeItem('theme')
  } else {
    localStorage.setItem('theme', mode)
  }

  // Re-apply theme variant for the new light/dark mode
  const themeId = localStorage.getItem(THEME_STORAGE_KEY) || 'default'
  applyThemeVariables(themeId)
}

function ThemeSwatch({
  theme,
  isActive,
  isDark,
  onClick,
}: {
  theme: ThemeDefinition
  isActive: boolean
  isDark: boolean
  onClick: () => void
}) {
  const preview = isDark ? theme.preview.dark : theme.preview.light
  const [bg, fg, accent] = preview

  return (
    <button
      onClick={onClick}
      className="group flex flex-col items-center gap-1.5"
      title={theme.description}
    >
      <div
        className={cn(
          'relative flex h-16 w-16 items-end justify-center rounded-xl border-2 p-1.5 transition-all',
          isActive
            ? 'border-foreground shadow-sm'
            : 'border-transparent hover:border-foreground/20',
        )}
        style={{ backgroundColor: bg }}
      >
        {/* Mini UI preview */}
        <div className="flex w-full flex-col gap-1">
          <div className="h-1 rounded-full" style={{ backgroundColor: fg, width: '70%', opacity: 0.6 }} />
          <div className="h-1 rounded-full" style={{ backgroundColor: accent, width: '100%' }} />
          <div className="h-1 rounded-full" style={{ backgroundColor: fg, width: '50%', opacity: 0.3 }} />
        </div>
        {isActive && (
          <div className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </div>
        )}
      </div>
      <span className={cn(
        'text-[11px] font-medium',
        isActive ? 'text-foreground' : 'text-muted-foreground',
      )}>
        {theme.name}
      </span>
    </button>
  )
}

function BackgroundSwatch({
  background,
  isActive,
  isDark,
  customPreview,
  onClick,
}: {
  background: BackgroundDefinition
  isActive: boolean
  isDark: boolean
  /** For the "Custom" option: the uploaded data URL for the current mode, if any. */
  customPreview?: string | null
  onClick: () => void
}) {
  const images = background.images
  const isCustom = images === 'custom'
  // Built-in photo options carry a { light, dark } object; the custom option
  // shows the user's uploaded preview (or a placeholder); "None" is flat.
  const src = isCustom
    ? customPreview ?? null
    : images && images !== 'window'
      ? (isDark ? images.dark : images.light)
      : null

  return (
    <button
      onClick={onClick}
      className="group flex flex-col items-center gap-1.5"
      title={background.description}
    >
      <div
        className={cn(
          'relative h-16 w-24 overflow-hidden rounded-xl border-2 transition-all',
          isActive
            ? 'border-foreground shadow-sm'
            : 'border-transparent hover:border-foreground/20',
        )}
      >
        {src ? (
          <img src={src} alt="" className="h-full w-full object-cover" draggable={false} />
        ) : images === 'window' ? (
          // Glass: a checkerboard (the "see-through" convention) with a
          // frosted pane over it.
          <div
            className="relative h-full w-full"
            style={{
              backgroundColor: isDark ? '#2a2c33' : '#e7e9ee',
              backgroundImage: `repeating-conic-gradient(${isDark ? '#3a3d46' : '#ffffff'} 0% 25%, transparent 0% 50%)`,
              backgroundSize: '12px 12px',
            }}
          >
            <div className={cn('absolute inset-2 rounded-md border backdrop-blur-[3px]', isDark ? 'border-white/15 bg-white/10' : 'border-white/70 bg-white/45')} />
          </div>
        ) : isCustom ? (
          // Custom with nothing uploaded yet → upload affordance.
          <div className="flex h-full w-full flex-col items-center justify-center gap-1 bg-muted">
            <Upload className="h-4 w-4 text-muted-foreground" />
            <span className="text-[10px] font-medium text-muted-foreground">Upload</span>
          </div>
        ) : (
          // Flat surface preview — matches the shell's `bg-sidebar` fallback.
          <div className="flex h-full w-full items-center justify-center bg-sidebar">
            <span className="text-[10px] font-medium text-muted-foreground">None</span>
          </div>
        )}
        {isActive && (
          <div className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </div>
        )}
      </div>
      <span className={cn(
        'text-[11px] font-medium',
        isActive ? 'text-foreground' : 'text-muted-foreground',
      )}>
        {background.name}
      </span>
    </button>
  )
}

const LAYOUTS: Array<{ id: AppLayout; name: string; description: string }> = [
  { id: 'wide', name: 'Full width', description: 'Pages fill the window, with the chat beside them' },
  { id: 'floating', name: 'Floating', description: 'Panels float over the background' },
]

/** A layout's small picture: the rail, the list panel and the page, apart or edge to edge with the chat's column. */
function LayoutSwatch({ layout, isActive, onClick }: { layout: (typeof LAYOUTS)[number]; isActive: boolean; onClick: () => void }) {
  const wide = layout.id === 'wide'
  const part = wide ? 'bg-background' : 'rounded-[4px] border border-border/70 bg-background'
  return (
    <button type="button" aria-pressed={isActive} onClick={onClick} className="group flex flex-col items-center gap-1.5" title={layout.description}>
      <div
        className={cn(
          'relative h-16 w-24 rounded-xl border-2 transition-all',
          isActive ? 'border-foreground shadow-sm' : 'border-transparent hover:border-foreground/20',
        )}
      >
        <div className={cn('flex h-full w-full overflow-hidden rounded-[10px]', wide ? 'gap-px bg-border' : 'gap-1 bg-muted p-1.5')}>
          <div className={cn('w-2', part)} />
          <div className={cn('w-4', part)} />
          <div className={cn('flex-1', part)} />
          {wide && <div className={cn('w-5', part)} />}
        </div>
        {isActive && (
          <div className="absolute -bottom-1 -right-1 flex h-4 w-4 items-center justify-center rounded-full bg-foreground text-background">
            <Check className="h-2.5 w-2.5" strokeWidth={3} />
          </div>
        )}
      </div>
      <span className={cn('text-[11px] font-medium', isActive ? 'text-foreground' : 'text-muted-foreground')}>{layout.name}</span>
    </button>
  )
}

/**
 * One upload slot (Light or Dark) shown when the Custom background is active.
 * Handles pick → compress → persist, preview, and remove for that mode.
 */
function CustomBackgroundSlot({
  mode,
  value,
  onChange,
}: {
  mode: BackgroundMode
  value: string | null
  onChange: (dataUrl: string | null) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function handleFile(file: File) {
    setError(null)
    setBusy(true)
    try {
      const dataUrl = await processBackgroundFile(file)
      setCustomBackground(mode, dataUrl)
      onChange(dataUrl)
    } catch (err) {
      const msg =
        err instanceof BackgroundImageError
          ? err.message
          : 'Something went wrong processing that image.'
      setError(msg)
    } finally {
      setBusy(false)
    }
  }

  function handleRemove() {
    setError(null)
    setCustomBackground(mode, null)
    onChange(null)
    if (inputRef.current) inputRef.current.value = ''
  }

  const label = mode === 'dark' ? 'Dark mode' : 'Light mode'

  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5 text-[11px] font-medium text-muted-foreground">
        {mode === 'dark' ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
        {label}
      </div>
      <div
        className={cn(
          'relative h-20 w-32 overflow-hidden rounded-xl border transition-colors',
          value ? 'border-border' : 'border-dashed border-border hover:border-foreground/30',
        )}
      >
        {value ? (
          <>
            <img src={value} alt={`${label} background`} className="h-full w-full object-cover" draggable={false} />
            {/* Replace-in-place: click the image to reopen the picker. Sits below
                the remove button (lower stacking) so ✕ still wins the hit-test.
                Inset so it never overlaps the ✕ button's corner. */}
            <button
              type="button"
              onClick={() => inputRef.current?.click()}
              disabled={busy}
              className="absolute inset-0 z-10 flex items-center justify-center bg-black/0 text-transparent transition-colors hover:bg-black/40 hover:text-white"
              title={`Replace ${label.toLowerCase()} background`}
            >
              {busy ? <ThinkingOrb state="working" size={20} theme="auto" /> : <span className="text-[11px] font-medium">Replace</span>}
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="absolute right-1 top-1 z-20 flex h-5 w-5 items-center justify-center rounded-full bg-background/90 text-foreground shadow-sm backdrop-blur transition-colors hover:bg-background"
              title={`Remove ${label.toLowerCase()} background`}
            >
              <X className="h-3 w-3" />
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => inputRef.current?.click()}
            disabled={busy}
            className="flex h-full w-full flex-col items-center justify-center gap-1 bg-muted/40 text-muted-foreground transition-colors hover:bg-muted/60 disabled:opacity-60"
          >
            {busy ? <ThinkingOrb state="working" size={20} theme="auto" /> : <Upload className="h-4 w-4" />}
            <span className="text-[10px] font-medium">{busy ? 'Processing…' : 'Upload image'}</span>
          </button>
        )}
      </div>
      <input
        ref={inputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0]
          if (file) void handleFile(file)
        }}
      />
      {error && <p className="max-w-32 text-[10px] leading-tight text-destructive">{error}</p>}
    </div>
  )
}

export function PreferencesView() {
  const [theme, setTheme] = useState<ThemeMode>('system')
  const [activeThemeId, setActiveThemeId] = useState('default')
  const [activeBackgroundId, setActiveBackgroundId] = useState(DEFAULT_BACKGROUND_ID)
  const [customLight, setCustomLight] = useState<string | null>(null)
  const [customDark, setCustomDark] = useState<string | null>(null)
  const [mounted, setMounted] = useState(false)
  const layout = useAppLayout()
  const [darkMode, setDarkMode] = useState(false)
  // Glass's Opacity slider (percent, lib/window-backdrop.ts).
  const [glassOpacity, setGlassOpacityState] = useState(DEFAULT_GLASS_OPACITY)
  // The desktop refused a see-through window (an older build): say to update.
  const [windowBackdropUnsupported, setWindowBackdropUnsupported] = useState(false)

  useEffect(() => {
    setTheme(getStoredTheme())
    setActiveThemeId(getStoredThemeId())
    setActiveBackgroundId(getStoredBackgroundId())
    setCustomLight(getCustomBackground('light'))
    setCustomDark(getCustomBackground('dark'))
    setDarkMode(isDarkActive())
    setGlassOpacityState(getGlassOpacity())
    setMounted(true)
  }, [])

  useEffect(() => {
    const root = document.documentElement
    const read = () => setWindowBackdropUnsupported(root.hasAttribute(GLASS_WINDOW_UNSUPPORTED_ATTR))
    read()
    const mo = new MutationObserver(read)
    mo.observe(root, { attributes: true, attributeFilter: [GLASS_WINDOW_UNSUPPORTED_ATTR] })
    return () => mo.disconnect()
  }, [])

  // Desktop-only close-to-tray setting. `null` = not loaded / not available:
  // the toggle stays hidden until the native getter actually resolves, so an
  // older binary without the command renders no control at all rather than a
  // dead one. Platform check is deferred to the client to avoid a hydration
  // mismatch (mirrors recording-settings-view.tsx).
  const [isDesktop, setIsDesktop] = useState<boolean | null>(null)
  const [closeToTray, setCloseToTray] = useState<boolean | null>(null)
  // The Windows app: its tray is the system tray, and it has no Glass.
  const os = useDesktopOS()
  const windows = os === 'windows'
  const computer = os === 'macos' ? 'Mac' : windows ? 'PC' : 'device'
  const themeModes: SettingsSelectOption<ThemeMode>[] = [
    { value: 'system', label: `Follows your ${computer}` },
    { value: 'light', label: 'Light' },
    { value: 'dark', label: 'Dark' },
  ]

  useEffect(() => {
    setIsDesktop(isDesktopApp())
  }, [])

  // UI sounds — device-local (localStorage), so no fetch and no revert.
  const soundEffects = useSoundEffectsEnabled()
  const handleSoundEffectsToggle = useCallback((enabled: boolean) => {
    setSoundEffectsEnabled(enabled)
    // Turning them on plays one, so the user hears what they chose (unless
    // the mic is live or a capture records: it would be recorded).
    if (enabled) {
      // Still inside the click: Safari only lets a resume through here, and
      // the preview below plays after an await.
      unlockSounds()
      void isSoundQuiet().then((quiet) => {
        if (!quiet) playSound('notification-alert')
      })
    }
  }, [])

  useEffect(() => {
    if (!isDesktop) return
    let cancelled = false
    async function loadCloseToTray() {
      try {
        const enabled = await tauriBridge.getCloseToTray()
        if (!cancelled) setCloseToTray(enabled)
      } catch (e) {
        // Older native binary without get_close_to_tray — leave the toggle
        // hidden entirely.
        console.warn('[preferences] getCloseToTray unavailable:', e)
      }
    }
    loadCloseToTray()
    return () => {
      cancelled = true
    }
  }, [isDesktop])

  const handleCloseToTrayToggle = useCallback(async (enabled: boolean) => {
    const previous = closeToTray
    setCloseToTray(enabled) // optimistic
    try {
      await tauriBridge.setCloseToTray(enabled)
    } catch (e) {
      console.warn('[preferences] setCloseToTray failed:', e)
      setCloseToTray(previous)
    }
  }, [closeToTray])

  // While the Preferences page is open, keep the swatch previews (which render
  // light vs dark colors) in sync with OS appearance changes in System mode.
  // The actual theme application is handled globally by SystemThemeListener
  // (mounted in the root layout), so here we only mirror the dark/light state
  // for the previews — after a tick, so we read the class the global listener set.
  useEffect(() => {
    if (theme !== 'system') return
    const handler = () => {
      requestAnimationFrame(() => setDarkMode(isDarkActive()))
    }
    return subscribeMedia('(prefers-color-scheme: dark)', handler)
  }, [theme])

  function handleThemeChange(mode: ThemeMode) {
    setTheme(mode)
    applyTheme(mode)
    setDarkMode(isDarkActive())
  }

  function handleThemeVariant(themeId: string) {
    setActiveThemeId(themeId)
    applyThemeVariables(themeId)
  }

  // Each layout keeps its own background (app-background.ts): the one it had comes back with it.
  function handleLayout(next: AppLayout) {
    applyAppLayout(next)
    setActiveBackgroundId(showStoredBackground())
  }

  function handleBackground(backgroundId: string) {
    setActiveBackgroundId(backgroundId)
    applyBackground(backgroundId)
  }

  function handleGlassOpacity(percent: number) {
    setGlassOpacityState(percent)
    setGlassOpacity(percent)
  }

  function handleCustomChange(mode: BackgroundMode, dataUrl: string | null) {
    if (mode === 'dark') setCustomDark(dataUrl)
    else setCustomLight(dataUrl)

    // Uploading an image while on any option should switch to Custom so the
    // user immediately sees their image. Removing the last one falls back.
    if (dataUrl) {
      if (activeBackgroundId !== CUSTOM_BACKGROUND_ID) {
        setActiveBackgroundId(CUSTOM_BACKGROUND_ID)
        applyBackground(CUSTOM_BACKGROUND_ID)
      }
    } else {
      // Reconcile handles the "custom active but both now empty" case.
      const next = reconcileCustomBackground()
      if (next !== activeBackgroundId) setActiveBackgroundId(next)
    }
  }

  return (
    <SettingsPage title="Preferences" line="How Native Intelligence looks and sounds for you.">
      <SettingsGroup title="How it looks">
        <SettingsRow label="Theme" hint={`Light, dark, or the same as your ${computer}.`}>
          <SettingsSelect ariaLabel="Theme" value={theme} options={themeModes} onChange={handleThemeChange} panelWidth="w-56" />
        </SettingsRow>

        <div className="st-line pb-5">
          <SettingsRow label="Style" />
          <div className="-mx-1 flex items-center gap-4 overflow-x-auto px-1 pb-1.5">
            {mounted ? themes.map((t) => (
              <ThemeSwatch
                key={t.id}
                theme={t}
                isActive={activeThemeId === t.id}
                isDark={darkMode}
                onClick={() => handleThemeVariant(t.id)}
              />
            )) : themes.map((t) => (
              <div key={t.id} className="h-[88px] w-16 shrink-0 animate-pulse rounded-xl bg-muted/60" />
            ))}
          </div>
        </div>

        <div className="st-line pb-5">
          <SettingsRow label="Layout" hint="Pages fill the window, or float as panels." />
          <div className="-mx-1 flex items-center gap-4 overflow-x-auto px-1 pb-1.5">
            {LAYOUTS.map((l) => (
              <LayoutSwatch key={l.id} layout={l} isActive={layout === l.id} onClick={() => handleLayout(l.id)} />
            ))}
          </div>
        </div>

        <div className="st-line pb-5">
          <SettingsRow label="Background" hint="What shows behind the window’s columns." />
          <div className="-mx-1 flex items-center gap-4 overflow-x-auto px-1 pb-1.5">
            {mounted ? availableBackgrounds(isDesktop === true && !windows).map((b) => (
              <BackgroundSwatch
                key={b.id}
                background={b}
                isActive={activeBackgroundId === b.id}
                isDark={darkMode}
                customPreview={
                  b.id === CUSTOM_BACKGROUND_ID
                    // Show the EFFECTIVE image (with cross-mode fallback) so the
                    // swatch matches what actually renders when only one is set.
                    ? (darkMode ? (customDark ?? customLight) : (customLight ?? customDark))
                    : undefined
                }
                onClick={() => handleBackground(b.id)}
              />
            )) : availableBackgrounds(false).map((b) => (
              <div key={b.id} className="h-[88px] w-24 shrink-0 animate-pulse rounded-xl bg-muted/60" />
            ))}
          </div>

          {/* Glass: how solid the window is, from frosted glass to near solid. */}
          {mounted && isGlassBackground(activeBackgroundId) && (
            <div className="mt-4">
              {windowBackdropUnsupported ? (
                <p className="st-hint">
                  Update the Native Intelligence desktop app to see through the window. Until then the background is plain.
                </p>
              ) : (
                <>
                  <p className="st-hint mb-2">
                    What’s behind Native Intelligence shows through, frosted. Slide right for a more solid window.
                  </p>
                  <div className="flex items-center gap-3">
                    <span className="text-[13px] font-medium text-muted-foreground">Opacity</span>
                    <input
                      type="range"
                      aria-label="Glass opacity"
                      aria-valuetext={`${glassOpacity}%`}
                      min={0}
                      max={100}
                      step={5}
                      value={glassOpacity}
                      onChange={(e) => handleGlassOpacity(Number(e.currentTarget.value))}
                      className="h-1.5 min-w-0 max-w-64 flex-1 cursor-pointer accent-primary"
                    />
                    <span className="w-9 text-right text-[13px] tabular-nums text-muted-foreground">{glassOpacity}%</span>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Upload slots, shown when the Custom background is selected.
              Light and dark are independent; either can be left empty and the
              app falls back to the flat surface for that mode. */}
          {mounted && activeBackgroundId === CUSTOM_BACKGROUND_ID && (
            <div className="mt-4">
              <p className="st-hint mb-3">
                Upload a picture for light mode, dark mode, or both. Leave one empty to keep the plain background there.
              </p>
              <div className="flex flex-wrap gap-5">
                <CustomBackgroundSlot
                  mode="light"
                  value={customLight}
                  onChange={(v) => handleCustomChange('light', v)}
                />
                <CustomBackgroundSlot
                  mode="dark"
                  value={customDark}
                  onChange={(v) => handleCustomChange('dark', v)}
                />
              </div>
            </div>
          )}
        </div>
      </SettingsGroup>

      {/* Every platform; the setting lives on this device. */}
      <SettingsGroup title="Sounds">
        <SettingsRow
          label="Sound effects"
          hint="When an agent needs you or finishes, and when you start or stop talking. Quiet while you’re recording."
        >
          <Switch
            checked={soundEffects}
            onCheckedChange={handleSoundEffectsToggle}
            aria-label="Sound effects"
          />
        </SettingsRow>
      </SettingsGroup>

      {/* Desktop app: only rendered once the native getter resolves, so an
          older binary without the command shows nothing here. */}
      {isDesktop && closeToTray !== null && (
        <SettingsGroup title={`On this ${computer}`}>
          <SettingsRow
            label="Keep running when the window is closed"
            hint={`Stays in the ${windows ? 'system tray' : 'menu bar'}, so notifications keep coming. Quit from its menu there to close it fully.`}
          >
            <Switch
              checked={closeToTray}
              onCheckedChange={handleCloseToTrayToggle}
              aria-label="Keep running when the window is closed"
            />
          </SettingsRow>
        </SettingsGroup>
      )}
    </SettingsPage>
  )
}
