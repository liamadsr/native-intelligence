/** The one line that puts the chat on a website, and the requests that have it put there. Pure. */
import { appOrigin } from '@/lib/twilio/config'

export const siteLine = (key: string): string => `<script async src="${appOrigin()}/site.js" data-key="${key}"></script>`

/** A change's request starts with one of these: how the Website page knows it again. */
export const PUT_ON = 'Put the chat on my website.'
export const TAKE_CHAT_OFF = 'Take the chat off my website.'

const ADD = (key: string): string[] => [
  `Add exactly this line once, so it is on every page (the shared layout or template, just before </body>): ${siteLine(key)}`,
  'It is our own chat and it draws its own button, so change nothing else about how the website looks. In a framework that has its own way to load a script after the page (next/script with strategy="lazyOnload", for example), use that, with the same address and the same data-key. If the website sends a Content-Security-Policy, allow this address in script-src, connect-src and frame-src.',
]
export const putOnRequest = (key: string, other: string | null): string =>
  [
    PUT_ON,
    ...ADD(key),
    ...(other ? [`The website has a ${other} chat now. Take its code off in this same change, so people see one chat.`] : []),
  ].join('\n')
/** The line alone, for a website that lost it: no other chat is touched. */
export const lineBackRequest = (key: string, chatOn: boolean): string => [chatOn ? PUT_ON : 'Put the line that counts visits back on my website.', ...ADD(key), 'Change nothing else, and leave any other chat the website has.'].join('\n')
export const takeOffRequest = (key: string): string => `${TAKE_CHAT_OFF}\nRemove the script line with data-key="${key}" wherever it is, and anything added only for it. Change nothing else.`
export const isPutOn = (request: string): boolean => request.startsWith(PUT_ON)
export const isTakeOff = (request: string): boolean => request.startsWith(TAKE_CHAT_OFF)
