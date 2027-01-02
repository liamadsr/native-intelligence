// Small helpers the Studio's home, a project's page and a video share: a video's shape, length, day and status, as words.
import type { AdStatus } from '@/lib/studio/engine/api';
import { exportPresets } from '@/lib/studio/engine/formats';

const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : a;
/** 1080×1920 → 9:16, 1080×1350 → 4:5, 1920×1080 → 16:9. */
export function ratio(width: number, height: number) { if (!width || !height) return ''; const g = gcd(width, height); return `${width / g}:${height / g}`; }
export const statusLabel: Record<AdStatus, string> = { draft: 'Draft', review: 'In review', approved: 'Approved' };
/** The shapes a new video starts in, and where each is used. */
export const videoShapes = [
  { ratio: '16:9', use: 'YouTube, websites', long: '16:9, YouTube and websites', width: 1920, height: 1080 },
  { ratio: '9:16', use: 'Reels, TikTok', long: '9:16, Reels, TikTok and Shorts', width: 1080, height: 1920 },
  { ratio: '4:5', use: 'Instagram feed', long: '4:5, Instagram feed', width: 1080, height: 1350 },
  { ratio: '1:1', use: 'Feed posts', long: '1:1, feed posts', width: 1080, height: 1080 },
] as const;
/** The ten places a video can be reframed for, but its own shape. */
export const otherShapes = (width: number, height: number) => exportPresets.filter(p => ratio(p.width, p.height) !== ratio(width, height));
export const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;
/** When it was last changed: "Edited today", "Yesterday", "Dec 24". */
export function day(iso: string, now = new Date()) {
  const at = new Date(iso), start = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(), days = Math.round((start(now) - start(at)) / 86_400_000);
  return days <= 0 ? 'Edited today' : days === 1 ? 'Yesterday' : at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', ...(at.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}
