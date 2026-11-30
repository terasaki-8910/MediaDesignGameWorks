// The bot routes of area 3: each is a list of `RouteStep`s for `runRoute` (src/open/bot.ts). The tests (tests/open/area3*.test.ts)
// and the map tool (tools/open/mapshot.ts --routes) both import them, so the route that is drawn is the route that is proved.
// Coordinates are for the level in src/open/levels/area3.ts; every route is deterministic.
import type { RouteStep } from '../../src/open/bot.ts';
import type { OpenWorld } from '../../src/open/world.ts';
import type { PlayerState } from '../../src/open/physics.ts';
import type { MapRoute } from './mapshot.ts';

// --- from the spawn to the hub ----------------------------------------------------------------------------------------------

/** The spawn deck, down the ten steps of the bridge, onto the plaza. */
export const toHub: RouteStep[] = [
  { kind: 'go', to: [0, 10, 72], sprint: true },
  { kind: 'go', to: [0, 7.2, 40], sprint: true, tol: 1.5 },
  { kind: 'go', to: [0, 6, 22], sprint: true, tol: 1 },
];

// --- NW: the fold workshop, from the plaza's NW corner to the keystone k_nw ---------------------------------------------------

/** D is lowered from the yard, T is turned twice to face the tower, S is opened from L1, A is ridden. `skip` leaves a fold out. */
export function nwRoute(skip: { d?: boolean; t?: boolean; s?: boolean; a?: boolean } = {}): RouteStep[] {
  const steps: RouteStep[] = [];
  // the plaza's NW corner, west along the first bridge, north along the second, into the yard
  steps.push({ kind: 'go', to: [-36, 6, -21] });
  steps.push({ kind: 'go', to: [-37, 6, -32], tol: 1 });
  steps.push({ kind: 'go', to: [-47, 6, -46], tol: 1 });
  // D: the handle in the yard's SW corner of the hinge; lower the bridge and cross it
  steps.push({ kind: 'go', to: [-50.2, 6, -47.5], tol: 0.4, stop: true });
  if (!skip.d) steps.push({ kind: 'turn', dir: 1 });
  steps.push({ kind: 'go', to: [-51, 6, -44], tol: 0.5 });
  steps.push({ kind: 'go', to: [-58, 6, -44], tol: 0.8 });
  steps.push({ kind: 'go', to: [-67.5, 6, -44], tol: 0.8 });
  // T: two quarter turns from the landing, then a short jump onto the foot of the stair
  steps.push({ kind: 'go', to: [-67, 6, -41.6], tol: 0.4, stop: true });
  if (!skip.t) {
    steps.push({ kind: 'turn', dir: 1 });
    steps.push({ kind: 'turn', dir: 1 });
  }
  steps.push({ kind: 'go', to: [-66, 6, -44], tol: 0.8 });
  steps.push({ kind: 'go', to: [-69.4, 6, -44], tol: 0.5 });
  steps.push({ kind: 'jump', toward: [-75, 6.4, -44], coyote: 2 });
  // up the stair (6 m) and across the 3.9 m walk gap to L1
  steps.push({ kind: 'go', to: [-84.2, 12, -44], tol: 0.4 });
  steps.push({ kind: 'jump', toward: [-91, 12, -44], sprint: true, coyote: 2 });
  // S: its handle is on L1 (open it now, or come back down for it)
  steps.push({ kind: 'go', to: [-91.8, 12, -45.5], tol: 0.4, stop: true });
  if (!skip.s) steps.push({ kind: 'turn', dir: 1 });
  // three jump + mantle steps of 3 m, then the arm pillar
  steps.push({ kind: 'go', to: [-93.3, 12, -49.6], tol: 0.25, stop: true });
  steps.push({ kind: 'jump', toward: [-93.3, 15, -51.5] });
  steps.push({ kind: 'go', to: [-93.3, 15, -52.6], tol: 0.25, stop: true });
  steps.push({ kind: 'jump', toward: [-93.3, 18, -54.5] });
  steps.push({ kind: 'go', to: [-93.3, 18, -55.6], tol: 0.25, stop: true });
  steps.push({ kind: 'jump', toward: [-93.3, 21, -57.5] });
  steps.push({ kind: 'go', to: [-93.3, 21, -58.6], tol: 0.25, stop: true });
  steps.push({ kind: 'jump', toward: [-93.3, 24, -60.5] });
  // A: step onto the arm, ride a quarter turn north, walk to L2
  steps.push({ kind: 'go', to: [-91.6, 24.4, -62], tol: 0.4, stop: true });
  if (!skip.a) steps.push({ kind: 'turn', dir: 1 });
  steps.push({ kind: 'go', to: [-93.3, 24.4, -72], tol: 0.8 });
  steps.push({ kind: 'go', to: [-94.5, 24, -77], tol: 0.6 });
  // the stair: 54 steps up the tower face, then west onto the tower top and the keystone
  steps.push({ kind: 'go', to: [-94.8, 48, -106.3], tol: 0.4, timeout: 60 });
  steps.push({ kind: 'go', to: [-98, 48, -106.3], tol: 0.5 });
  steps.push({ kind: 'go', to: [-99, 48, -100], tol: 0.5 });
  steps.push({ kind: 'expect', objective: 'k_nw' });
  return steps;
}

