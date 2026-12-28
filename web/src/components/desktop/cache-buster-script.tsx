import { clientBuildId } from '@/lib/build-id'
import { RELOADED_FOR_KEY } from '@/lib/deploy-reload'
import { DEPLOY_RELOAD_MARK_KEY, DEPLOY_RELOAD_MARK_MS } from '@/lib/deploy-reload-mark'

/**
 * Inline script that runs before React hydration in the Tauri desktop app.
 *
 * WKWebView aggressively caches JS chunks. When the Next.js app is redeployed,
 * stale chunks can persist across app restarts. This script detects a deployment
 * change by comparing the server's build ID with a locally stored one, and forces
 * a one-time hard reload to pick up fresh assets.
 *
 * It is not the only thing that reloads after a deployment: lib/deploy-reload.ts
 * does too. Whichever comes first marks the reload and the other stays out while
 * the mark is fresh (lib/deploy-reload-mark.ts, whose reading rules this repeats:
 * an inline script can't import), so this never cuts off a page that reload is
 * just bringing in.
 *
 * Only runs inside the Tauri desktop webview (detected via __TAURI_INTERNALS__).
 */
export function cacheBusterScript(pageBuild: string | null): string {
  return `
    try {
      if (window.__TAURI_INTERNALS__) {
        var KEY = 'ni_build_id', MARK = '${DEPLOY_RELOAD_MARK_KEY}';
        var PAGE_BUILD = ${JSON.stringify(pageBuild)}, PAGE = String(performance.timeOrigin);
        var stored = localStorage.getItem(KEY);
        var reloading = sessionStorage.getItem('ni_cache_bust');
        if (reloading) {
          // We just reloaded — clean up the flag and strip ?_cb param if present
          sessionStorage.removeItem('ni_cache_bust');
          if (location.search.indexOf('_cb=') !== -1) {
            var clean = new URL(location.href);
            clean.searchParams.delete('_cb');
            history.replaceState(null, '', clean.pathname + clean.search + clean.hash);
          }
        } else {
          fetch('/api/version', { cache: 'no-store' })
            .then(function(r) { return r.json(); })
            .then(function(d) {
              if (!d.buildId) return;
              var mark = null;
              try { mark = JSON.parse(sessionStorage.getItem(MARK) || 'null'); } catch (_) {}
              var age = mark ? Date.now() - mark.at : -1;
              if (age >= 0 && age < ${DEPLOY_RELOAD_MARK_MS}) {
                // This page is already on its way out: leave it to that reload.
                if (mark.page === PAGE) return;
                if (mark.build === d.buildId) {
                  // That reload brought this page. Noted as done, unless it still got the old
                  // build (mid-swap): then deploy-reload tries again once the mark lapses.
                  if (!PAGE_BUILD || PAGE_BUILD === d.buildId) localStorage.setItem(KEY, d.buildId);
                  return;
                }
              }
              // The other reload already brought this very build here (also one made by a page from
              // before the mark existed, which left only this note).
              if (PAGE_BUILD === d.buildId && sessionStorage.getItem('${RELOADED_FOR_KEY}') === d.buildId) {
                localStorage.setItem(KEY, d.buildId);
                return;
              }
              var needsReload = !stored || d.buildId !== stored;
              localStorage.setItem(KEY, d.buildId);
              if (needsReload) {
                sessionStorage.setItem('ni_cache_bust', '1');
                sessionStorage.setItem(MARK, JSON.stringify({ build: d.buildId, at: Date.now(), page: PAGE }));
                var url = new URL(location.href);
                url.searchParams.set('_cb', Date.now());
                location.replace(url.toString());
              }
            })
            .catch(function() {});
        }
      }
    } catch (_) {}
  `
}

export function CacheBusterScript() {
  return <script dangerouslySetInnerHTML={{ __html: cacheBusterScript(clientBuildId()) }} />
}
