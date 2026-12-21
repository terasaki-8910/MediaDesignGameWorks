// The final level (`?stage=final`): area 1's fold, area 2's threads and clockwork, and area 3's free movement in one open
// world, on the floor of the background city. The level stands over the city's own streets (y = -96, the sheet's ground) and
// the streets are walked: the city's buildings are boxes for the physics (src/open/city.ts, baked into final-city.ts) with hooks
// on their eaves that a thread can take, so the player can drop to the street anywhere, swing from building to building, and
// ride the street lift back up to the hub. Three seals (印) are the keystones; with all three the spire's rings light, and its
// crown holds the gate.
//
// Axes: x east, y up, z south (north is -z). Metres. The plan, from above (the hub and the spire in the middle of the canyon's
// empty square, the city round it):
//
//            x -47            -11   0   10   21  30
//   z -59    W2 (-54)  (the seal of folding)
//   z -46     |  T: turntable  |   Hn (hub, -60)  | street lift (north edge, from the street up to the hub)
//   z -42    T (-60, turns)  W1 <- D <- Hw  [ spire core ]  He
//   z -30                     P1 <-- P0  Hs (hub, -60)
//   z -20                      |          ^ stair
//   z -5                      P2 --> P3   | SD (-44, the seal of crossing; the lift L from P3)   S (spawn, -56)
//   z 8
//
// STEP 1 (west): the drawbridge D and the turntable T, each with a handle that shows where its group would go before it turns.
// STEP 2 (south-west): three tethers in a row (P0 -> P1 -> P2 -> P3, each a thread to the far pad exactly), and the clockwork lift L.
// STEP 3 (north-west): the city: drop to the street, zip to the eaves of the long row west of the square, and from its roof to
//   the tall block beyond, whose roof holds the seal of the street.
import type { AnchorDef, BoxDef, GroupDef, HandleDef, LevelDef, ObjectiveDef, TetherDef, V3 } from '../types.ts';
import { block, deck, L, q, stairZ, v } from './area3-kit.ts';
import { FINAL_CITY } from './final-city.ts';
import { PIER_SHAFT_HALF, planSupports } from '../render.ts';
import type { CityBuilding } from '../city.ts';

/** The street: the city's ground. */
export const STREET = -96;
/** The top of the street's paving (streetPaving): a hair over the city's ground, which it covers. */
export const PAVE_TOP = STREET + 0.03;
/** Where tall masses of this level end at the bottom (under the street). */
const UNDER = STREET - 2;
/** The hub's deck, the spawn's, and the seals' heights. */
export const HUB = -60;
export const SPAWN_TOP = -56;
/** The spire's core and its crown. */
export const CORE = { x0: 0, x1: 10, z0: -41, z1: -31, top: -11 };
export const CROWN_TOP = -10;
/** The walkable street ends at these walls (the city curls up into the canyon's walls beyond z, and runs on in the haze beyond x). */
export const STREET_X: readonly [number, number] = [-200, 200];
export const STREET_Z: readonly [number, number] = [-150, 140];
/** The seed of the background city (src/stages/proto.json's visualTheme.city.seed): final-city.ts is baked from it. */
export const CITY_SEED = 5;
/** Hooks within this of a seal (horizontally) are left out: a thread from a building must not lift the player onto a seal's deck past its step. */
export const HOOK_CLEAR = 28;

interface Part {
  boxes: BoxDef[];
  groups: GroupDef[];
  handles: HandleDef[];
  anchors: AnchorDef[];
  objectives: ObjectiveDef[];
  tethers: TetherDef[];
}
const part = (p: Partial<Part> = {}): Part => ({ boxes: [], groups: [], handles: [], anchors: [], objectives: [], tethers: [], ...p });

/** A tall mass from under the street up to `top`. */
const tower = (id: string, x0: number, x1: number, z0: number, z1: number, top: number, o: Parameters<typeof block>[7] = {}): BoxDef =>
  block(id, x0, x1, UNDER, top, z0, z1, o);

// --- the hub, the spawn and the way between them ------------------------------------------------------------------------------