// --- SE: the rooftop avenue, from the plaza's SE corner to the keystone k_se ---------------------------------------------------

/** The roofs, the swing over the avenue, the sprint gap, two zip-mantles, the spiral. */
export function seRoute(): RouteStep[] {
  return [
    // the bridge: east, south, five steps up onto roof 1
    { kind: 'go', to: [35, 6, 21], tol: 1 },
    { kind: 'go', to: [35, 6, 38], tol: 1 },
    { kind: 'go', to: [35, 8, 47], tol: 1 },
    { kind: 'go', to: [39.4, 8, 52], tol: 0.4 },
    // roof 1 -> 2: a 3 m gap, 2.5 m up
    { kind: 'jump', toward: [46, 10.5, 52], coyote: 2 },
    // roof 2 -> 3: touching, 2.5 m up (jump + mantle)
    { kind: 'go', to: [51.4, 10.5, 52], tol: 0.25, stop: true },
    { kind: 'jump', toward: [54, 13, 52] },
    // roof 3 -> 4: a 2 m gap, 3 m up
    { kind: 'go', to: [60.4, 13, 52], tol: 0.4 },
    { kind: 'jump', toward: [65, 16, 52], coyote: 2 },
    // the avenue: a swing from the lamp bracket, released on the way up the far side
    { kind: 'go', to: [67, 16, 58.2], tol: 0.3, stop: true },
    { kind: 'swing', anchor: 'a_lamp', toward: [68, 18, 80], steer: 1, release: (_w: OpenWorld, p: PlayerState) => p.feet[2] > 71 },
    // roof 5 -> 6: a sprint gap of 5.2 m, 3 m up, caught with a mantle
    { kind: 'go', to: [78, 18, 82], tol: 0.8 },
    { kind: 'go', to: [92, 18, 82], sprint: true, tol: 1.2 },
    { kind: 'jump', toward: [104, 21, 82], sprint: true, coyote: 3 },
    // roof 6 -> the dome tower: a zip-mantle over 9.4 m
    { kind: 'go', to: [105, 21, 75.5], tol: 0.5, stop: true },
    { kind: 'zip', anchor: 'a_dome' },
    // round the drum to its north face, then the second zip-mantle up to the drum
    { kind: 'go', to: [96, 26, 62], tol: 0.8 },
    { kind: 'go', to: [96, 26, 47.5], tol: 0.8 },
    { kind: 'go', to: [99.5, 26, 47.2], tol: 0.4, stop: true },
    { kind: 'zip', anchor: 'a_drum' },
    // the spiral of 1.4 m steps round the lantern, a 0.4 m step up onto its top, the keystone
    { kind: 'go', to: [103, 35.4, 51.5], tol: 0.4 },
    { kind: 'go', to: [106.5, 36.8, 52], tol: 0.4 },
    { kind: 'go', to: [106.5, 38.2, 58], tol: 0.4 },
    { kind: 'go', to: [103, 39.6, 58.5], tol: 0.4 },
    { kind: 'go', to: [103, 40, 55.5], tol: 0.4 },
    { kind: 'expect', objective: 'k_se' },
  ];
}

/** The street's four 1.2 m steps up to roof 1, from the street at x 31.2 (north into the first step, then east along them). */
const streetToRoof1: RouteStep[] = [
  { kind: 'go', to: [31.2, 2, 66], tol: 1 },
  { kind: 'go', to: [31.2, 2, 64.3], tol: 0.5 },
  { kind: 'go', to: [31.2, 3.2, 61.5], tol: 0.4 },
  { kind: 'go', to: [33.7, 4.4, 61.5], tol: 0.4 },
  { kind: 'go', to: [36.2, 5.6, 61.5], tol: 0.4 },
  { kind: 'go', to: [38.7, 6.8, 61.5], tol: 0.4 },
  { kind: 'go', to: [38.7, 8, 57], tol: 0.6 },
];

