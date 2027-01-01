/**
 * An email to a business's owner about something that happened: what it says
 * as data, and the one way it looks, as HTML and as text. Whoever sends one
 * writes the words; nothing here knows about websites or bookings. Every
 * word is escaped, because customers' own words are among them. Pure.
 */
export interface OwnerEmail {
  subject: string
  title: string
  paragraphs: string[]
  /** "Where" and "Elm Street", a customer's answers. */
  facts?: Array<[string, string]>
  /** What was ordered, with its price. */
  lines?: Array<{ what: string; price: string; strong?: boolean }>
  button: { label: string; url: string }
  also?: { label: string; url: string }
  foot: string[]
  footLink?: { label: string; url: string }
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')

const FONT = "-apple-system,BlinkMacSystemFont,'Segoe UI',Helvetica,Arial,sans-serif"

export function emailHtml(m: OwnerEmail): string {
  const row = (k: string, v: string, strong = false) =>
    `<tr><td style="padding:9px 16px 9px 0;border-top:1px solid #e7e7ea;font-size:14px;line-height:21px;color:#6b6b70;vertical-align:top;white-space:nowrap">${esc(k)}</td><td style="padding:9px 0;border-top:1px solid #e7e7ea;font-size:14px;line-height:21px;color:#1b1b1f;${strong ? 'font-weight:600;' : ''}word-break:break-word">${esc(v).replace(/\n/g, '<br>')}</td></tr>`
  const priced = (l: NonNullable<OwnerEmail['lines']>[number]) =>
    `<tr><td style="padding:9px 16px 9px 0;border-top:1px solid #e7e7ea;font-size:14px;line-height:21px;color:#1b1b1f;${l.strong ? 'font-weight:600' : ''}">${esc(l.what)}</td><td align="right" style="padding:9px 0;border-top:1px solid #e7e7ea;font-size:14px;line-height:21px;color:#1b1b1f;white-space:nowrap;${l.strong ? 'font-weight:600' : ''}">${esc(l.price)}</td></tr>`
  const table = (rows: string) => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0;border-collapse:collapse">${rows}</table>`
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(m.subject)}</title></head><body style="margin:0;padding:24px 12px;background:#f4f4f6;font-family:${FONT};color:#1b1b1f"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:476px;background:#ffffff;border-radius:12px"><tr><td align="left" style="padding:28px 28px 24px">
<h1 style="margin:0;font-size:22px;line-height:29px;font-weight:600">${esc(m.title)}</h1>
${m.paragraphs.map((p) => `<p style="margin:10px 0 0;font-size:15px;line-height:23px">${esc(p)}</p>`).join('\n')}
${m.facts?.length ? table(m.facts.map(([k, v]) => row(k, v)).join('')) : ''}
${m.lines?.length ? table(m.lines.map(priced).join('')) : ''}
<p style="margin:22px 0 0"><a href="${esc(m.button.url)}" style="display:inline-block;padding:11px 18px;border-radius:6px;background:#1b1b1f;color:#ffffff;font-size:15px;line-height:22px;font-weight:600;text-decoration:none">${esc(m.button.label)}</a>${m.also ? `<a href="${esc(m.also.url)}" style="display:inline-block;padding:11px 18px;color:#1b1b1f;font-size:15px;line-height:22px;font-weight:600">${esc(m.also.label)}</a>` : ''}</p>
${m.foot.map((f) => `<p style="margin:18px 0 0;font-size:13px;line-height:20px;color:#6b6b70">${esc(f)}</p>`).join('\n')}
${m.footLink ? `<p style="margin:6px 0 0;font-size:13px;line-height:20px"><a href="${esc(m.footLink.url)}" style="color:#6b6b70">${esc(m.footLink.label)}</a></p>` : ''}
</td></tr></table></td></tr></table></body></html>`
}

export function emailText(m: OwnerEmail): string {
  const link = (l: { label: string; url: string }) => `${l.label}: ${l.url}`
  return [
    m.title,
    ...m.paragraphs,
    ...(m.facts?.length ? [m.facts.map(([k, v]) => `${k}: ${v}`).join('\n')] : []),
    ...(m.lines?.length ? [m.lines.map((l) => `${l.what}: ${l.price}`).join('\n')] : []),
    [link(m.button), ...(m.also ? [link(m.also)] : [])].join('\n'),
    ...m.foot,
    ...(m.footLink ? [link(m.footLink)] : []),
  ].join('\n\n')
}