function hub(): Part {
  const boxes: BoxDef[] = [];
  const name = L('塔の広場', 'The spire\'s square');
  // the deck round the spire's core, in four strips (the core stands in the middle)
  boxes.push(deck('h_s', -11, 21, -31, -20, HUB, 1.5, { label: name }));
  boxes.push(deck('h_n', -11, 21, -52, -41, HUB, 1.5, { label: name }));
  boxes.push(deck('h_w', -11, CORE.x0, -41, -31, HUB, 1.5, { label: name }));
  boxes.push(deck('h_e', CORE.x1, 21, -41, -31, HUB, 1.5, { label: name }));
  // the spawn deck, and its stair down to the hub (ten risers of 0.4 m)
  boxes.push(deck('s_deck', 14, 30, -8, 8, SPAWN_TOP, 1.5, { label: L('到着の台', 'Arrival deck') }));
  boxes.push(...stairZ({ id: 's_stair', x0: 14, x1: 20, z: -20, dir: 1, n: 10, tread: 1.2, from: HUB, riser: 0.4 }));
  return part({ boxes });
}

// --- the street: its ground, the walls where it ends, and the lift back up to the hub -------------------------------------------

/** The street lift: a 6 m platform that rests on the street and at the hub's north edge. */
export const STREET_LIFT = { x0: 2, x1: 8, z0: -58.5, z1: -52.5, thick: 0.4 };

function street(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const objectives: ObjectiveDef[] = [];
  const [x0, x1] = STREET_X;
  const [z0, z1] = STREET_Z;
  // the ground: the city draws it
  boxes.push(block('st_ground', x0 - 5, x1 + 5, STREET - 4, STREET, z0 - 5, z1 + 5, { look: 'none', label: L('街路', 'The street') }));
  // the walls where the street ends: never drawn (the city curls up into its walls past them, or runs on into the haze)
  const hi = 60;
  boxes.push(block('st_wall_w', x0 - 5, x0, STREET, hi, z0 - 5, z1 + 5, { look: 'none' }));
  boxes.push(block('st_wall_e', x1, x1 + 5, STREET, hi, z0 - 5, z1 + 5, { look: 'none' }));
  boxes.push(block('st_wall_n', x0, x1, STREET, hi, z0 - 5, z0, { look: 'none' }));
  boxes.push(block('st_wall_s', x0, x1, STREET, hi, z1, z1 + 5, { look: 'none' }));
  // the lift, written at rest on the street (state 0); the second rest is level with the hub
  const L0 = STREET_LIFT;
  const top0 = STREET + L0.thick;
  boxes.push(block('st_lift', L0.x0, L0.x1, STREET, top0, L0.z0, L0.z1, { look: 'brass', group: 'g_street_lift', label: L('街の昇降機', 'Street lift') }));
  groups.push({
    id: 'g_street_lift', kind: 'clock', offsets: [v(0, 0, 0), v(0, q(HUB - top0), 0)], initial: 0, periodMs: 13000, dwellMs: 3500,
    label: L('街の昇降機', 'Street lift'),
  });
  // its guide posts, at the corners outside the platform
  for (const [i, x, z] of [[0, L0.x0 - 0.6, L0.z0 - 0.6], [1, L0.x1 + 0.1, L0.z0 - 0.6], [2, L0.x0 - 0.6, L0.z1 + 0.1], [3, L0.x1 + 0.1, L0.z1 + 0.1]] as const)
    boxes.push(block(`st_post${i}`, x, x + 0.5, STREET, HUB + 3, z, z + 0.5, { look: 'dark' }));
  objectives.push({ id: 'c_street', kind: 'crane', at: v(14, PAVE_TOP, -64), label: L('折り鶴(広場の下の通り)', 'Crane (the street under the square)') });
  return part({ boxes, groups, objectives });
}

// --- STEP 1: the fold (west) ------------------------------------------------------------------------------------------------------

/** The turntable: a 12 m deck, its centre, and a stair of 15 steps (0.8 m treads, 0.4 m risers) rising 6 m east at state 0. */
export const TURNTABLE = { cx: -41, cz: -36, half: 6, steps: 15, tread: 0.8, riser: 0.4, stairW: 1.4 };
/** The landing across the drawbridge, and the seal's deck north of the turntable. */
export const W1 = { x0: -32.3, x1: -23, z0: -42, z1: -30 };
export const W2 = { x0: -47, x1: -35, z0: -58, z1: -46, top: HUB + 6 };

