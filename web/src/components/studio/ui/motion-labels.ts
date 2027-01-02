import type { MotionProperty } from '@/lib/studio/engine/contracts';

export const motionPropertyLabels: Record<MotionProperty, string> = {
  x: 'Left and right',
  y: 'Up and down',
  width: 'Width',
  height: 'Height',
  scale: 'Zoom',
  tiltX: 'Tilt',
  tiltY: 'Tilt sideways',
  rotateZ: 'Turn',
  opacity: 'See-through',
};
