/** Prospecting's own shapes, in the app's colors. */

export const LINE = 'border-foreground/[0.12] dark:border-foreground/[0.16]'
export const FILL = 'bg-foreground/[0.05] dark:bg-foreground/[0.07]'
export const FILL_STRONG = 'bg-foreground/[0.09] dark:bg-foreground/[0.13]'
const HOVER_STRONG = 'hover:bg-foreground/[0.09] dark:hover:bg-foreground/[0.13]'
const FOCUS = 'outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background'

export const BOX = `overflow-hidden rounded-[20px] border bg-background shadow-[0_1px_2px_rgb(0_0_0/0.04),0_8px_28px_rgb(0_0_0/0.05)] focus-within:border-blue-600 focus-within:shadow-none focus-within:ring-[3px] focus-within:ring-blue-600/[0.18] dark:focus-within:border-[#7ba4ff] dark:focus-within:ring-[#7ba4ff]/[0.18] ${LINE}`

/** The one button that starts a search. */
export const MAIN_BUTTON = `inline-flex h-11 shrink-0 items-center justify-center gap-2 whitespace-nowrap rounded-full bg-foreground px-5 text-[15px] font-semibold text-background transition-opacity hover:opacity-[0.88] disabled:pointer-events-none disabled:bg-foreground/[0.09] disabled:text-muted-foreground dark:disabled:bg-foreground/[0.13] [&_svg]:size-[17px] ${FOCUS}`

/** What a search is made of, under its text: each opens All choices. */
export const FACT = `inline-flex min-h-[30px] max-w-full items-center gap-1.5 rounded-full px-[11px] text-[13px] text-foreground transition-colors [&_svg]:size-3.5 [&_svg]:shrink-0 [&_svg]:text-muted-foreground ${FILL} ${HOVER_STRONG} ${FOCUS}`

const SMALL = `inline-flex h-8 shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-3.5 text-[13px] font-medium transition-colors disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-3.5 [&_svg]:shrink-0 ${FOCUS}`
export const SMALL_MAIN = `${SMALL} bg-foreground text-background hover:bg-foreground/90`
export const SMALL_GRAY = `${SMALL} text-foreground ${FILL_STRONG} hover:bg-foreground/[0.13] dark:hover:bg-foreground/[0.18]`
/** On a gray or amber card. */
export const SMALL_PAGE = `${SMALL} bg-background text-foreground hover:bg-background/70`
export const SMALL_QUIET = `${SMALL} text-muted-foreground hover:bg-foreground/[0.05] hover:text-foreground dark:hover:bg-foreground/[0.07]`

export const AMBER = 'bg-[rgb(214_140_20/0.12)] dark:bg-[rgb(240_180_92/0.14)]'
export const AMBER_INK = 'text-[#8f4f00] dark:text-[#f0b45c]'

export const FIELD = `h-11 min-w-0 flex-1 rounded-[14px] border bg-background px-3.5 text-[15px] text-foreground outline-none placeholder:text-muted-foreground focus:border-blue-600 dark:focus:border-[#7ba4ff] ${LINE}`

export const SEGMENTS = `inline-flex gap-0.5 rounded-full p-[3px] ${FILL}`
export const SEGMENT = `inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full px-[13px] text-[13px] text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-background aria-pressed:font-medium aria-pressed:text-foreground aria-pressed:shadow-[0_1px_3px_rgb(0_0_0/0.12)] dark:aria-pressed:bg-foreground/[0.13] ${FOCUS}`