function stepFold(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const handles: HandleDef[] = [];
  const objectives: ObjectiveDef[] = [];
  // D: the drawbridge, hinged on the hub's west edge; written lowered (state 0) across the 12 m to W1, it starts raised (state 1)
  boxes.push(block('f_d', W1.x1, -11, HUB - 0.6, HUB, -38, -34, { look: 'paving', group: 'g_d', label: L('跳ね橋', 'Drawbridge') }));
  groups.push({
    id: 'g_d', kind: 'turn', pivot: v(-11, HUB, -36), axis: 'z', states: [0, -1], initial: 1, durationMs: 1800,
    label: L('跳ね橋', 'Drawbridge'), stateLabels: [L('下ろした橋', 'Lowered'), L('上げた橋', 'Raised')],
  });
  handles.push({ id: 'h_d', at: v(-8, HUB + 1.3, -38.5), controls: 'g_d', label: L('跳ね橋の把手', 'Drawbridge handle') });
  // W1, the landing
  boxes.push(deck('f_w1', W1.x0, W1.x1, W1.z0, W1.z1, HUB, 1.5, { label: L('回転台の前庭', 'Turntable landing') }));
  // T: the turntable; its stair rises east at state 0 (towards W1, where nothing is), a quarter turn faces it north to W2
  const T = TURNTABLE;
  boxes.push(deck('f_t', T.cx - T.half, T.cx + T.half, T.cz - T.half, T.cz + T.half, HUB, 1, { look: 'paving', group: 'g_t', label: L('回転台', 'Turntable') }));
  for (let k = 1; k <= T.steps; k++) {
    const x0 = T.cx - T.half + T.tread * (k - 1);
    boxes.push(block(`f_t_s${String(k).padStart(2, '0')}`, x0, x0 + T.tread, HUB, HUB + T.riser * k, T.cz - T.stairW / 2, T.cz + T.stairW / 2, { look: 'stone', group: 'g_t' }));
  }
  groups.push({
    id: 'g_t', kind: 'turn', pivot: v(T.cx, HUB - 0.5, T.cz), axis: 'y', states: [0, 1, 2, 3], initial: 0, durationMs: 1800,
    label: L('回転台', 'Turntable'),
    stateLabels: [L('階段は東向き', 'Stair faces east'), L('階段は北向き(印の台へ)', 'Stair faces north (to the seal)'), L('階段は西向き', 'Stair faces west'), L('階段は南向き', 'Stair faces south')],
  });
  handles.push({ id: 'h_t', at: v(W1.x0 + 1.6, HUB + 1.3, W1.z0 + 1.4), controls: 'g_t', label: L('回転台の把手', 'Turntable handle') });
  // W2, the seal's deck: 6 m over the turntable, 4 m across from the top of its stair when that faces north
  boxes.push(deck('f_w2', W2.x0, W2.x1, W2.z0, W2.z1, W2.top, 1.5, { label: L('折りの印の台', 'Deck of the seal of folding') }));
  objectives.push({ id: 'k_fold', kind: 'keystone', at: v((W2.x0 + W2.x1) / 2, W2.top, W2.z0 + 3), label: L('折りの印', 'Seal of folding') });
  return part({ boxes, groups, handles, objectives });
}

// --- STEP 2: the threads and the clockwork (south-west) -----------------------------------------------------------------------------

/** The tether pads: their points, and the 4 m boxes they stand on (the hub's south strip holds the first). */
export const PADS = {
  p0: v(-9, HUB, -22),
  p1: v(-26, HUB, -22),
  p2: v(-26, HUB + 4, -5),
  p3: v(-9, HUB + 8, -5),
};
/** The lift from P3 up to the seal's deck, and the deck. */
export const LIFT = { x0: -11, x1: -7, z0: -11.5, z1: -7.5, from: HUB + 8, rise: 8 };
export const SD = { x0: -6.6, x1: 6, z0: -18, z1: -6, top: HUB + 16 };

/** A gilt ring on a short post at the edge of a pad, towards the far pad: the thread's end. */
const padRing = (at: V3, toward: V3): V3 => {
  const dx = toward[0] - at[0];
  const dz = toward[2] - at[2];
  const l = Math.hypot(dx, dz) || 1;
  return v(at[0] + (dx / l) * 1.6, at[1] + 1.6, at[2] + (dz / l) * 1.6);
};

