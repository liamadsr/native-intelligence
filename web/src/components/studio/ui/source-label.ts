import type { Beat } from '@/lib/studio/engine/storyboard';

/** What a scene's picture is, in the person's words. `scene` is what the code calls a graphic drawn in code. */
const LABELS: Record<string, string> = { screen: 'Your screen', slides: 'Slides', generated: 'Made by your agent', scene: 'Graphic', component: "Your product's screens", broll: 'Other footage' };
export const sourceLabel = (source: Beat['source']): string => source.startsWith('camera:') ? `Camera ${source.slice(7)}` : LABELS[source] ?? source;
