/** An email's labels as the page has them. Pure: shared by the server read and the page. */
export interface MailLabel {
  id: string
  name: string
  color: string
}

/** `labels:email_thread_label(label:label(…))` as a plain list. */
export function labelsOf(rows: unknown): MailLabel[] {
  return (Array.isArray(rows) ? rows : []).flatMap((r: { label?: MailLabel | null } & Partial<MailLabel>) => (r?.label ? [r.label] : r?.id && r.name ? [r as MailLabel] : []))
}