function stepThread(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const objectives: ObjectiveDef[] = [];
  const tethers: TetherDef[] = [];
  const pad = (id: string, p: V3, label: string) => boxes.push(deck(id, p[0] - 2, p[0] + 2, p[2] - 2, p[2] + 2, p[1], 1.5, { label: L(label, 'Thread pad') }));
  pad('t_p1', PADS.p1, '糸の足場(一)');
  pad('t_p2', PADS.p2, '糸の足場(二)');
  pad('t_p3', PADS.p3, '糸の足場(三)');
  const pair = (a: string, pa: V3, b: string, pb: V3, ja: string) => {
    tethers.push({ id: a, at: pa, ring: padRing(pa, pb), to: b, label: L(ja, 'Thread') });
    tethers.push({ id: b, at: pb, ring: padRing(pb, pa), to: a, label: L(ja, 'Thread') });
  };
  pair('t_01', PADS.p0, 't_10', PADS.p1, '一の糸');
  pair('t_12', PADS.p1, 't_21', PADS.p2, '二の糸');
  pair('t_23', PADS.p2, 't_32', PADS.p3, '三の糸');
  // the clockwork lift from P3's north side up to the seal's deck
  boxes.push(block('t_lift', LIFT.x0, LIFT.x1, LIFT.from - 0.6, LIFT.from, LIFT.z0, LIFT.z1, { look: 'brass', group: 'g_lift', label: L('時計仕掛けの昇降機', 'Clockwork lift') }));
  groups.push({ id: 'g_lift', kind: 'clock', offsets: [v(0, 0, 0), v(0, LIFT.rise, 0)], initial: 0, periodMs: 8000, dwellMs: 2500, label: L('時計仕掛けの昇降機', 'Clockwork lift') });
  boxes.push(deck('t_sd', SD.x0, SD.x1, SD.z0, SD.z1, SD.top, 1.5, { label: L('渡りの印の台', 'Deck of the seal of crossing') }));
  objectives.push({ id: 'k_thread', kind: 'keystone', at: v(0, SD.top, -12), label: L('渡りの印', 'Seal of crossing') });
  objectives.push({ id: 'c_pad', kind: 'crane', at: v(PADS.p2[0] - 1.2, PADS.p2[1], PADS.p2[2] + 1.2), label: L('折り鶴(二の足場)', 'Crane (the second pad)') });
  return part({ boxes, groups, objectives, tethers });
}

// --- STEP 3: the street (north-west): the seal on the tall block's roof ------------------------------------------------------------------

/** The tall block whose roof holds the seal of the street, and the long row between it and the square (city.ts ids, from final-city.ts). */
export const SEAL_ROOF = 'city_1726';
export const ROW = 'city_1731';

function stepCity(): Part {
  const objectives: ObjectiveDef[] = [];
  const roof = FINAL_CITY.buildings.find((b) => b.id === SEAL_ROOF);
  const row = FINAL_CITY.buildings.find((b) => b.id === ROW);
  if (roof) objectives.push({ id: 'k_city', kind: 'keystone', at: v((roof.min[0] + roof.max[0]) / 2, roof.max[1], (roof.min[2] + roof.max[2]) / 2), label: L('街の印', 'Seal of the street') });
  if (row) objectives.push({ id: 'c_row', kind: 'crane', at: v((row.min[0] + row.max[0]) / 2, row.max[1], (row.min[2] + row.max[2]) / 2), label: L('折り鶴(長屋の棟)', 'Crane (the row\'s ridge)') });
  const tall = FINAL_CITY.buildings.reduce((a, b) => (b.max[1] > a.max[1] ? b : a), FINAL_CITY.buildings[0]);
  if (tall) objectives.push({ id: 'c_tall', kind: 'crane', at: v((tall.min[0] + tall.max[0]) / 2, tall.max[1], (tall.min[2] + tall.max[2]) / 2), label: L('折り鶴(いちばん高い屋上)', 'Crane (the highest roof)') });
  return part({ objectives });
}

// --- the spire: the core, five ledges round it, and the crown with the gate ------------------------------------------------------------

