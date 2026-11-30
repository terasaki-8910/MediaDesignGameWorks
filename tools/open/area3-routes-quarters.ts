// The bot routes of the SW and NE quarters of area 3 (src/open/levels/area3-sw.ts, area3-ne.ts): each is a list of `RouteStep`s for `runRoute`
// (src/open/bot.ts). The tests (tests/open/area3-sw.test.ts, area3-ne.test.ts) and the map tool (tools/open/mapshot.ts) import them, so the route
// that is drawn is the route that is proved. Deterministic.
import type { RouteStep } from '../../src/open/bot.ts';
import type { LevelDef, ObjectiveDef, V3 } from '../../src/open/types.ts';
import type { OpenWorld } from '../../src/open/world.ts';
import { FACE_Z, ledge, quarterNE, type NeLedge } from '../../src/open/levels/area3-ne.ts';
import { quarterSW, SW } from '../../src/open/levels/area3-sw.ts';
import type { MapRoute } from './mapshot.ts';

// --- composing a level -----------------------------------------------------------------------------------------------------------------

/**
 * `base` with the SW and NE quarters added, lists concatenated. A quarter that `base` already has (the box `sw_bank`, the box `ne_wall`) is not
 * added again, so this keeps working once area3.ts builds its level from these parts.
 */
export function composeQuarters(base: LevelDef): LevelDef {
  const has = (id: string): boolean => base.boxes.some((b) => b.id === id);
  const parts = [...(has('sw_bank') ? [] : [quarterSW()]), ...(has('ne_wall') ? [] : [quarterNE()])];
  if (parts.length === 0) return base;
  return {
    ...base,
    boxes: [...base.boxes, ...parts.flatMap((p) => p.boxes)],
    groups: [...base.groups, ...parts.flatMap((p) => p.groups)],
    handles: [...base.handles, ...parts.flatMap((p) => p.handles)],
    anchors: [...base.anchors, ...parts.flatMap((p) => p.anchors)],
    objectives: [...base.objectives, ...parts.flatMap((p) => p.objectives)],
  };
}

/** `level` without the boxes of the groups `ids` (and the groups themselves): a world in which that clockwork or fold does not exist. */
export function withoutGroups(level: LevelDef, ids: string[]): LevelDef {
  const drop = new Set(ids);
  return { ...level, boxes: level.boxes.filter((b) => !(b.group !== undefined && drop.has(b.group))), groups: level.groups.filter((g) => !drop.has(g.id)), handles: level.handles.filter((h) => !drop.has(h.controls)) };
}

export type { ObjectiveDef };

// --- waiting for a clock ------------------------------------------------------------------------------------------------------------------

/** A clock group rests at state `state` and has at least `ms` of the rest left. */
export const resting =
  (group: string, state: number, ms: number) =>
  (w: OpenWorld): boolean => {
    const c = w.clockInfo(group);
    return c.state === state && !c.moving && c.dwellLeftMs >= ms;
  };

const wait = (group: string, state: number, ms: number): RouteStep => ({ kind: 'waitFor', until: resting(group, state, ms), label: `${group} at rest ${state}`, timeout: 60 });

// --- SW: the canal and the lock -------------------------------------------------------------------------------------------------------------

const { l1, l2, lower, upper } = SW;
/** The x of the terrace's east strip (between the upper block and the lower block's east edge) and the z of its south strip. */
const STRIP_X = (lower.x1 + upper.x1) / 2;
const STRIP_Z = (upper.z1 + lower.z1) / 2;
const mid = (a: number, b: number): number => (a + b) / 2;

/**
 * From the hub's stub down the stair to the bank; ride A to the middle, jump to B, ride B to the island; L1 to the terrace; past the pusher along the east
 * strip and west along the south strip; L2 to its upper rest; a walk jump to the top and the keystone.
 */
