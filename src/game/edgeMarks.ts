// Edge markers for the floor tiles Fold Mode's preview lights that cannot be seen: those off the window (a narrow or 4:3 window
// frames a puzzle with less to the sides than a wide one, and a fold that joins the next section's walkway lights tiles beyond
// the frame) and those under the panel or a caption. Each unseen tile is pointed to from the nearest place that can be seen; the
// markers that land close together are one, with a count, so the player can add the marks to the panel's number. Pure maths on
// screen points (CSS px), so it is unit-tested.

export interface Pt { x: number; y: number }
export interface Rect { x0: number; y0: number; x1: number; y1: number }
/** A marker: where it stands, the way its arrow points (radians, screen coordinates: 0 is right, a quarter turn is down) and how many tiles it stands for. */
export interface Mark extends Pt { angle: number; n: number }

export const EDGE = {
  /** A tile this close to the edge of the window, or to the panel, counts as unseen (its square would be cut). */
  pad: 10,
  /** How far inside the window the markers stand, and how close markers must be to become one. */
  inset: 30,
  merge: 90,
};

const inside = (p: Pt, r: Rect, pad = 0) => p.x > r.x0 - pad && p.x < r.x1 + pad && p.y > r.y0 - pad && p.y < r.y1 + pad;

type Boxes = readonly { min: readonly number[]; max: readonly number[] }[];
interface World3 { x: number; y: number; z: number }

/** The middle of the top of each box (a point on its top face). */
const tops = (boxes: Boxes): World3[] => boxes.map((b) => ({ x: (b.min[0] + b.max[0]) / 2, y: b.max[1], z: (b.min[2] + b.max[2]) / 2 }));

/**
 * Where a caption for a group stands: the middle of its top surface (the boxes whose tops are within a metre of the highest), as a
 * world point. null when there are no boxes.
 */
export function topCentre(boxes: Boxes): World3 | null {
  if (!boxes.length) return null;
  const top = Math.max(...boxes.map((b) => b.max[1]));
  const flat = tops(boxes.filter((b) => b.max[1] > top - 1));
  const n = flat.length;
  return { x: flat.reduce((s, p) => s + p.x, 0) / n, y: top, z: flat.reduce((s, p) => s + p.z, 0) / n };
}

/**
 * The point on the tops of `boxes` that is farthest from the tops of `others` (the end of a bridge that the turned bridge does not
 * cover), or null when every one lies within `least` metres of one of them: the group is where it was (a cube that rolls about its middle).
 */
export function awayFrom(boxes: Boxes, others: Boxes, least = 2.5): World3 | null {
  const from = tops(boxes);
  const to = tops(others);
  let best: World3 | null = null;
  let far = least;
  for (const p of from) {
    const d = to.length ? Math.min(...to.map((q) => Math.hypot(p.x - q.x, p.y - q.y, p.z - q.z))) : Infinity;
    if (d >= far) {
      far = d;
      best = p;
    }
  }
  return best;
}

/** The captions of the preview that can be shown: those that can be seen, and the 'now' caption left out when it would stand on the other (a group that turns about its own middle). */
export function visibleCaptions<T extends { x: number; y: number; kind: 'now' | 'then' }>(
  captions: readonly T[], view: { width: number; height: number }, covered: readonly Rect[], apart = 70,
): T[] {
  const seenOnes = captions.filter((c) => seen(c, view, covered, 4));
  const then = seenOnes.find((c) => c.kind === 'then');
  return seenOnes.filter((c) => !(c.kind === 'now' && then && Math.hypot(c.x - then.x, c.y - then.y) < apart));
}

/** True when a tile at `p` can be seen: inside the window (less `pad`) and under none of the `covered` rectangles. */
export function seen(p: Pt, view: { width: number; height: number }, covered: readonly Rect[], pad = EDGE.pad): boolean {
  if (p.x < pad || p.y < pad || p.x > view.width - pad || p.y > view.height - pad) return false;
  return !covered.some((r) => inside(p, r, pad));
}

/** How many of `points` can be seen, and the markers for the rest. */
export function edgeMarks(points: readonly Pt[], view: { width: number; height: number }, covered: readonly Rect[]): { seen: number; marks: Mark[] } {
  const { inset, merge } = EDGE;
  const clampX = (x: number) => Math.min(view.width - inset, Math.max(inset, x));
  const clampY = (y: number) => Math.min(view.height - inset, Math.max(inset, y));
  let visible = 0;
  const marks: Mark[] = [];
  for (const p of points) {
    if (seen(p, view, covered)) {
      visible++;
      continue;
    }
    // the nearest place of the window that is not covered, from where the tile would be
    let m = { x: clampX(p.x), y: clampY(p.y) };
    for (let again = 0; again < 4 && covered.some((r) => inside(m, r, inset * 0.5)); again++) {
      const r = covered.find((c) => inside(m, c, inset * 0.5))!;
      // out of the rectangle by each of its four sides, as far as the window allows; of those that get clear, the nearest to the tile
      const ways = [
        { x: m.x, y: clampY(r.y0 - inset) },
        { x: m.x, y: clampY(r.y1 + inset) },
        { x: clampX(r.x0 - inset), y: m.y },
        { x: clampX(r.x1 + inset), y: m.y },
      ];
      const clear = ways.filter((w) => !covered.some((c) => inside(w, c, inset * 0.5)));
      const pick = (clear.length ? clear : ways).sort((u, v) => Math.hypot(u.x - p.x, u.y - p.y) - Math.hypot(v.x - p.x, v.y - p.y))[0];
      m = pick;
    }
    const angle = Math.atan2(p.y - m.y, p.x - m.x);
    const near = marks.find((k) => Math.hypot(k.x - m.x, k.y - m.y) < merge);
    if (near) {
      const n = near.n + 1; // (the marker stands at the middle of its tiles, and points at the middle of them)
      near.x = (near.x * near.n + m.x) / n;
      near.y = (near.y * near.n + m.y) / n;
      near.angle = Math.atan2((Math.sin(near.angle) * near.n + Math.sin(angle)) / n, (Math.cos(near.angle) * near.n + Math.cos(angle)) / n);
      near.n = n;
    } else marks.push({ ...m, angle, n: 1 });
  }
  return { seen: visible, marks };
}