/** The ledges, spiralling up the core (south, east, north, west, south), each 8 m over the one before, and the ring under each one's edge. */
export const LEDGES: readonly { id: string; x0: number; x1: number; z0: number; z1: number; top: number; ring: V3; face: V3 }[] = [
  { id: 'sp_l1', x0: -2, x1: 14, z0: -31, z1: -27, top: HUB + 8, ring: v(6, HUB + 7.6, -26.4), face: [0, 0, 1] },
  { id: 'sp_l2', x0: 10, x1: 14, z0: -45, z1: -31, top: HUB + 16, ring: v(14.6, HUB + 15.6, -38), face: [1, 0, 0] },
  { id: 'sp_l3', x0: -4, x1: 10, z0: -45, z1: -41, top: HUB + 24, ring: v(-2, HUB + 23.6, -45.6), face: [0, 0, -1] },
  { id: 'sp_l4', x0: -4, x1: 0, z0: -41, z1: -27, top: HUB + 32, ring: v(-4.6, HUB + 31.6, -30), face: [-1, 0, 0] },
  { id: 'sp_l5', x0: 0, x1: 14, z0: -31, z1: -27, top: HUB + 40, ring: v(12, HUB + 39.6, -26.4), face: [0, 0, 1] },
];
export const CROWN = { x0: -3, x1: 13, z0: -44, z1: -28 };
export const CROWN_RING: V3 = v(13.6, CROWN_TOP - 0.4, -30);
export const GOAL_AT: V3 = v(5, CROWN_TOP, -36);

function spire(): Part {
  const boxes: BoxDef[] = [];
  const anchors: AnchorDef[] = [];
  boxes.push(tower('sp_core', CORE.x0, CORE.x1, CORE.z0, CORE.z1, CORE.top, { label: L('尖塔', 'The spire') }));
  for (const l of LEDGES) {
    boxes.push(block(l.id, l.x0, l.x1, l.top - 1.2, l.top, l.z0, l.z1, { look: 'stone', label: L('尖塔の張り出し', 'Spire ledge') }));
    anchors.push({ id: `a_${l.id}`, at: l.ring, face: l.face, range: 16, requires: 3 });
  }
  // (stone, not paving: the core carries it, and a paving deck would get piers through the core)
  boxes.push(deck('sp_crown', CROWN.x0, CROWN.x1, CROWN.z0, CROWN.z1, CROWN_TOP, 1, { look: 'stone', label: L('尖塔の冠', 'The crown') }));
  anchors.push({ id: 'a_crown', at: CROWN_RING, face: [1, 0, 0], range: 12, requires: 3 });
  return part({ boxes, anchors });
}

// =====================================================================================================================
// The level
// =====================================================================================================================

/** The authored parts (everything but the city), for the bake of final-city.ts: the city's keep-out comes from these. */
export function authoredParts(): Part[] {
  return [hub(), street(), stepFold(), stepThread(), stepCity(), spire()];
}

/** The level without the city's boxes and hooks (what final-city.ts is baked against). */
export function authoredLevel(): LevelDef {
  return assemble(authoredParts(), [], []);
}

function assemble(parts: Part[], cityBoxes: BoxDef[], hooks: AnchorDef[]): LevelDef {
  return {
    id: 'final',
    title: L('最終区画', 'The final area'),
    spawn: { at: v(22, SPAWN_TOP, 2), yaw: 0 },
    killY: STREET - 8,
    bounds: { min: [STREET_X[0] - 10, STREET - 10, STREET_Z[0] - 10], max: [STREET_X[1] + 10, 70, STREET_Z[1] + 10] },
    boxes: [...parts.flatMap((p) => p.boxes), ...cityBoxes],
    groups: parts.flatMap((p) => p.groups),
    handles: parts.flatMap((p) => p.handles),
    anchors: [...parts.flatMap((p) => p.anchors), ...hooks],
    objectives: parts.flatMap((p) => p.objectives),
    goal: { at: GOAL_AT, radius: 2.5, requires: 3 },
    tethers: parts.flatMap((p) => p.tethers),
    foldPreview: true,
    keystoneName: L('印', 'seal'),
    cityGround: true,
    tallFrom: STREET + 1,
  };
}

/** The hooks of the city's buildings, but for those near a seal (HOOK_CLEAR). */
function cityHooks(objectives: readonly ObjectiveDef[]): AnchorDef[] {
  const seals = objectives.filter((o) => o.kind === 'keystone' && o.id !== 'k_city');
  return FINAL_CITY.hooks.filter((h) => seals.every((s) => Math.hypot(h.at[0] - s.at[0], h.at[2] - s.at[2]) > HOOK_CLEAR));
}

