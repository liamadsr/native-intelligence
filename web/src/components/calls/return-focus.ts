import * as React from 'react'

/** The parts of a page that take the keyboard when what opened a dialog is gone with the change. */
const PLACES = '[data-website-booking], [data-website-page]'

/** What has the keyboard now, and how to give it back. */
export function rememberFocus(): (e: Event) => void {
  const opener = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null
  const place = opener?.closest<HTMLElement>(PLACES)
  return (e) => {
    // The dialog's own way back is its trigger, and these have none.
    e.preventDefault()
    const to = opener?.isConnected ? opener : place?.isConnected ? place : null
    to?.focus({ preventScroll: true })
  }
}

/** For a dialog drawn when it is asked for, without a trigger: `onCloseAutoFocus`, back to what opened it. */
export function useReturnFocus(): (e: Event) => void {
  const [back] = React.useState(rememberFocus)
  return back
}
