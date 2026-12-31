/**
 * The new Mail (lanes, the wide view, one Send): off until
 * NEXT_PUBLIC_MAIL_LANES is `1` where the app is built. Off, Mail is as it
 * was, and nothing reads or writes what migration 751 adds.
 */
export function mailLanesOn(): boolean {
  return process.env.NEXT_PUBLIC_MAIL_LANES === '1'
}