/** How deep the street's paving goes. */
const PAVE_DEPTH = 0.5;

/**
 * The paving of the streets, wherever the street is free: not under a building of the city (its footprint), nor under an authored box that
 * stands on the street. The city's ground is painted to be read from the walkways above (the paving's pattern, the cars, the gardens
 * are drawn only for a view from above), and at a walker's eye it was one flat grey; this paving is the play area's own, as the decks.
 * Exact rectangles: the free cells of the grid of every footprint's edges, merged into runs along x and then across z.
 */
export function streetPaving(buildings: readonly CityBuilding[], authored: readonly BoxDef[]): BoxDef[] {
  type R = { x0: number; x1: number; z0: number; z1: number };
  const solid: R[] = [
    ...buildings.map((b) => ({ x0: b.min[0], x1: b.max[0], z0: b.min[2], z1: b.max[2] })),
    ...authored.filter((b) => b.look !== 'none' && b.min[1] <= STREET + 0.5).map((b) => ({ x0: b.min[0], x1: b.max[0], z0: b.min[2], z1: b.max[2] })),
  ];
  const [X0, X1] = STREET_X;
  const [Z0s, Z1s] = STREET_Z;
  const cut = (lo: number, hi: number, list: number[]) => [...new Set([lo, hi, ...list.filter((x) => x > lo && x < hi)])].sort((a, b) => a - b);
  const xs = cut(X0, X1, solid.flatMap((r) => [r.x0, r.x1]));
  const zs = cut(Z0s, Z1s, solid.flatMap((r) => [r.z0, r.z1]));
  const free = (x: number, z: number) => !solid.some((r) => x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1);
  // runs along x in each band of z
  let open: R[] = [];
  const done: R[] = [];
  for (let j = 0; j + 1 < zs.length; j++) {
    const zc = (zs[j] + zs[j + 1]) / 2;
    const runs: R[] = [];
    for (let i = 0; i + 1 < xs.length; i++) {
      if (!free((xs[i] + xs[i + 1]) / 2, zc)) continue;
      const last = runs[runs.length - 1];
      if (last && last.x1 === xs[i]) last.x1 = xs[i + 1];
      else runs.push({ x0: xs[i], x1: xs[i + 1], z0: zs[j], z1: zs[j + 1] });
    }
    // a run that continues one of the band before (same span along x) grows it across z
    const next: R[] = [];
    for (const r of runs) {
      const k = open.findIndex((o) => o.x0 === r.x0 && o.x1 === r.x1 && o.z1 === r.z0);
      if (k >= 0) {
        open[k].z1 = r.z1;
        next.push(open[k]);
        open.splice(k, 1);
      } else next.push(r);
    }
    done.push(...open);
    open = next;
  }
  done.push(...open);
  done.sort((a, b) => a.z0 - b.z0 || a.x0 - b.x0);
  return done.map((r, k) => ({ ...block(`st_pave${String(k).padStart(3, '0')}`, r.x0, r.x1, PAVE_TOP - PAVE_DEPTH, PAVE_TOP, r.z0, r.z1, { look: 'paving' }), ground: true }));
}

/**
 * The piers that carry the square's decks come down onto the street (render.ts draws them; the city keeps their squares clear): their shafts
 * are walls for a walker down there. Invisible boxes from the paving up to the deck, the shaft's own size.
 */
export function pierColliders(level: LevelDef): BoxDef[] {
  return planSupports(level).piers.map((p, k) => {
    const h = PIER_SHAFT_HALF[p.piece] * p.scale;
    return { id: `st_pier${String(k).padStart(2, '0')}`, min: v(p.x - h, PAVE_TOP, p.z - h), max: v(p.x + h, p.y - 2, p.z + h), look: 'none' };
  });
}

function build(): LevelDef {
  const parts = authoredParts();
  const objectives = parts.flatMap((p) => p.objectives);
  const authored = parts.flatMap((p) => p.boxes);
  const piers = pierColliders(authoredLevel());
  return assemble(parts, [...piers, ...streetPaving(FINAL_CITY.buildings, [...authored, ...piers.map((b) => ({ ...b, look: 'stone' as const }))]), ...FINAL_CITY.buildings.flatMap((b) => b.boxes)], cityHooks(objectives));
}

export const final: LevelDef = build();
