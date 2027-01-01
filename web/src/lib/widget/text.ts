/** A line as the widget gets it: one line, at most this long (it shows one or two), or null for none. Pure. */
export const WIDGET_TEXT_MAX = 200

export function widgetText(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const line = value.replace(/\s+/g, ' ').trim()
  const cut = Array.from(line)
  return cut.length > WIDGET_TEXT_MAX ? `${cut.slice(0, WIDGET_TEXT_MAX - 1).join('')}…` : line || null
}
