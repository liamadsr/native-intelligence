import { textLooks, type LayerStyle, type TextLook } from '@/lib/studio/engine/layers';

/** The twelve looks a piece of text can wear, as the person reads them. */
export const lookLabels: Record<TextLook, string> = { impact: 'Impact', title: 'Title', caption: 'Caption', label: 'Label', pill: 'Pill', subtitle: 'Subtitle', hero: 'Hero', gradient: 'Gradient', statement: 'Statement', editorial: 'Editorial', neon: 'Neon', kicker: 'Kicker' };
export const lookNames = Object.keys(textLooks) as TextLook[];
/** What choosing a look sets on a text's style: everything the look says, and nothing left over from the one before. */
export const lookStyle = (look: TextLook): Partial<LayerStyle> => { const preset: LayerStyle = textLooks[look];
  return { ...preset, background: preset.background, stroke: preset.stroke, strokeWidth: preset.strokeWidth ?? 0, accent: preset.accent, uppercase: preset.uppercase ?? false, radius: preset.radius }; };
/** The look a text wears now, when it is one of them as it comes. */
export const lookOf = (style: LayerStyle): TextLook | null => lookNames.find(look => { const preset = textLooks[look] as Record<string, unknown>; return Object.entries(preset).every(([key, value]) => key === 'size' || JSON.stringify((style as Record<string, unknown>)[key]) === JSON.stringify(value)); }) ?? null;
