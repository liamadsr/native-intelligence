import type { InspectorTab } from './Inspector';

/**
 * What the Studio puts in the app's one right column, in the chat's place (the design, 12-30: "the right column holds
 * one thing at a time: the chat, or the settings of what's picked"). Close, Esc or a tab of the column gives the chat back.
 *
 *   details, cost   the video's facts and charges (any tab)
 *   scene, cast     the scene or the cast member picked
 *   settings        the Timeline's settings: of the picked thing, else the tab last used (⌥⌘0)
 *   media           the Timeline's own files (⌥⌘B)
 *   tool            a check's results or the product's screens, drawn by the Timeline (./SideTool.tsx)
 */
export type StudioPanel = 'details' | 'cost' | 'scene' | 'cast' | 'settings' | 'media' | 'tool';

/** The settings' tabs in their order, and every tab by its name. Zoom has no chip: a picked zoom opens it. */
export const panelTabs = ['background', 'clip', 'motion', 'presenter', 'audio', 'cursor', 'transcript'] as const satisfies readonly InspectorTab[];
export const panelWords: Record<InspectorTab, string> = { background: 'Look', clip: 'Clip', motion: 'Motion', presenter: 'Camera', zoom: 'Zoom', audio: 'Sound', cursor: 'Cursor', transcript: 'Words' };
