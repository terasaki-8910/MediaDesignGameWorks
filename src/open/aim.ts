// Which ring a thread would take, from where the camera looks.
import type { OpenWorld } from './world.ts';
import { dot3, sub3, unit3 } from './geom.ts';

/**
 * Among the rings that are valid for the chest (range, line of sight, requires), the one whose direction from the
 * camera makes the smallest angle with `camForward`, if that angle is at most `maxAngleDeg`; otherwise null.
 */
export function pickAnchor(
  world: OpenWorld,
  chest: readonly number[],
  camPos: readonly number[],
  camForward: readonly number[],
  maxAngleDeg = 20,
): string | null {
  const f = unit3(camForward);
  if (f[0] === 0 && f[1] === 0 && f[2] === 0) return null;
  let best: string | null = null;
  let bestAngle = Infinity;
  for (const a of world.level.anchors) {
    if (!world.anchorReach(chest, a.id).ok) continue;
    const d = unit3(sub3(world.anchorPos(a.id), camPos));
    if (d[0] === 0 && d[1] === 0 && d[2] === 0) continue;
    const angle = Math.acos(Math.max(-1, Math.min(1, dot3(d, f))));
    if (angle < bestAngle) {
      bestAngle = angle;
      best = a.id;
    }
  }
  return best !== null && bestAngle <= (maxAngleDeg * Math.PI) / 180 ? best : null;
}