export function swRoute(): RouteStep[] {
  const l1x = mid(l1.x0, l1.x1);
  const l2x = mid(l2.x0, l2.x1);
  const kx = mid(upper.x0, upper.x1);
  return [
    // the stair (nine 0.4 m steps) and the bank
    { kind: 'go', to: [-40, 3.6, 22], tol: 1.5 },
    { kind: 'go', to: [-50, 2, 28], tol: 1 },
    // slider A: wait for its rest at the bank (2.2 s), step on, ride it west
    { kind: 'go', to: [SW.bankW + 1.5, 2, 30], tol: 0.4 },
    wait('g_sa', 0, 1300),
    { kind: 'go', to: [SW.bankW - 2, 2, 30], tol: 0.5 },
    wait('g_sa', 1, 1200),
    // the 2 m gap from A's west edge to B
    { kind: 'go', to: [SW.bankW - SW.travel - 0.5, 2, 30], tol: 0.4 },
    { kind: 'jump', toward: [SW.bankW - SW.travel - 7.5, 2, 30], coyote: 1 },
    // ride B to the island, step off
    wait('g_sb', 0, 800),
    { kind: 'go', to: [SW.islandE - 4, 2, 30], tol: 1 },
    // L1: along the island to the well, wait for its rest, step on, ride up, step off onto the terrace's east strip
    { kind: 'go', to: [SW.islandE - 2, 2, 45], tol: 1 },
    { kind: 'go', to: [SW.islandE - 2, 2, 55], tol: 0.6 },
    wait('g_l1', 0, 1300),
    { kind: 'go', to: [l1x, 2, 55], tol: 0.5 },
    wait('g_l1', 1, 1000),
    { kind: 'go', to: [STRIP_X, 14, 55], tol: 0.4 },
    // the pusher: wait for its rest in the slot, then sprint past the slot's mouth
    { kind: 'go', to: [STRIP_X, 14, 59], tol: 0.4, stop: true },
    wait('g_pusher', 0, 1600),
    { kind: 'go', to: [STRIP_X, 14, 70], tol: 0.6, sprint: true },
    // west along the south strip to L2: wait for its rest, step on, ride up, jump the 2 m gap to the top, the keystone
    { kind: 'go', to: [STRIP_X, 14, STRIP_Z], tol: 0.6 },
    { kind: 'go', to: [l2x, 14, STRIP_Z], tol: 0.4 },
    wait('g_l2', 0, 1300),
    { kind: 'go', to: [l2x, 14, 78.5], tol: 0.5 },
    wait('g_l2', 1, 1100),
    { kind: 'go', to: [l2x, 30, 77], tol: 0.5 },
    { kind: 'jump', toward: [l2x, 30, 70], coyote: 1 },
    { kind: 'go', to: [kx, 30, 63], tol: 0.5 },
    { kind: 'expect', objective: 'k_sw' },
  ];
}

/** From the stub to the crane behind the lock tower: A and B, then round the north of the tower along the island. */
export function swCraneRoute(): RouteStep[] {
  const crossing: RouteStep[] = swRoute().slice(0, 10); // up to B's rest on the island
  const cx = mid(SW.islandW, lower.x0);
  return [
    ...crossing,
    { kind: 'go', to: [-100, 2, 40], tol: 1.5 },
    { kind: 'go', to: [cx, 2, 44], tol: 1.5 },
    { kind: 'go', to: [cx, 2, 64], tol: 0.8 },
    { kind: 'expect', objective: 'c_sw' },
  ];
}

// --- NE: the folded street ------------------------------------------------------------------------------------------------------------

/** The z the bot climbs along: 3 m out of the face, inside every ledge (the shallowest is 4 m deep). */
const RZ = -89;

/** A jump and a mantle up the side face of `to`, from `from`, which overlaps it: `dir` is the direction of `to` from the standing place (+1 east, -1 west). */
function climb(from: NeLedge, to: NeLedge, dir: 1 | -1): RouteStep[] {
  const x = dir > 0 ? to.x0 - 0.6 : to.x1 + 0.6;
  return [
    { kind: 'go', to: [x, from.top, RZ], tol: 0.25, stop: true },
    { kind: 'jump', toward: [dir > 0 ? to.x0 + 2.5 : to.x1 - 2.5, to.top, RZ] },
  ];
}

/** A walking or sprinting jump over the gap between `from` and `to` (which do not overlap), run from `run` m behind the edge. */
function gap(from: NeLedge, to: NeLedge, dir: 1 | -1, o: { sprint?: boolean; run?: number } = {}): RouteStep[] {
  const edge = dir > 0 ? from.x1 : from.x0;
  const behind = edge - dir * (o.run ?? 5);
  return [
    { kind: 'go', to: [behind, from.top, RZ], tol: 0.4, stop: true },
    { kind: 'jump', toward: [dir > 0 ? to.x0 + 3 : to.x1 - 3, to.top, RZ], coyote: 2, sprint: o.sprint ?? false },
  ];
}

