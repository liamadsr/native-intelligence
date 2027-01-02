/**
 * A DOM in a test that runs in Node's environment. A `@vitest-environment
 * jsdom` file can't import server modules (Vite finds no `server-only`
 * there), so a test that draws a page over the app's real routes imports
 * this first, before React.
 */
// @ts-expect-error the package ships no types, and only this file needs it
import { JSDOM } from 'jsdom'
import { populateGlobal } from 'vitest/environments'

const dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost:3000/', pretendToBeVisual: true })
const { Request, Response, Headers, FormData, AbortController, AbortSignal } = globalThis
populateGlobal(globalThis, dom.window, { bindFunctions: true })
// The routes and the page both speak Node's own.
Object.assign(globalThis, { Request, Response, Headers, FormData, AbortController, AbortSignal })