/** Back from the lantern: down the spiral, a drop to the dome roof, its east strip and a sprint jump down to roof 6 and roof 5, off roof 5's edge onto the street, the steps up to roof 1, the bridge. */
export function seBack(): RouteStep[] {
  return [
    { kind: 'go', to: [103, 39.6, 58.5], tol: 0.5 },
    { kind: 'go', to: [103, 26, 62.5], tol: 0.8 },
    { kind: 'go', to: [109, 26, 62.5], tol: 0.6 },
    { kind: 'go', to: [109, 26, 46], tol: 0.5 },
    { kind: 'jump', toward: [108.8, 21, 82], sprint: true, coyote: 2 },
    { kind: 'go', to: [102, 21, 82], tol: 0.8 },
    { kind: 'jump', toward: [90, 18, 82], sprint: true, coyote: 2 },
    { kind: 'go', to: [68, 18, 78], tol: 1 },
    { kind: 'go', to: [66, 2, 70], tol: 1.5 },
    { kind: 'go', to: [41, 2, 66], tol: 1.5 },
    ...streetToRoof1,
    { kind: 'go', to: [35, 8, 47], tol: 1 },
    { kind: 'go', to: [35, 6, 38], tol: 1 },
    { kind: 'go', to: [35, 6, 21], tol: 1 },
    { kind: 'go', to: [20, 6, 22], tol: 1 },
    { kind: 'go', to: [-22, 6, 22], tol: 1.5 },
    { kind: 'go', to: [-22, 6, -22], tol: 1.5 },
  ];
}

/** One run from the spawn: the hub, the SE keystone, back to the hub, then the NW keystone. */
export function bothKeystones(): RouteStep[] {
  return [...toHub, ...seRoute(), ...seBack(), ...nwRoute()];
}

// --- the cranes of this run ---------------------------------------------------------------------------------------------------

/** From bridge step 3: over the 1.2 m wall, the 3 m gap, a swing over the side gap, a zip up the arch, the crane on its top. */
export const craneArch: RouteStep[] = [
  { kind: 'go', to: [-6.4, 8.8, 58.5], tol: 0.3, stop: true },
  { kind: 'jump', toward: [-8, 10, 58.5] },
  { kind: 'go', to: [-11.6, 8.8, 58.5], tol: 0.4 },
  { kind: 'jump', toward: [-17, 8.8, 58.5], coyote: 2 },
  { kind: 'go', to: [-18, 8.8, 56.7], tol: 0.3, stop: true },
  { kind: 'swing', anchor: 'a_side', toward: [-18, 8.8, 38], steer: 1, release: (_w: OpenWorld, p: PlayerState) => p.feet[2] < 46 },
  { kind: 'go', to: [-19, 8.8, 39], tol: 0.5, stop: true },
  { kind: 'zip', anchor: 'a_arch' },
  { kind: 'go', to: [-19, 17, 34], tol: 0.5 },
  { kind: 'expect', objective: 'c_arch' },
];

/** From bridge step 7: step off the west edge onto the ledge, take the crane, walk round to the far end of the steps and climb back to the bridge. */
export const craneUnder: RouteStep[] = [
  { kind: 'go', to: [-5, 2.4, 40], tol: 0.8 },
  { kind: 'go', to: [0, 2.4, 41], tol: 0.5 },
  { kind: 'expect', objective: 'c_under' },
  { kind: 'go', to: [0, 2.4, 44.5], tol: 0.8 },
  { kind: 'go', to: [15, 2.4, 44.5], tol: 0.8 },
  { kind: 'go', to: [15, 2.4, 40], tol: 0.6 },
  { kind: 'go', to: [11.7, 3.6, 40], tol: 0.4 },
  { kind: 'go', to: [8.2, 4.8, 40], tol: 0.4 },
  { kind: 'go', to: [4.7, 6, 40], tol: 0.4 },
  { kind: 'go', to: [1, 7.2, 40], tol: 0.5 },
];

