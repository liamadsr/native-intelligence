/**
 * The app's window-wide layers that have to agree with each other, in one place, so a layer drawn later in the
 * document cannot slip under one it belongs above (the Studio's Export dialog under its own full-screen card,
 * 11-30). Layers not listed here keep their Tailwind class (Radix's popovers and the app's dialogs: z-50).
 *
 *   CARD_LAYER_Z     a card opened full screen (chat-cards/show-tool-card.tsx): over the page, like the app's
 *                    popovers, which open after it and so paint over it.
 *   STUDIO_LAYER_Z   the Studio's own layer at the end of the document (studio/studio-env.ts studioPortal): its
 *                    dialogs and their overlay, its floating panels, popovers and context menu. Above the card the
 *                    Studio is open in and the minimized cards' tiles (52), whatever order they were mounted in;
 *                    below the app's own calls and menus (60 and up), so a call still shows over a Studio dialog.
 *                    Inside it the Studio's layers keep their own order (studio.css: a dialog 50, a panel 1000,
 *                    the context menu 10000).
 *   STUDIO_SELECT_Z  the Studio's select lists (studio/ui/controls.tsx StudioSelect), drawn by the app's Select on
 *                    <body>: above the Studio's layer, so a list opens over the dialog its field is in.
 */
export const CARD_LAYER_Z = 50
export const STUDIO_LAYER_Z = 58
export const STUDIO_SELECT_Z = 1200
