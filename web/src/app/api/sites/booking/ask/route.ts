/** POST /api/sites/booking/ask: a visitor says which days suit them. It is a request like the site's form's, by the same path (src/lib/sites/form.ts): one lead, one text to the owner, however often it is handed over. */
export { POST } from '@/app/api/sites/form/route'
export const maxDuration = 60
