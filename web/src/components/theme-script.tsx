import { themes, THEME_STORAGE_KEY } from '@/lib/themes'
import {
  BACKGROUND_STORAGE_KEY,
  DEFAULT_BACKGROUND_ID,
  GLASS_BACKGROUND_ID,
  WIDE_BACKGROUND_STORAGE_KEY,
  backgrounds,
} from '@/lib/app-background'
import { APP_LAYOUT_ATTR, APP_LAYOUT_STORAGE_KEY, CHAT_HIDDEN_STORAGE_KEY, CHAT_SIZE_ATTR, DEFAULT_APP_LAYOUT } from '@/lib/app-layout'
import { WIDE_COLUMNS_STORAGE_KEY } from '@/lib/wide-columns'
import {
  CUSTOM_BG_LIGHT_KEY,
  CUSTOM_BG_DARK_KEY,
  CUSTOM_BG_LIGHT_VAR,
  CUSTOM_BG_DARK_VAR,
} from '@/lib/custom-background'
import { MATCH_MEDIA_SHIM_SCRIPT } from '@/lib/media-query'

/** Where the demo's frames are served (components/demo/demo-frame.tsx). */
const DEMO_PATH = '/demo/'

/**
 * Inline script that runs before React hydration to prevent flash.
 * Applies dark mode class AND theme CSS variable overrides.
 */
export function ThemeScript() {
  // Build a minimal map of theme overrides for the inline script
  const themeMap: Record<string, { light?: Record<string, string>; dark?: Record<string, string> }> = {}
  for (const t of themes) {
    if (t.id === 'default') continue
    themeMap[t.id] = { light: t.light, dark: t.dark }
  }

  // First, before anything reads a media query: WebKit's matchMedia can answer null (lib/media-query.ts).
  const script = `${MATCH_MEDIA_SHIM_SCRIPT}
    try {
      // Desktop (Tauri) stamp — must happen before first paint so the
      // data-desktop CSS scope (select-none chrome, default cursor) never
      // flashes web behavior. Tauri injects its globals at document start,
      // before this inline script runs, so the check is reliable here.
      if (window.__TAURI__ !== undefined || window.__TAURI_INTERNALS__ !== undefined) {
        document.documentElement.setAttribute('data-desktop', '');
      }
      var isDark = localStorage.theme === 'dark' ||
        (!localStorage.theme && !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)') || {}).matches);
      if (isDark) {
        document.documentElement.classList.add('dark');
        document.documentElement.style.colorScheme = 'dark';
      } else {
        document.documentElement.classList.remove('dark');
        document.documentElement.style.colorScheme = 'light';
      }
      var themeId = localStorage.getItem('${THEME_STORAGE_KEY}');
      if (themeId && themeId !== 'default') {
        var themes = ${JSON.stringify(themeMap)};
        var vars = isDark ? (themes[themeId] && themes[themeId].dark) : (themes[themeId] && themes[themeId].light);
        if (vars) { Object.keys(vars).forEach(function(k) { document.documentElement.style.setProperty(k, vars[k]); }); }
      }
      // The layout (lib/app-layout.ts), before first paint so the other one never flashes: full width unless the person picked floating.
      // The public pages' demo frames (components/demo) are a picture of the app as it starts, cut to measure: there the visitor's own picks don't count.
      var picks = location.pathname.indexOf('${DEMO_PATH}') === 0 ? { getItem: function() { return null; } } : localStorage;
      var isWide = (picks.getItem('${APP_LAYOUT_STORAGE_KEY}') || '${DEFAULT_APP_LAYOUT}') === 'wide';
      if (isWide) {
        document.documentElement.setAttribute('${APP_LAYOUT_ATTR}', 'wide');
        document.documentElement.setAttribute('${CHAT_SIZE_ATTR}', picks.getItem('${CHAT_HIDDEN_STORAGE_KEY}') === '1' ? 'hidden' : 'side');
      }
      // Its columns as the person left them (lib/wide-columns.ts); on their own, so a bad value stops nothing else.
      try {
        var columns = JSON.parse(picks.getItem('${WIDE_COLUMNS_STORAGE_KEY}') || '{}');
        // The chat's own width, from when each thing at the right had one.
        if (typeof columns.right !== 'number') columns.right = columns.chat;
        ['list', 'right'].forEach(function(id) {
          if (typeof columns[id] === 'number') document.documentElement.style.setProperty('--wide-' + id + '-set', columns[id] + 'px');
        });
      } catch (e) {}
      // Full width has the background picked for it, else the one picked before it was the default (app-background.ts).
      var bgId = (isWide && picks.getItem('${WIDE_BACKGROUND_STORAGE_KEY}')) || picks.getItem('${BACKGROUND_STORAGE_KEY}') || '${DEFAULT_BACKGROUND_ID}';
      // One we no longer have (the live sky) is the plain one. Glass is desktop-only (app-background.ts availableBackgrounds). The
      // page only goes see-through once the desktop confirms
      // (window-backdrop-sync.tsx); here it only names the pick.
      if (${JSON.stringify(backgrounds.map((b) => b.id))}.indexOf(bgId) < 0 || (bgId === '${GLASS_BACKGROUND_ID}' && !document.documentElement.hasAttribute('data-desktop'))) {
        bgId = '${DEFAULT_BACKGROUND_ID}';
      }
      document.documentElement.setAttribute('data-app-bg', bgId);
      // Apply any uploaded custom background images as CSS variables BEFORE
      // first paint so the 'custom' option doesn't flash. A single uploaded
      // image applies to BOTH modes (each mode falls back to the other's image
      // when it has none). Data URLs contain no double-quotes, so wrapping in
      // url("...") is safe. Keep this fallback in sync with
      // getEffectiveBackground() in custom-background.ts.
      var bgLight = localStorage.getItem('${CUSTOM_BG_LIGHT_KEY}');
      var bgDark = localStorage.getItem('${CUSTOM_BG_DARK_KEY}');
      var effLight = bgLight || bgDark;
      var effDark = bgDark || bgLight;
      if (effLight) document.documentElement.style.setProperty('${CUSTOM_BG_LIGHT_VAR}', 'url("' + effLight + '")');
      if (effDark) document.documentElement.style.setProperty('${CUSTOM_BG_DARK_VAR}', 'url("' + effDark + '")');
    } catch (_) {}
  `

  return <script dangerouslySetInnerHTML={{ __html: script }} />
}