/** From the landing P_E: onto T's north flank, off T's edge onto the workshop floor, the crane under T, then the four 1.2 m steps up to the yard. */
export const craneNW: RouteStep[] = [
  { kind: 'go', to: [-66, 6, -47], tol: 0.8 },
  { kind: 'go', to: [-69.4, 6, -47], tol: 0.5 },
  { kind: 'jump', toward: [-74, 6, -47], coyote: 2 },
  { kind: 'go', to: [-78.5, 6, -49.3], tol: 0.4 },
  { kind: 'go', to: [-78.5, 0, -52.5], tol: 0.8 },
  { kind: 'go', to: [-78.5, 0, -44], tol: 0.6 },
  { kind: 'expect', objective: 'c_nw' },
  { kind: 'go', to: [-56, 0, -23.5], tol: 0.8 },
  { kind: 'go', to: [-50.6, 1.2, -23.5], tol: 0.4 },
  { kind: 'go', to: [-49, 2.4, -26.5], tol: 0.4 },
  { kind: 'go', to: [-49, 3.6, -29.5], tol: 0.4 },
  { kind: 'go', to: [-49, 4.8, -32.5], tol: 0.4 },
  { kind: 'go', to: [-49, 6, -37], tol: 0.6 },
];

/** From roof 2: jump + mantle up the 3 m chimney and take the crane. */
export const craneChimney: RouteStep[] = [
  { kind: 'go', to: [47, 10.5, 50.8], tol: 0.25, stop: true },
  { kind: 'jump', toward: [47, 13.5, 49] },
  { kind: 'expect', objective: 'c_chim' },
];

/** From roof 4: step off the south edge onto the balcony under the lamp, take the crane, mantle back up. */
export const craneBalcony: RouteStep[] = [
  { kind: 'go', to: [67.5, 16, 60.8], tol: 0.4 },
  { kind: 'go', to: [67.5, 14.8, 64], tol: 0.6 },
  { kind: 'go', to: [66.5, 14.8, 64], tol: 0.5 },
  { kind: 'expect', objective: 'c_balc' },
  { kind: 'go', to: [67.5, 14.8, 63], tol: 0.4 },
  { kind: 'go', to: [67.5, 16, 60.5], tol: 0.6 },
];

/** A missed jump from roof 1 to roof 2 lands on the street 6 m below; the bot walks to the four 1.2 m steps and climbs back onto roof 1. */
export const fallSE: RouteStep[] = [
  { kind: 'go', to: [41.4, 2, 52], tol: 0.7 },
  { kind: 'go', to: [41.4, 2, 66], tol: 1 },
  ...streetToRoof1,
];

/** A fall from the arrival trail's 3 m gap lands on the trail's floor; the bot walks to the ledge under the bridge and climbs back to the bridge. */
export const fallTrail: RouteStep[] = [
  { kind: 'go', to: [-18, 2.4, 62.5], tol: 0.8 },
  { kind: 'go', to: [-12, 2.4, 44], tol: 1 },
  { kind: 'go', to: [0, 2.4, 44.5], tol: 1 },
  { kind: 'go', to: [15, 2.4, 44.5], tol: 0.8 },
  { kind: 'go', to: [15, 2.4, 40], tol: 0.6 },
  { kind: 'go', to: [11.7, 3.6, 40], tol: 0.4 },
  { kind: 'go', to: [8.2, 4.8, 40], tol: 0.4 },
  { kind: 'go', to: [4.7, 6, 40], tol: 0.4 },
  { kind: 'go', to: [1, 7.2, 40], tol: 0.5 },
];

/** The routes the map tool draws: the way in, then each quarter from its corner of the plaza. */
export const routes: MapRoute[] = [
  { id: 'spawn to hub', steps: toHub, maxSeconds: 30 },
  { id: 'NW to k_nw', steps: nwRoute(), start: [-22, 6, -22], maxSeconds: 240 },
  { id: 'SE to k_se', steps: seRoute(), start: [22, 6, 22], maxSeconds: 240 },
  { id: 'both keystones', steps: bothKeystones(), maxSeconds: 400 },
  { id: 'crane arch', steps: craneArch, start: [-2, 8.8, 58.5], maxSeconds: 90 },
  { id: 'crane under the bridge', steps: craneUnder, start: [0, 7.2, 40], maxSeconds: 60 },
  { id: 'crane under T', steps: craneNW, start: [-67, 6, -44], maxSeconds: 90 },
  { id: 'crane chimney', steps: craneChimney, start: [47, 10.5, 53], maxSeconds: 30 },
  { id: 'crane under the lamp', steps: craneBalcony, start: [67.5, 16, 56], maxSeconds: 30 },
  { id: 'fall from roof 1, back up', steps: fallSE, start: [39, 8, 52], maxSeconds: 60 },
  { id: 'fall from the trail, back up', steps: fallTrail, start: [-18, 8.8, 58.5], maxSeconds: 60 },
];

