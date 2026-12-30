/**
 * Inline script in <head>, right after the theme's: the Mac and Windows app never show the homepage.
 *
 * The app opens the site's root (`frontendDist` in desktop/src-tauri/tauri.conf.json).
 * Signed in, the server answers with /account (app/page.tsx). Signed out, it can't
 * tell the app from a browser, so it sends the homepage, and this leaves for
 * /login while that page is still being read, before anything of it is drawn.
 *
 * Until /login is there the homepage stays hidden (`[data-home-page]` in
 * styles/tailwind.css). A link to `/` inside the app loads no new document, so
 * this never runs for it: the homepage's own effect does it then
 * (app/workspace-page.tsx).
 *
 * Browsers and crawlers have no Tauri globals: for them nothing changes.
 */
declare global {
  interface Window {
    /** This document is already on its way to /login. */
    __niToSignIn?: boolean
  }
}

export const STRAIGHT_TO_SIGN_IN_SCRIPT = `
  if ((window.__TAURI__ !== undefined || window.__TAURI_INTERNALS__ !== undefined) && location.pathname === '/') {
    window.__niToSignIn = true;
    location.replace('/login');
  }
`

export function StraightToSignInScript() {
  return <script dangerouslySetInnerHTML={{ __html: STRAIGHT_TO_SIGN_IN_SCRIPT }} />
}