/**
 * From the hub's stub east down the stair, north along the street to the wall, up the lower half (a doorstep, a ledge, the zip to the second, then the
 * ledges east to P), the fold R1 (turned from P), across the slab, up the upper half west and east to the last ledge, the second zip to the wall's top, the keystone.
 * `skip.r1` leaves the turn out (the route then fails at the slab).
 */
export function neRoute(skip: { r1?: boolean } = {}): RouteStep[] {
  const L_ = (id: string): NeLedge => ledge(id);
  const [s0, a1, a2, a3, a4, a5, a6, a7, a8, a9, p] = ['ne_s0', 'ne_a1', 'ne_a2', 'ne_a3', 'ne_a4', 'ne_a5', 'ne_a6', 'ne_a7', 'ne_a8', 'ne_a9', 'ne_p'].map(L_);
  const [q0, q1, q2, q3, q4, q5, q6, q7, q8, q9, q10, q11] = ['ne_q0', 'ne_q1', 'ne_q2', 'ne_q3', 'ne_q4', 'ne_q5', 'ne_q6', 'ne_q7', 'ne_q8', 'ne_q9', 'ne_q10', 'ne_q11'].map(L_);
  const steps: RouteStep[] = [
    // east down the stair (14 steps of 0.4 m), north along the approach to the street, along the street to the doorstep
    { kind: 'go', to: [40, 3.6, -22], tol: 1.5 },
    { kind: 'go', to: [51, 0, -24], tol: 1.2 },
    { kind: 'go', to: [51, 0, -70], tol: 1.5, sprint: true },
    { kind: 'go', to: [46.5, 0, -84], tol: 1 },
    // the doorstep (a 1.4 m mantle), then the first ledge
    { kind: 'go', to: [46.5, 1.4, -90], tol: 0.5 },
    ...climb(s0, a1, 1),
    // the first zip-mantle: from a1's south edge up the face of a2
    { kind: 'go', to: [55.5, a1.top, FACE_Z + a1.d - 0.7], tol: 0.4, stop: true },
    { kind: 'zip', anchor: 'a_ne1' },
    ...climb(a2, a3, 1),
    // a3 -> a4: the 6 m sprint gap
    { kind: 'go', to: [60.5, a3.top, RZ], tol: 0.4, stop: true },
    { kind: 'jump', toward: [a4.x0 + 3, a4.top, RZ], coyote: 2, sprint: true },
    ...climb(a4, a5, 1),
    ...climb(a5, a6, 1),
    ...climb(a6, a7, 1),
    ...climb(a7, a8, -1),
    ...climb(a8, a9, 1),
    ...climb(a9, p, -1),
    // the fold: the handle is 5 m from the slab's foot
    { kind: 'go', to: [p.x0 + 5.5, p.top, RZ], tol: 0.4, stop: true },
  ];
  if (!skip.r1) steps.push({ kind: 'turn', dir: 1 });
  steps.push(
    // across the slab (laid flat: 0.4 m above P), onto Q
    { kind: 'go', to: [p.x0 - 3, p.top + 0.4, -90], tol: 0.6 },
    { kind: 'go', to: [q0.x1 - 2, q0.top, -90], tol: 0.6 },
    // the upper half
    ...climb(q0, q1, -1),
    ...gap(q1, q2, -1),
    ...climb(q2, q3, -1),
    ...climb(q3, q4, 1),
    ...climb(q4, q5, 1),
    ...climb(q5, q6, 1),
    ...gap(q6, q7, 1),
    ...climb(q7, q8, 1),
    ...climb(q8, q9, -1),
    ...climb(q9, q10, -1),
    ...climb(q10, q11, -1),
    // the second zip-mantle: from q11 up the wall's face to its top; then to the keystone
    { kind: 'go', to: [60.5, q11.top, RZ], tol: 0.4, stop: true },
    { kind: 'zip', anchor: 'a_ne2' },
    { kind: 'go', to: [70, 70, -93.5], tol: 0.6 },
    { kind: 'expect', objective: 'k_ne' },
  );
  return steps;
}

// --- the routes the map tool draws -------------------------------------------------------------------------------------------------------------

export const routes: MapRoute[] = [
  { id: 'SW to k_sw', steps: swRoute(), start: [-26, 6, 22], maxSeconds: 240 },
  { id: 'NE to k_ne', steps: neRoute(), start: [28, 6, -21], maxSeconds: 400 },
];

export type { V3 };
