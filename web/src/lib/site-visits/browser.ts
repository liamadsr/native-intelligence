/** What a browser's own name says: whether it is a robot, and what it runs on. The name itself is never kept. Pure. */
export type Device = 'phone' | 'computer' | 'tablet'

const ROBOT = /bot\b|bot[/;_-]|crawl|spider|slurp|headless|lighthouse|pagespeed|preview|monitor|pingdom|uptime|statuscake|gtmetrix|phantomjs|selenium|puppeteer|playwright|cypress|facebookexternalhit|facebookcatalog|whatsapp\/|embedly|quora link|scrap|archive\.org|wayback|nutch|httrack|axios|node-fetch|undici|okhttp|go-http|python|java\/|libwww|curl|wget|ruby|perl|php\/|chrome-privacy-preserving|google-inspectiontool|googleother|mediapartners|adsbot|nativeintelligence/i
/** A phone called Cubot is a phone. */
export const isRobot = (name: string): boolean => !name.trim() || ROBOT.test(name.replace(/cubot/gi, ''))

export function deviceOf(name: string): { device: Device; label: string } {
  if (/iPad/.test(name)) return { device: 'tablet', label: 'An iPad' }
  if (/iPhone|iPod/.test(name)) return { device: 'phone', label: 'An iPhone' }
  if (/Android/.test(name)) return /Mobile/.test(name) ? { device: 'phone', label: 'An Android phone' } : { device: 'tablet', label: 'An Android tablet' }
  if (/Windows Phone|Mobile/.test(name)) return { device: 'phone', label: 'A phone' }
  if (/Macintosh/.test(name)) return { device: 'computer', label: 'A Mac' }
  if (/CrOS/.test(name)) return { device: 'computer', label: 'A Chromebook' }
  if (/Windows/.test(name)) return { device: 'computer', label: 'A Windows computer' }
  return { device: 'computer', label: 'A computer' }
}
