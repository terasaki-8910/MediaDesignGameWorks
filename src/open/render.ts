// The level of the open runtime as meshes: the boxes (merged by material, textured with the kit's paving for every top and its stone
// for the walls by box projection in metres, or drawn whole in gilt, dark bronze or brass), the supports under them, cornices, rings, handles, keystones, cranes, the gate and the clock strips.
// The physics lives in src/open (physics.ts, world.ts) and knows nothing of this file; this only draws what the world says.
// Axes: x east, y up, z south (north is -z). Metres. See docs/design/area3.md section 5.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pierKeepOut } from '../game/foldcity/keepout.ts';
import type { KeepOut } from '../game/foldcity/morphplan.ts';
import { GROUND_Y, Z0 } from '../game/foldcity/sheet.ts';
import { noise, place, type Kit } from '../game/kit.ts';
import { LOOK } from '../game/look.ts';
import type { Materials } from '../game/materials.ts';
import { portalMaterial, prepareDisc } from '../game/portal.ts';
import { Thread, threadMaterial } from '../game/thread.ts';
import { applyM, quarterMatrix } from './geom.ts';
import type { BoxDef, LevelDef, V3 } from './types.ts';
import { quartersOf, type OpenWorld, type TurnGroupDef } from './world.ts';

// --- numbers of the art brief ---------------------------------------------------------------------------------------------

/** How often each material's texture repeats, in metres (as on the kit's own pieces). */
export const PAVING_REPEAT = 4;
export const STONE_REPEAT = 3;
/**
 * Vertex colours: tops are the brightest surfaces; walls fall from SIDE_TOP at the top edge to SIDE_LOW, SIDE_FALL metres lower;
 * bottoms are darkest. These are the tones of a wall the sun does not reach; a wall that faces the sun is cut further (SUN_FACE).
 */
export const TOP_TONE = 1;
export const SIDE_TOP_TONE = 0.6;
export const SIDE_LOW_TONE = 0.35;
export const SIDE_FALL = 20;
export const BOTTOM_TONE = 0.3;
/**
 * The sun is 12 degrees up, so a wall that faces it takes about four times the light of a top (the kit's own pieces say the same:
 * art/blender/gen_floor.py). At 0.6 alone a sunlit wall was brighter than the paving (measured: 1.2 to 1.5 times). A wall that
 * gets the sun (exposure SUN_FULL or more: the face towards the south-west gets 0.87, the one towards the north-west 0.5) has its
 * tone cut to SUN_FACE of that; in between the cut is smooth, and a wall in shade keeps its tone. The sunlit walls then come out
 * at about two thirds of the paving, and the walls in shade are the darker ones, as the brief asks.
 */
export const SUN_FACE = 0.3;
export const SUN_FULL = 0.5;
/** The horizontal unit vector towards the sun (look.ts). */
const SUN_H = (() => {
  const l = Math.hypot(LOOK.sunDir.x, LOOK.sunDir.z);
  return [LOOK.sunDir.x / l, LOOK.sunDir.z / l] as const;
})();
/** A wall of a group that turns about y has no fixed side to the sun: it gets the mean exposure of the four sides of a box. */
export const TURNING_EXPOSURE = (Math.abs(SUN_H[0]) + Math.abs(SUN_H[1])) / 4;
/**
 * The exposure of the walls of a box in a turn group (undefined: one that does not turn, which uses each wall's own). About y the
 * walls stay walls: the mean. (About x or z a wall becomes a top or an underside in some pose and has one flat tone, TURN_TONE.)
 */
export const turningExposure = (axis: 'x' | 'y' | 'z'): number => (axis === 'y' ? TURNING_EXPOSURE : 0);
/**
 * The tone of every face of a box in a group that turns about x or z: halfway between the walls' (SIDE_TOP_TONE, 0.6) and the tops' (TOP_TONE, 1).
 * The boxes are drawn once, for state 0, and carried round: a drawbridge that is upright at state 0 has its walkable face for a wall, and a wall
 * tone there (cut again to 0.3 where the sun reaches it) was a dark slab where the deck is when it is lowered. One tone that is neither, on faces
 * that are paving where the pose makes them a deck (`upFaces`), reads in every pose; the sun and the sky still light each face as it lies.
 */
export const TURN_TONE = (SIDE_TOP_TONE + TOP_TONE) / 2;
/** Paving tops are cut at every PAVING_CELL metres of the texture's own repeat (the kit's slab_top is cut 8 x 8 in a 4 m cell), so the colour can vary by place. */
export const PAVING_CELL = 2;
/**
 * The coping: every stone or paving box that keeps its walls (not a fold about x or z, not a mass with a cornice) has a lip along its top
 * edge, COPING_H tall and COPING_OUT proud, a little lighter than the wall (COPING_TONE) and closed underneath in shadow (COPING_UNDER_TONE),
 * its top a hair under the box's. Without it a top and the wall under it were one surface where the light did not part them, and two
 * boxes side by side read as one. It goes into the stone mesh: no draw call is added (COPING_VERTS vertices a box).
 */
export const COPING_H = 0.18;
/** The top of a box that paves the city's own ground (BoxDef.ground): a street, a little darker than a deck in the sun. */
export const GROUND_TONE = 0.8;
export const COPING_OUT = 0.06;
export const COPING_TONE = 1.25;
export const COPING_UNDER_TONE = 0.18;
export const COPING_VERTS = 4 * 4 + 4 + 4 * 4;
/** A mass whose top is more than STOREY_FROM metres above the haze level (y = 0) and which is at least STOREY_MIN tall gets storeys: bands, and for stone a cornice. */
export const STOREY_FROM = 10;
export const STOREY_MIN = 3;
/** Storey bands: one every STOREY_HEIGHT metres below the top, BAND_H tall and BAND_OUT proud, in BAND_TONE of the wall's tone there. */
export const STOREY_HEIGHT = 6;
export const BAND_H = 0.25;
export const BAND_OUT = 0.12;
export const BAND_TONE = 0.75;
/** The stone cornice along the top edge. */
export const CORNICE_H = 0.4;
export const CORNICE_OUT = 0.2;
/** A box reaching down to this height (its min y) is a tower or a wall: it is drawn down to the background city's ground. */
export const TALL_FROM = -20;
export const GROUND = GROUND_Y;
/** A paving box thinner than this gets piers under it. */
export const THIN = 3;
/** One support (a pier, or a masonry foot) every this many metres along a long box. */
export const SUPPORT_SPACING = 12;
/** The half sides of the kit's piers (kitLayout.ts), and the platform side from which the thick one is used. */
const PIER_HALF = { pier_a: 1.7, pier_b: 3.4 } as const;
/** The half sides of the piers' shafts (pier.glb), below their capitals: what a walker on the final level's street meets. */
export const PIER_SHAFT_HALF = { pier_a: 1.4, pier_b: 2.8 } as const;
const BIG_PLATFORM = 8;
/** pier_foot: half of its 16.8 m square at scale 1, and the clear space round it (keepout.ts: r = 8.4 * foot + 3). */
const FOOT_HALF = 8.4;
const FOOT_CLEAR = 3;

const accentOf = (M: Materials) => M.accent.clone();

// --- supports (pure) ------------------------------------------------------------------------------------------------------

export interface PierSpot {
  piece: 'pier_a' | 'pier_b';
  x: number;
  /** The top of the box it carries. */
  y: number;
  z: number;
  /** Horizontal scale (a box narrower than the pier gets a slimmer one). */
  scale: number;
}

export interface SupportPlan {
  /** Static boxes that are drawn down to the city's ground (their min y is -20 m or lower). */
  tall: Set<string>;
  piers: PierSpot[];
  /** Squares of the background's sheet that stay free of buildings: under every tall box and every pier. */
  keepOut: KeepOut[];
}

/** `n` points evenly along [a, b], the middle of n equal parts. */
const along = (a: number, b: number, n: number): number[] => Array.from({ length: n }, (_, i) => a + ((b - a) * (i + 0.5)) / n);

/**
 * What stands under the level so that nothing floats (art brief). A static box whose min y is -20 or lower is a tower or a
 * wall: drawn down to the ground, with a row of masonry feet (one square about every 12 m along its long side) for the
 * background to keep free. A static paving box thinner than 3 m that is higher gets kit piers: `pier_b` at the middle of a
 * platform of 8 x 8 m or more, `pier_a` otherwise, one every 12 m along the long side. Group boxes move, and get none.
 */
export function planSupports(level: LevelDef): SupportPlan {
  const tall = new Set<string>();
  const piers: PierSpot[] = [];
  const keepOut: KeepOut[] = [];
  for (const b of level.boxes) {
    if (b.group !== undefined || b.look === 'none' || b.ground) continue; // (a box the city draws, or the paving of its streets, stands on the city's own ground already)
    const dx = b.max[0] - b.min[0];
    const dz = b.max[2] - b.min[2];
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    const alongX = dx >= dz;
    const long = alongX ? dx : dz;
    const short = alongX ? dz : dx;
    const n = Math.max(1, Math.ceil(long / SUPPORT_SPACING));
    const spotsOf = alongX ? along(b.min[0], b.max[0], n).map((x) => ({ x, z: cz })) : along(b.min[2], b.max[2], n).map((z) => ({ x: cx, z }));
    if (b.min[1] <= (level.tallFrom ?? TALL_FROM)) {
      tall.add(b.id);
      const foot = Math.min(2.5, Math.max(1, short / 4));
      for (const s of spotsOf) keepOut.push({ a: s.x, b: s.z - Z0, r: FOOT_HALF * foot + FOOT_CLEAR, foot });
    } else if (b.look === 'paving' && b.max[1] - b.min[1] < THIN) {
      const piece = dx >= BIG_PLATFORM && dz >= BIG_PLATFORM ? 'pier_b' : 'pier_a';
      const scale = Math.min(1, Math.max(0.5, short / (2 * PIER_HALF[piece])));
      for (const s of spotsOf) piers.push({ piece, x: s.x, y: b.max[1], z: s.z, scale });
    }
  }
  keepOut.push(...pierKeepOut(piers));
  // where the city's ground is walked (the final level) a pier comes down onto the street as it is: the squares stay clear, without the masonry feet
  if (level.cityGround) for (const k of keepOut) k.foot = 0;
  return { tall, piers, keepOut };
}

// --- box geometry (pure) --------------------------------------------------------------------------------------------------

/** A string to two numbers in [0, 1): the offset of a box's texture, so neighbours do not line up. */
export function uvOffset(id: string): [number, number] {
  let h = 2166136261;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 16777619) >>> 0;
  const a = (h & 0xffff) / 0x10000;
  h = Math.imul(h ^ 0x9e3779b9, 16777619) >>> 0;
  return [a, (h & 0xffff) / 0x10000];
}

type RGB = readonly [number, number, number];

export class Acc {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /** A quad, counter-clockwise seen from outside (the normal's side). `tint` multiplies the tone per vertex (the paving's colour variation). */
  quad(p: readonly V3[], n: V3, uv: readonly (readonly [number, number])[], tone: readonly number[], tint?: readonly RGB[]): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i][0], p[i][1], p[i][2]);
      this.nor.push(n[0], n[1], n[2]);
      this.uv.push(uv[i][0], uv[i][1]);
      const t = tint?.[i] ?? [1, 1, 1];
      this.col.push(tone[i] * t[0], tone[i] * t[1], tone[i] * t[2]);
    }
    this.idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }

  get empty(): boolean {
    return this.pos.length === 0;
  }

  geometry(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setIndex(this.idx);
    return g;
  }
}

/** How squarely a face with this (horizontal) normal faces the sun: 0 when it turns away from it, 1 when it looks straight at it. */
export const sunExposure = (n: V3): number => Math.max(0, n[0] * SUN_H[0] + n[2] * SUN_H[1]);

/** The tone of a wall at height y under a top edge at `top`, for a face with exposure `e` to the sun (see SUN_FACE). */
export const wallTone = (top: number, y: number, e = 0): number => {
  const t = Math.min(1, Math.max(0, e / SUN_FULL));
  const cut = 1 - (1 - SUN_FACE) * t * t * (3 - 2 * t);
  return (SIDE_TOP_TONE + (SIDE_LOW_TONE - SIDE_TOP_TONE) * Math.min(1, Math.max(0, (top - y) / SIDE_FALL))) * cut;
};

/**
 * The colour variation of the paving at a place: the same broad and fine noise as the kit's `tintPaving` (src/game/kit.ts) for
 * areas 1 and 2, without its walking line. Patches a few metres across, up to 13 % darker, a touch warmer where they are light.
 */
export function pavingTint(x: number, z: number): RGB {
  const broad = noise(x / 5.3 + 11.2, z / 5.3 - 4.7);
  const fine = noise(x / 1.7 - 3.1, z / 1.7 + 8.9);
  const v = 1 - 0.09 * broad - 0.04 * fine;
  return [v, v * (0.985 + 0.015 * (1 - broad)), v * (0.965 + 0.035 * (1 - broad))];
}

/** The cut lines of the span [a, b] where a texture with this offset has a cell edge (every PAVING_CELL metres of its repeat), with a and b at the ends. */
export function cutLines(a: number, b: number, offset: number): number[] {
  const out = [a];
  for (let k = Math.floor((a + offset * PAVING_REPEAT) / PAVING_CELL) + 1; ; k++) {
    const p = k * PAVING_CELL - offset * PAVING_REPEAT;
    if (p > b - 1e-6) break;
    if (p > a + 1e-6) out.push(p);
  }
  out.push(b);
  return out;
}

/** What `addBox` fills: a mesh per material. Paving tops (and the tops of stone boxes), stone walls and undersides, and the three metals. */
export interface BoxSets {
  paving: Acc;
  stone: Acc;
  gilt: Acc;
  dark: Acc;
  brass: Acc;
}
export const newSets = (): BoxSets => ({ paving: new Acc(), stone: new Acc(), gilt: new Acc(), dark: new Acc(), brass: new Acc() });
export type BoxMeshes = { [K in keyof BoxSets]: THREE.BufferGeometry | null };

export interface AddOptions {
  /** Draw the storeys (bands, and a cornice on stone) of the tall masses: static boxes only. */
  storeys?: boolean;
  /**
   * The box belongs to a group that turns about this axis. About y its walls have no fixed side to the sun (see `turningExposure`); about x or z every face
   * has the one tone TURN_TONE, and the faces in `up` are paving.
   */
  turning?: 'x' | 'y' | 'z';
  /** The faces of the box (in its state-0 frame) that are up in some pose of its group, from `upFaces`: drawn in the paving, besides the top. Used for groups that turn about x or z. */
  up?: readonly Face[];
}

/** A face of a box by the side its normal points to. */
export type Face = '+x' | '-x' | '+y' | '-y' | '+z' | '-z';
const FACES: readonly Face[] = ['+x', '-x', '+y', '-y', '+z', '-z'];
const FACE_NORMAL: Record<Face, V3> = { '+x': [1, 0, 0], '-x': [-1, 0, 0], '+y': [0, 1, 0], '-y': [0, -1, 0], '+z': [0, 0, 1], '-z': [0, 0, -1] };

/**
 * The faces of a turn group's boxes that are up (face the sky) in at least one of the group's poses, by the quarter turns of its states from state 0 (the
 * frame the boxes are written in): a drawbridge written upright at state 0 and lowered at state 1 has its +x face up there, so that face is the deck.
 * The top (+y) is up at state 0 itself, and about y nothing else ever is.
 */
export function upFaces(g: TurnGroupDef): Face[] {
  const up = new Set<Face>();
  for (let i = 0; i < g.states.length; i++) {
    const m = quarterMatrix(g.axis, quartersOf(g, i));
    for (const f of FACES) if (applyM(m, FACE_NORMAL[f])[1] > 0.5) up.add(f);
  }
  return FACES.filter((f) => up.has(f));
}

/**
 * A box gets storeys when its top is more than STOREY_FROM above the haze level and it stands STOREY_MIN or more above its drawn
 * bottom. A stone mass gets the bands and the cornice. A paving mass (the level's roofs) gets the bands only: the kit's cornice
 * is already on its top edge. (Bands on the stone look alone left the level's rooftops, which are paving masses, as bare slabs.)
 */
export function hasStoreys(b: BoxDef, drawMin: number = b.min[1]): 'stone' | 'paving' | null {
  const look = b.look ?? 'stone';
  if ((look !== 'stone' && look !== 'paving') || b.max[1] <= STOREY_FROM || b.max[1] - drawMin < STOREY_MIN) return null;
  return look;
}

interface Rect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

/** The four sides of a rectangle, as seen from outside: left and right ends, the normal, and the u of each end (the texture runs along the side). */
const sidesOf = (r: Rect) =>
  [
    { name: '+x' as Face, l: [r.x1, r.z1], r: [r.x1, r.z0], n: [1, 0, 0] as V3, ul: -r.z1, ur: -r.z0 },
    { name: '-x' as Face, l: [r.x0, r.z0], r: [r.x0, r.z1], n: [-1, 0, 0] as V3, ul: r.z0, ur: r.z1 },
    { name: '+z' as Face, l: [r.x0, r.z1], r: [r.x1, r.z1], n: [0, 0, 1] as V3, ul: r.x0, ur: r.x1 },
    { name: '-z' as Face, l: [r.x1, r.z0], r: [r.x0, r.z0], n: [0, 0, -1] as V3, ul: -r.x1, ur: -r.x0 },
  ] as const;

/**
 * Add one box to the sets. Stone and paving boxes: the top to `paving` (every walkable top is paving, the brief's material for
 * the walkable face; cut into cells that carry the colour variation), the walls and the underside to `stone`; a tall stone box also
 * gets its storeys. Boxes that look 'gilt', 'dark' or 'brass' are drawn whole in that metal. `drawMin` draws it lower than it is
 * (a support). UVs are box-projected in metres on each face's plane, so a texture keeps its size on every box and runs on across
 * a big face.
 */
export function addBox(sets: BoxSets, b: BoxDef, drawMin: number = b.min[1], o: AddOptions = {}): void {
  const [x0, y0, z0] = [b.min[0], drawMin, b.min[2]];
  const [x1, y1, z1] = b.max;
  const [ou, ov] = uvOffset(b.id);
  const rs = STONE_REPEAT;
  const r: Rect = { x0, x1, z0, z1 };
  const look = b.look ?? 'stone';
  if (look === 'none') return; // (the city draws it)
  if (look === 'gilt' || look === 'dark' || look === 'brass') {
    wholeBox(sets[look], r, y0, y1, ou, ov);
    return;
  }
  // A group that turns about x or z has one tone on every face (the faces change places with the top in other poses), and its `up` faces are paving too.
  const flat = o.turning === 'x' || o.turning === 'z' ? TURN_TONE : null;
  const faces = new Set<Face>(flat === null ? [] : (o.up ?? []));
  // top: cells of PAVING_CELL metres on the texture's own repeat, each corner with the tint of its place
  const xs = cutLines(x0, x1, ou);
  const zs = cutLines(z0, z1, ov);
  const rt = PAVING_REPEAT;
  const up = (x: number, z: number): [number, number] => [x / rt + ou, z / rt + ov];
  const topTone = flat ?? (b.ground ? GROUND_TONE : TOP_TONE);
  for (let i = 0; i + 1 < xs.length; i++)
    for (let j = 0; j + 1 < zs.length; j++) {
      const [xa, xb, za, zb] = [xs[i], xs[i + 1], zs[j], zs[j + 1]];
      sets.paving.quad(
        [[xa, y1, za], [xa, y1, zb], [xb, y1, zb], [xb, y1, za]], [0, 1, 0],
        [up(xa, za), up(xa, zb), up(xb, zb), up(xb, za)], [topTone, topTone, topTone, topTone],
        [pavingTint(xa, za), pavingTint(xa, zb), pavingTint(xb, zb), pavingTint(xb, za)],
      );
    }
  const stone = sets.stone;
  if (faces.has('-y')) pavingFace(sets.paving, '-y', r, y0, y1, ou, ov, flat ?? BOTTOM_TONE);
  else
    stone.quad(
      [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0],
      [[x0 / rs + ou, z0 / rs + ov], [x1 / rs + ou, z0 / rs + ov], [x1 / rs + ou, z1 / rs + ov], [x0 / rs + ou, z1 / rs + ov]], [flat ?? BOTTOM_TONE, flat ?? BOTTOM_TONE, flat ?? BOTTOM_TONE, flat ?? BOTTOM_TONE],
    );
  // the four walls, in rows (the tone is a straight fall over SIDE_FALL metres, so a row ends there); the ones that are up in some pose are paving
  const e = (n: V3) => (o.turning ? turningExposure(o.turning) : sunExposure(n));
  const rows = [y1];
  if (flat === null && y0 < y1 - SIDE_FALL) rows.push(y1 - SIDE_FALL);
  rows.push(y0);
  walls(stone, r, rows, (n, y) => flat ?? wallTone(y1, y, e(n)), ou, ov, faces);
  for (const f of ['+x', '-x', '+z', '-z'] as const) if (faces.has(f)) pavingFace(sets.paving, f, r, y0, y1, ou, ov, flat ?? SIDE_TOP_TONE);
  const kind = o.storeys ? hasStoreys(b, drawMin) : null;
  if (kind) storeys(sets, r, y0, y1, e, ou, ov, kind === 'stone');
  if (flat === null && kind !== 'stone' && !b.ground && y1 - y0 >= COPING_H * 2) coping(sets.stone, r, y1, e, ou, ov);
}

/** The lip along a box's top edge (see COPING_H): four walls, the shadowed underside, and the top as a ring a hair under the box's. */
function coping(stone: Acc, r: Rect, y1: number, e: (n: V3) => number, ou: number, ov: number): void {
  const c: Rect = { x0: r.x0 - COPING_OUT, x1: r.x1 + COPING_OUT, z0: r.z0 - COPING_OUT, z1: r.z1 + COPING_OUT };
  const top = y1 - 0.01;
  walls(stone, c, [top, y1 - COPING_H], (n, y) => Math.min(0.9, wallTone(y1, y, e(n)) * COPING_TONE), ou, ov);
  lid(stone, c, y1 - COPING_H, false, COPING_UNDER_TONE, ou, ov);
  const ring: Rect[] = [
    { x0: c.x0, x1: c.x1, z0: c.z0, z1: r.z0 },
    { x0: c.x0, x1: c.x1, z0: r.z1, z1: c.z1 },
    { x0: c.x0, x1: r.x0, z0: r.z0, z1: r.z1 },
    { x0: r.x1, x1: c.x1, z0: r.z0, z1: r.z1 },
  ];
  for (const q of ring) lid(stone, q, top, true, SIDE_TOP_TONE + 0.25, ou, ov);
}

/**
 * A face of a box in the paving, cut into cells of PAVING_CELL metres on the texture's own repeat like a top, each corner with the tint of its place, at one tone.
 * A side or the underside of the box between heights y0 and y1: the paving of a face that is a deck in some pose of its group (the top is cut in `addBox`).
 */
function pavingFace(acc: Acc, f: Exclude<Face, '+y'>, r: Rect, y0: number, y1: number, ou: number, ov: number, tone: number): void {
  // each face: where (u, v) of its plane is in space, and the extents of u and v. The axes are ordered so that u x v is the outward normal, which makes
  // the quad u0v0, u1v0, u1v1, u0v1 counter-clockwise seen from outside.
  const spec: Record<Exclude<Face, '+y'>, { at: (u: number, v: number) => V3; u: [number, number]; v: [number, number] }> = {
    '-y': { at: (u, v) => [u, y0, v], u: [r.x0, r.x1], v: [r.z0, r.z1] },
    '+x': { at: (u, v) => [r.x1, u, v], u: [y0, y1], v: [r.z0, r.z1] },
    '-x': { at: (u, v) => [r.x0, v, u], u: [r.z0, r.z1], v: [y0, y1] },
    '+z': { at: (u, v) => [u, v, r.z1], u: [r.x0, r.x1], v: [y0, y1] },
    '-z': { at: (u, v) => [v, u, r.z0], u: [y0, y1], v: [r.x0, r.x1] },
  };
  const s = spec[f];
  const us = cutLines(s.u[0], s.u[1], ou);
  const vs = cutLines(s.v[0], s.v[1], ov);
  const rt = PAVING_REPEAT;
  const uv = (u: number, v: number): [number, number] => [u / rt + ou, v / rt + ov];
  for (let i = 0; i + 1 < us.length; i++)
    for (let j = 0; j + 1 < vs.length; j++) {
      const [ua, ub, va, vb] = [us[i], us[i + 1], vs[j], vs[j + 1]];
      acc.quad([s.at(ua, va), s.at(ub, va), s.at(ub, vb), s.at(ua, vb)], FACE_NORMAL[f], [uv(ua, va), uv(ub, va), uv(ub, vb), uv(ua, vb)], [tone, tone, tone, tone], [pavingTint(ua, va), pavingTint(ub, va), pavingTint(ub, vb), pavingTint(ua, vb)]);
    }
}

/** The side faces of a rectangle, from row to row; `tone(n, y)` is the vertex tone of a face at height y. `skip`: the faces that are drawn elsewhere. */
function walls(acc: Acc, r: Rect, rows: readonly number[], tone: (n: V3, y: number) => number, ou: number, ov: number, skip: ReadonlySet<Face> = new Set()): void {
  const rs = STONE_REPEAT;
  for (const w of sidesOf(r)) {
    if (skip.has(w.name)) continue;
    for (let k = 0; k + 1 < rows.length; k++) {
      const hi = rows[k];
      const lo = rows[k + 1];
      acc.quad(
        [[w.l[0], lo, w.l[1]], [w.r[0], lo, w.r[1]], [w.r[0], hi, w.r[1]], [w.l[0], hi, w.l[1]]], w.n,
        [[w.ul / rs + ou, -lo / rs + ov], [w.ur / rs + ou, -lo / rs + ov], [w.ur / rs + ou, -hi / rs + ov], [w.ul / rs + ou, -hi / rs + ov]],
        [tone(w.n, lo), tone(w.n, lo), tone(w.n, hi), tone(w.n, hi)],
      );
    }
  }
}

/** A flat face of a rectangle at height y, facing up or down. */
function lid(acc: Acc, q: Rect, y: number, up: boolean, tone: number, ou: number, ov: number): void {
  const rs = STONE_REPEAT;
  const ps: V3[] = up ? [[q.x0, y, q.z0], [q.x0, y, q.z1], [q.x1, y, q.z1], [q.x1, y, q.z0]] : [[q.x0, y, q.z0], [q.x1, y, q.z0], [q.x1, y, q.z1], [q.x0, y, q.z1]];
  acc.quad(ps, [0, up ? 1 : -1, 0], ps.map((p) => [p[0] / rs + ou, p[2] / rs + ov] as const), [tone, tone, tone, tone]);
}

/** A closed box in one metal: six faces at tone 1 (the metal's material takes no vertex colours). */
function wholeBox(acc: Acc, r: Rect, y0: number, y1: number, ou: number, ov: number): void {
  lid(acc, r, y1, true, 1, ou, ov);
  lid(acc, r, y0, false, 1, ou, ov);
  walls(acc, r, [y1, y0], () => 1, ou, ov);
}

/**
 * Storeys for a tall stone box (visual only: the collider stays the box). A band every STOREY_HEIGHT metres down from the top, down
 * to the drawn bottom: BAND_H tall, BAND_OUT proud on all four sides, in BAND_TONE of the wall's tone there. A cornice along the top
 * edge: CORNICE_H tall, CORNICE_OUT proud, its top a ring of paving (a hair under the box's top, so that a neighbour's top hides it)
 * and its underside closing it. All of it goes into the box's own meshes: no draw call is added.
 */
function storeys(sets: BoxSets, r: Rect, y0: number, y1: number, e: (n: V3) => number, ou: number, ov: number, cornice: boolean): void {
  const grow = (d: number): Rect => ({ x0: r.x0 - d, x1: r.x1 + d, z0: r.z0 - d, z1: r.z1 + d });
  // the bands: closed boxes (what lies inside the wall is never seen)
  const bands = grow(BAND_OUT);
  for (let k = 1; ; k++) {
    const hi = y1 - STOREY_HEIGHT * k;
    const lo = hi - BAND_H;
    if (lo < y0 + 1) break;
    walls(sets.stone, bands, [hi, lo], (n, y) => wallTone(y1, y, e(n)) * BAND_TONE, ou, ov);
    lid(sets.stone, bands, hi, true, SIDE_TOP_TONE, ou, ov);
    lid(sets.stone, bands, lo, false, BOTTOM_TONE, ou, ov);
  }
  if (!cornice) return;
  // the cornice
  const c = grow(CORNICE_OUT);
  walls(sets.stone, c, [y1, y1 - CORNICE_H], (n, y) => wallTone(y1, y, e(n)), ou, ov);
  lid(sets.stone, c, y1 - CORNICE_H, false, BOTTOM_TONE, ou, ov);
  const top = y1 - 0.01;
  const rt = PAVING_REPEAT;
  const ring: Rect[] = [
    { x0: c.x0, x1: c.x1, z0: c.z0, z1: r.z0 },
    { x0: c.x0, x1: c.x1, z0: r.z1, z1: c.z1 },
    { x0: c.x0, x1: r.x0, z0: r.z0, z1: r.z1 },
    { x0: r.x1, x1: c.x1, z0: r.z0, z1: r.z1 },
  ];
  for (const q of ring) {
    const ps: V3[] = [[q.x0, top, q.z0], [q.x0, top, q.z1], [q.x1, top, q.z1], [q.x1, top, q.z0]];
    sets.paving.quad(ps, [0, 1, 0], ps.map((p) => [p[0] / rt + ou, p[2] / rt + ov] as const), [TOP_TONE, TOP_TONE, TOP_TONE, TOP_TONE], ps.map((p) => pavingTint(p[0], p[2])));
  }
}

/** The merged geometry of a set of boxes, one per material (null where a set has none). */
export function boxGeometries(boxes: readonly BoxDef[], drawMin: (b: BoxDef) => number = (b) => b.min[1], o: AddOptions = {}): BoxMeshes {
  const sets = newSets();
  for (const b of boxes) addBox(sets, b, drawMin(b), o);
  const geo = (a: Acc) => (a.empty ? null : a.geometry());
  return { paving: geo(sets.paving), stone: geo(sets.stone), gilt: geo(sets.gilt), dark: geo(sets.dark), brass: geo(sets.brass) };
}

// --- cornices (pure) ------------------------------------------------------------------------------------------------------

const CORNICE_LEN = 4;

/**
 * Where the kit's `edge_cornice` goes along the top edges of a paving box: pieces of 4 m from the corner, the last scaled to
 * fit. The piece is modelled on the north edge of a 4 m cell about the origin, so each is put at the middle of such a cell
 * against the edge, turned to the side the edge is on. An edge another box stands against (flush) has none.
 * `corner_outer` closes the corners where two cornices meet.
 */
export function corniceMatrices(b: BoxDef, flush: (x: number, y: number, z: number) => boolean): { edges: THREE.Matrix4[]; corners: THREE.Matrix4[]; edgeTurns: number[]; cornerTurns: number[] } {
  const edges: THREE.Matrix4[] = [];
  const corners: THREE.Matrix4[] = [];
  /** The quarter turns of each piece (0 north, 1 east, 2 south, 3 west; a corner by the turn of its first side): what colours it. */
  const edgeTurns: number[] = [];
  const cornerTurns: number[] = [];
  const y = b.max[1];
  const [x0, z0] = [b.min[0], b.min[2]];
  const [x1, z1] = [b.max[0], b.max[2]];
  const open = { N: true, E: true, S: true, W: true };
  const side = (s: 'N' | 'E' | 'S' | 'W') => {
    const alongX = s === 'N' || s === 'S';
    const from = alongX ? x0 : z0;
    const to = alongX ? x1 : z1;
    const turns = { N: 0, E: 1, S: 2, W: 3 }[s];
    const edgeAt = { N: z0, S: z1, E: x1, W: x0 }[s];
    const out = { N: -1, S: 1, E: 1, W: -1 }[s];
    let any = false;
    for (let a = from; a < to - 1e-6; a += CORNICE_LEN) {
      const len = Math.min(CORNICE_LEN, to - a);
      const mid = a + len / 2;
      const probe = alongX ? flush(mid, y, edgeAt + out * 0.3) : flush(edgeAt + out * 0.3, y, mid);
      if (probe) continue;
      any = true;
      // the cell this piece stands in: its centre is 2 m in from the edge
      const inward = { N: 2, S: -2, E: -2, W: 2 }[s];
      const m = alongX ? place('edge_cornice', mid, y, edgeAt + inward, turns, len / CORNICE_LEN, 1) : place('edge_cornice', edgeAt + inward, y, mid, turns, 1, len / CORNICE_LEN);
      edges.push(m.matrix);
      edgeTurns.push(turns);
    }
    open[s] = any;
  };
  side('N');
  side('E');
  side('S');
  side('W');
  // a corner between sides s and the next one clockwise: turns k, the cell's centre 2 m in from both
  const corner = (k: number, ok: boolean, cx: number, cz: number) => {
    if (!ok) return;
    corners.push(place('corner_outer', cx, y, cz, k).matrix);
    cornerTurns.push(k);
  };
  corner(0, open.N && open.E, x1 - 2, z0 + 2);
  corner(1, open.E && open.S, x1 - 2, z1 - 2);
  corner(2, open.S && open.W, x0 + 2, z1 - 2);
  corner(3, open.W && open.N, x0 + 2, z0 + 2);
  return { edges, corners, edgeTurns, cornerTurns };
}

/** The outward normals of the four sides of a box, by quarter turns from north. */
const SIDE_NORMALS: readonly V3[] = [[0, 0, -1], [1, 0, 0], [0, 0, 1], [-1, 0, 0]];

/**
 * The colour factor of a kit cornice piece for its side (the kit bakes the same 0.6 into its upright faces as the boxes' walls
 * have, so it needs the same cut where the sun hits: without it the cornice was the brightest vertical band, as bright as the
 * paving). A corner is the mean of its two sides. `turning`: the axis of the group it is in, which has no fixed side to the sun.
 */
export function corniceTint(turn: number, corner: boolean, turning?: 'x' | 'y' | 'z'): number {
  const cut = (side: number) => wallTone(0, 0, turning ? turningExposure(turning) : sunExposure(SIDE_NORMALS[((side % 4) + 4) % 4])) / SIDE_TOP_TONE;
  return corner ? (cut(turn) + cut(turn + 1)) / 2 : cut(turn);
}

/** Instanced kit cornices, each coloured for the side it stands on. */
function corniceMeshes(kit: Kit, c: { edges: THREE.Matrix4[]; corners: THREE.Matrix4[]; edgeTurns: number[]; cornerTurns: number[] }, turning?: 'x' | 'y' | 'z'): THREE.InstancedMesh[] {
  const color = new THREE.Color();
  const tinted = (piece: string, matrices: THREE.Matrix4[], factor: (i: number) => number) =>
    kit.instances(piece, matrices).map((mesh) => {
      for (let i = 0; i < matrices.length; i++) mesh.setColorAt(i, color.setScalar(factor(i)));
      return mesh;
    });
  return [
    ...tinted('edge_cornice', c.edges, (i) => corniceTint(c.edgeTurns[i], false, turning)),
    ...tinted('corner_outer', c.corners, (i) => corniceTint(c.cornerTurns[i], true, turning)),
  ];
}

// --- origami crane (pure) -------------------------------------------------------------------------------------------------

/** A paper crane of twelve triangles, about 0.8 m across the wings, flying along -z. */
export function craneGeometry(): THREE.BufferGeometry {
  const top: V3 = [0, 0.14, 0.02];
  const belly: V3 = [0, -0.07, 0.02];
  const front: V3 = [0, 0.02, -0.14];
  const backR: V3 = [0.07, 0, 0.05];
  const backL: V3 = [-0.07, 0, 0.05];
  const tail: V3 = [0, 0.1, 0.36];
  const baseR: V3 = [0.025, 0.07, -0.15];
  const baseL: V3 = [-0.025, 0.07, -0.15];
  const neck: V3 = [0, 0.3, -0.24];
  const tris: V3[][] = [
    [top, backR, front], [top, front, backL], [belly, front, backR], [belly, backL, front], // the body
    [top, tail, backR], [top, backL, tail], // the tail
    [baseR, neck, baseL], [[0.022, 0.29, -0.24], [-0.022, 0.29, -0.24], [0, 0.25, -0.38]], // the neck and the head
    [[0.05, 0.1, -0.05], [0.42, 0.24, 0.1], [0.05, 0.08, 0.1]], [[0.05, 0.08, 0.1], [0.42, 0.24, 0.1], [0.07, 0.03, 0.2]], // the right wing
    [[-0.05, 0.1, -0.05], [-0.05, 0.08, 0.1], [-0.42, 0.24, 0.1]], [[-0.05, 0.08, 0.1], [-0.07, 0.03, 0.2], [-0.42, 0.24, 0.1]], // the left wing
  ];
  const pos: number[] = [];
  for (const t of tris) for (const v of t) pos.push(v[0], v[1], v[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

// --- the view -------------------------------------------------------------------------------------------------------------

export interface ViewOptions {
  level: LevelDef;
  world: OpenWorld;
  /** Null when the kit did not load: the boxes are drawn with the game's plain materials. */
  kit: Kit | null;
  M: Materials;
  plan: SupportPlan;
  reduceMotion: () => boolean;
}

/** What the game tells the view each step. */
export interface ViewState {
  /** The ring the crosshair marks. */
  aim: string | null;
  /** The handle in reach (and unlocked), whose wheel lights. */
  handle: string | null;
  /** The thread: from the hand to the ring, or null. */
  thread: { from: V3; to: V3 } | null;
  /** The fold preview (the final level): where the handle in reach would turn its group, each way, and whether it can. */
  preview?: { group: string; index: number; ok: boolean }[];
  /** A tether's thread shown from the pad the player stands at, ring to ring (null: none). */
  tether?: { from: V3; to: V3 } | null;
}

interface RingSet {
  /** Where the three meshes of the set live: the world root, or a group's holder. */
  parent: THREE.Object3D;
  group: string | undefined;
  lit: THREE.Mesh | null;
  locked: THREE.Mesh | null;
  brackets: THREE.Mesh | null;
}

const RING_R = 0.45;
/** The hooks on the street's buildings are smaller than the level's rings. */
const HOOK_R = 0.32;
const RING_TUBE = 0.06;
const KEYSTONE_R = 0.45;
const SHAFT_H = 40;
const COLLECT_SECONDS = 1.5;
const FLASH_SECONDS = 0.4;
const GATE_OPEN_SECONDS = 2.5;

const HOLDER_T = new THREE.Matrix4();
const HOLDER_R = new THREE.Matrix4();
const HOLDER_P = new THREE.Matrix4();

const AXIS_V: Record<'x' | 'y' | 'z', THREE.Vector3> = { x: new THREE.Vector3(1, 0, 0), y: new THREE.Vector3(0, 1, 0), z: new THREE.Vector3(0, 0, 1) };

/** Open cylinder with its colour (and so its glow) running from full at the foot to nothing at the top. */
function shaftGeometry(radius: number, height: number): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(radius, radius, height, 12, 16, true);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const t = pos.getY(i) / height + 0.5;
    const v = (1 - t) ** 1.7 * THREE.MathUtils.smoothstep(t, 0, 0.04);
    col.set([v, v, v], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}

/** The brightness of a column fades to nothing at its sides (where the surface turns away from the eye), so it is a glow, not a pipe. */
function softEdge(m: THREE.MeshBasicMaterial): THREE.MeshBasicMaterial {
  m.onBeforeCompile = (shader) => {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEdgeN;\nvarying vec3 vEdgeV;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvEdgeN = normalize( normalMatrix * normal );\nvEdgeV = ( modelViewMatrix * vec4( position, 1.0 ) ).xyz;');
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vEdgeN;\nvarying vec3 vEdgeV;')
      .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.a *= pow( abs( dot( normalize( vEdgeN ), normalize( - vEdgeV ) ) ), 2.0 );');
  };
  m.customProgramCacheKey = () => 'open-shaft-soft-edge';
  return m;
}

const vec = (v: readonly number[]) => new THREE.Vector3(v[0], v[1], v[2]);

export class LevelView {
  readonly root = new THREE.Group();
  /** What the camera's ray must not pass through: the merged boxes (hidden ones count too: a Raycaster does not read `visible`). */
  readonly colliders: THREE.Object3D[] = [];
  /** The clone of the kit's gilt that rings, wheels and keystones wear: it takes the sky like the kit's own (`giltTakesSky`). */
  readonly gilt: THREE.MeshStandardMaterial;
  private readonly o: ViewOptions;
  private readonly bronze: THREE.MeshStandardMaterial;
  /** The material of each mesh `boxGeometries` makes. */
  private readonly boxMaterials: { [K in keyof BoxMeshes]: THREE.MeshStandardMaterial };
  private readonly holders = new Map<string, THREE.Group>();
  private readonly ringSets: RingSet[] = [];
  private ringKeystones = -1;
  private readonly ringGlow: THREE.Mesh;
  private readonly handleGlow: THREE.Mesh;
  private readonly handleWheels = new Map<string, { at: V3; rotY: number }>();
  private readonly thread: Thread;
  private readonly keystones = new Map<string, { mesh: THREE.Mesh; shaft: THREE.Mesh; material: THREE.MeshStandardMaterial; shaftMaterial: THREE.MeshBasicMaterial; since: number | null; phase: number }>();
  private readonly crane: THREE.InstancedMesh | null;
  private readonly craneIds: string[];
  private readonly craneSince = new Map<string, number>();
  private readonly strips = new Map<string, { material: THREE.MeshBasicMaterial; boxes: BoxDef[] }>();
  private readonly flashes = new Map<string, { group: THREE.Group; material: THREE.MeshBasicMaterial; t: number }>();
  private gate: { holder: THREE.Group; portal: THREE.ShaderMaterial; open: number } | null = null;
  /** The fold preview: per turn group, a ghost of its boxes for each of the two ways (cyan: it can go; red: something is in the way). */
  private readonly ghosts = new Map<string, { ok: THREE.Group; blocked: THREE.Group }[]>();
  private tetherLine: Thread | null = null;
  private t = 0;
  private readonly tmp = new THREE.Matrix4();
  private readonly quat = new THREE.Quaternion();
  private readonly scaleV = new THREE.Vector3();

  constructor(o: ViewOptions) {
    this.o = o;
    const { kit, M, level } = o;
    // Materials. The kit's first variant of a name may carry one piece's baked occlusion map and no vertex colours: a clone
    // for these boxes drops the map and asks for vertex colours (which `boxGeometries` writes).
    const own = (m: THREE.MeshStandardMaterial | undefined, fallback: THREE.MeshStandardMaterial, vertexColors: boolean) => {
      const c = (m ?? fallback).clone();
      c.aoMap = null;
      c.vertexColors = vertexColors;
      c.needsUpdate = true;
      return c;
    };
    const paving = own(kit?.material('M_paving'), M.floor, true);
    const stone = own(kit?.material('M_stone'), M.slabSide, true);
    this.gilt = own(kit?.material('M_gilt'), M.brass, false);
    this.bronze = own(kit?.material('M_bronze_dark') ?? kit?.material('M_bronze_trim'), M.slate, false);
    // The boxes' looks: stone and paving boxes are drawn in the kit's paving (tops) and stone (walls); 'gilt' is the kit's gilt for
    // small accents (it takes the sky like the rings), 'dark' its dark bronze. 'brass' (the machinery: arms, shutters, poles, lift
    // decks) is dark bronze too, after the brief (dark bronze for posts, rails and the bodies of what is operated; gilt only for
    // ornament, cyan for what can be operated): a saturated brass read as yellow plastic over the whole area (2026-11-30 review).
    this.boxMaterials = { paving, stone, gilt: this.gilt, dark: this.bronze, brass: this.bronze };

    // static boxes: a mesh per material (paving tops, stone walls, and the metals that are used); supports reach down to the city's ground
    const statics = level.boxes.filter((b) => b.group === undefined && b.look !== 'none');
    const { tall, piers } = o.plan;
    // the boxes the city draws (its buildings and ground, in the final level): not drawn, but the camera keeps out of them
    const unseen = level.boxes.filter((b) => b.group === undefined && b.look === 'none');
    if (unseen.length) {
      const geo = mergeGeometries(unseen.map((b) => new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]).translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2)), false);
      if (geo) {
        const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial());
        mesh.visible = false;
        mesh.name = 'city-colliders';
        this.root.add(mesh);
        this.colliders.push(mesh);
      }
    }
    const g = boxGeometries(statics, (b) => (tall.has(b.id) ? Math.min(GROUND, b.min[1]) : b.min[1]), { storeys: true });
    this.addBoxMeshes(this.root, g);

    // piers under the thin platforms (instanced kit pieces)
    if (kit) {
      for (const piece of ['pier_a', 'pier_b'] as const) {
        const list = piers.filter((p) => p.piece === piece).map((p) => place(piece, p.x, p.y, p.z, 0, p.scale, p.scale).matrix);
        for (const mesh of kit.instances(piece, list)) this.root.add(mesh);
      }
      // cornices along the top edges of the paving boxes
      const flush = (x: number, y: number, z: number) =>
        statics.some((s) => x > s.min[0] && x < s.max[0] && z > s.min[2] && z < s.max[2] && y > s.min[1] && y <= s.max[1] + 0.05);
      const all = { edges: [] as THREE.Matrix4[], corners: [] as THREE.Matrix4[], edgeTurns: [] as number[], cornerTurns: [] as number[] };
      for (const b of statics) {
        if (b.look !== 'paving' || b.ground) continue;
        const c = corniceMatrices(b, flush);
        all.edges.push(...c.edges);
        all.corners.push(...c.corners);
        all.edgeTurns.push(...c.edgeTurns);
        all.cornerTurns.push(...c.cornerTurns);
      }
      for (const mesh of corniceMeshes(kit, all)) this.root.add(mesh);
    }

    // groups: one holder each, its transform set from the world every step; their boxes are drawn where they are at state 0
    for (const gd of level.groups) {
      const holder = new THREE.Group();
      holder.name = `group:${gd.id}`;
      holder.matrixAutoUpdate = false;
      this.holders.set(gd.id, holder);
      this.root.add(holder);
      const boxes = level.boxes.filter((b) => b.group === gd.id);
      this.addBoxMeshes(holder, boxGeometries(boxes, undefined, gd.kind === 'turn' ? { turning: gd.axis, up: upFaces(gd) } : {}));
      if (kit) {
        const flushNone = () => false;
        const all = { edges: [] as THREE.Matrix4[], corners: [] as THREE.Matrix4[], edgeTurns: [] as number[], cornerTurns: [] as number[] };
        for (const b of boxes) {
          if (b.look !== 'paving') continue;
          const c = corniceMatrices(b, flushNone);
          all.edges.push(...c.edges);
          all.corners.push(...c.corners);
          all.edgeTurns.push(...c.edgeTurns);
          all.cornerTurns.push(...c.cornerTurns);
        }
        for (const mesh of corniceMeshes(kit, all, gd.kind === 'turn' ? gd.axis : undefined)) holder.add(mesh);
      }
      // the blocked flash: a box a little larger than each of the group's, shown for a moment after a refusal
      const flash = new THREE.Group();
      flash.visible = false;
      const flashMaterial = M.blockedFlash.clone();
      for (const b of boxes) {
        const m = new THREE.Mesh(new THREE.BoxGeometry(b.max[0] - b.min[0] + 0.3, b.max[1] - b.min[1] + 0.3, b.max[2] - b.min[2] + 0.3), flashMaterial);
        m.position.set((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2);
        flash.add(m);
      }
      holder.add(flash);
      this.flashes.set(gd.id, { group: flash, material: flashMaterial, t: 0 });
      // the clock's strip
      if (gd.kind === 'clock') {
        const strip = M.glow.clone();
        const geo = mergeGeometries(boxes.flatMap((b) => this.stripGeometries(b)), false);
        if (geo) {
          const mesh = new THREE.Mesh(geo, strip);
          mesh.castShadow = mesh.receiveShadow = false;
          holder.add(mesh);
          this.strips.set(gd.id, { material: strip, boxes });
        }
      }
    }

    // rings (merged per static set and per group, rebuilt when the keystones change which are lit)
    const sets = new Map<string | undefined, RingSet>();
    for (const a of level.anchors) {
      if (!sets.has(a.group)) sets.set(a.group, { parent: a.group !== undefined ? this.holders.get(a.group) ?? this.root : this.root, group: a.group, lit: null, locked: null, brackets: null });
    }
    this.ringSets.push(...sets.values());
    this.ringGlow = new THREE.Mesh(new THREE.TorusGeometry(RING_R, RING_TUBE * 1.5, 8, 28), M.glow);
    this.ringGlow.visible = false;
    this.ringGlow.castShadow = this.ringGlow.receiveShadow = false;
    this.root.add(this.ringGlow);
    this.rebuildRings(0);

    // handles: a post and a gilt wheel each, merged; the wheel of the one in reach lights with cyan glass
    this.buildHandles(statics);
    this.handleGlow = new THREE.Mesh(new THREE.TorusGeometry(0.4, 0.075, 8, 28), M.glow);
    this.handleGlow.visible = false;
    this.handleGlow.castShadow = this.handleGlow.receiveShadow = false;
    this.root.add(this.handleGlow);

    this.thread = new Thread(threadMaterial(accentOf(M), 3, 1), 0.035);
    this.root.add(this.thread.mesh);

    // keystones: a turning gilt octahedron and a faint gilt light shaft
    const octa = new THREE.OctahedronGeometry(KEYSTONE_R);
    const shaftGeo = shaftGeometry(0.5, SHAFT_H);
    level.objectives.forEach((ob, i) => {
      if (ob.kind !== 'keystone') return;
      const material = this.gilt.clone();
      const mesh = new THREE.Mesh(octa, material);
      mesh.castShadow = true;
      const shaftMaterial = softEdge(new THREE.MeshBasicMaterial({
        color: this.gilt.color.clone().multiplyScalar(1.4), vertexColors: true, transparent: true, opacity: 0.2, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      }));
      const shaft = new THREE.Mesh(shaftGeo, shaftMaterial);
      shaft.castShadow = shaft.receiveShadow = false;
      shaft.frustumCulled = false;
      this.root.add(mesh, shaft);
      this.keystones.set(ob.id, { mesh, shaft, material, shaftMaterial, since: null, phase: i * 1.7 });
    });
    // cranes: one instanced mesh of twelve-triangle paper birds
    const craneObjs = level.objectives.filter((ob) => ob.kind === 'crane');
    this.craneIds = craneObjs.map((ob) => ob.id);
    if (craneObjs.length > 0) {
      const paper = new THREE.MeshStandardMaterial({ color: new THREE.Color(0.9, 0.88, 0.82), roughness: 0.9, metalness: 0, flatShading: true, side: THREE.DoubleSide });
      this.crane = new THREE.InstancedMesh(craneGeometry(), paper, craneObjs.length);
      this.crane.castShadow = true;
      this.crane.frustumCulled = false;
      this.root.add(this.crane);
    } else this.crane = null;

    // the fold preview: ghosts of the turn groups (area 1's language: cyan where it can go, red where it is in the way)
    if (level.foldPreview) {
      const accent = accentOf(M);
      const red = new THREE.Color(1, 0.18, 0.15);
      const fill = (c: THREE.Color, o: number) => new THREE.MeshBasicMaterial({ color: c.clone(), transparent: true, opacity: o, depthWrite: false });
      const line = (c: THREE.Color) => new THREE.LineBasicMaterial({ color: c.clone().multiplyScalar(2.2), transparent: true, opacity: 0.95, depthWrite: false });
      const mats = { okFill: fill(accent, 0.16), okLine: line(accent), noFill: fill(red, 0.2), noLine: line(red) };
      for (const gd of level.groups) {
        if (gd.kind !== 'turn') continue;
        const boxes = level.boxes.filter((b) => b.group === gd.id);
        const geos = boxes.map((b) => new THREE.BoxGeometry(b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]).translate((b.min[0] + b.max[0]) / 2, (b.min[1] + b.max[1]) / 2, (b.min[2] + b.max[2]) / 2));
        const solid = mergeGeometries(geos, false);
        if (!solid) continue;
        const edges = new THREE.EdgesGeometry(solid, 30);
        const make = (f: THREE.Material, l: THREE.Material) => {
          const g = new THREE.Group();
          g.matrixAutoUpdate = false;
          g.visible = false;
          const m = new THREE.Mesh(solid, f);
          m.renderOrder = 5;
          m.castShadow = m.receiveShadow = false;
          const e = new THREE.LineSegments(edges, l);
          e.renderOrder = 6;
          g.add(m, e);
          this.root.add(g);
          return g;
        };
        this.ghosts.set(gd.id, [0, 1].map(() => ({ ok: make(mats.okFill, mats.okLine), blocked: make(mats.noFill, mats.noLine) })));
      }
    }
    // the tethers: a gilt ring on each pad, and the thread from ring to ring while the player stands at a pad
    if (level.tethers?.length) {
      const rings = level.tethers.map((t) => {
        const to = level.tethers!.find((x) => x.id === t.to);
        const face: V3 = to ? [to.at[0] - t.at[0], 0, to.at[2] - t.at[2]] : [0, 0, 1];
        const l = Math.hypot(face[0], face[2]) || 1;
        return new THREE.TorusGeometry(RING_R, RING_TUBE, 8, 28).applyMatrix4(this.ringMatrix([face[0] / l, 0, face[2] / l], t.ring));
      });
      const posts = level.tethers.map((t) => new THREE.CylinderGeometry(0.05, 0.07, t.ring[1] - RING_R - t.at[1], 8).translate(t.ring[0], (t.ring[1] - RING_R + t.at[1]) / 2, t.ring[2]));
      for (const [list, material] of [[rings, this.gilt], [posts, this.bronze]] as const) {
        const merged = mergeGeometries(list, false);
        if (!merged) continue;
        const mesh = new THREE.Mesh(merged, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        this.root.add(mesh);
      }
      this.tetherLine = new Thread(threadMaterial(accentOf(M), 1.6, 0.85), 0.025);
      this.root.add(this.tetherLine!.mesh);
    }

    // the gate at the goal
    if (kit && kit.has('gate')) this.buildGate(kit);
    this.sync(0);
  }

  // --- building ---------------------------------------------------------------------------------------------------------

  private addBoxMeshes(parent: THREE.Object3D, g: BoxMeshes): void {
    for (const key of ['paving', 'stone', 'gilt', 'dark', 'brass'] as const) {
      const geometry = g[key];
      if (!geometry) continue;
      const mesh = new THREE.Mesh(geometry, this.boxMaterials[key]);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      parent.add(mesh);
      this.colliders.push(mesh);
    }
  }

  /** A thin strip along each top edge of a clock box, just inside it. */
  private stripGeometries(b: BoxDef): THREE.BufferGeometry[] {
    const w = 0.14;
    const h = 0.05;
    const y = b.max[1] + h / 2 - 0.01;
    const sx = b.max[0] - b.min[0];
    const sz = b.max[2] - b.min[2];
    const mk = (sizeX: number, sizeZ: number, x: number, z: number) => new THREE.BoxGeometry(sizeX, h, sizeZ).translate(x, y, z);
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    return [
      mk(sx - 2 * w, w, cx, b.min[2] + w / 2 + 0.06), mk(sx - 2 * w, w, cx, b.max[2] - w / 2 - 0.06),
      mk(w, sz, b.min[0] + w / 2 + 0.06, cz), mk(w, sz, b.max[0] - w / 2 - 0.06, cz),
    ];
  }

  private ringMatrix(face: V3 | undefined, at: V3): THREE.Matrix4 {
    const m = new THREE.Matrix4();
    if (face && Math.hypot(face[0], face[2]) > 1e-6) m.makeRotationY(Math.atan2(face[0], face[2]));
    else m.makeRotationX(-Math.PI / 2); // a ring with no wall lies flat, a halo
    return m.setPosition(at[0], at[1], at[2]);
  }

  /** The tori of the lit rings, of the dark (locked) ones, and the brackets of those on a wall, rebuilt for `keystones` collected. */
  private rebuildRings(keystones: number): void {
    if (keystones === this.ringKeystones) return;
    this.ringKeystones = keystones;
    for (const set of this.ringSets) {
      for (const m of [set.lit, set.locked, set.brackets]) {
        if (!m) continue;
        set.parent.remove(m);
        m.geometry.dispose();
      }
      const lit: THREE.BufferGeometry[] = [];
      const locked: THREE.BufferGeometry[] = [];
      const brackets: THREE.BufferGeometry[] = [];
      for (const a of this.o.level.anchors) {
        if (a.group !== set.group) continue;
        const hook = a.kind === 'hook';
        const torus = new THREE.TorusGeometry(hook ? HOOK_R : RING_R, hook ? RING_TUBE * 0.8 : RING_TUBE, 6, hook ? 16 : 28).applyMatrix4(this.ringMatrix(a.face, a.at));
        // (a hook on a building of the street is dark bronze: there are hundreds, and only the aimed one lights)
        (hook || (a.requires ?? 0) > keystones ? locked : lit).push(torus);
        if (a.face && Math.hypot(a.face[0], a.face[2]) > 1e-6) {
          // an arm from the ring's lowest point back towards the wall, and a small plate where it ends
          const f = vec([a.face[0], 0, a.face[2]]).normalize();
          const rotY = Math.atan2(f.x, f.z);
          const arm = new THREE.CylinderGeometry(0.035, 0.035, 0.55, 6).rotateX(Math.PI / 2).translate(0, -RING_R, -0.275);
          const plate = new THREE.BoxGeometry(0.2, 0.2, 0.05).translate(0, -RING_R, -0.575);
          for (const part of [arm, plate]) brackets.push(part.rotateY(rotY).translate(a.at[0], a.at[1], a.at[2]));
        }
      }
      const make = (list: THREE.BufferGeometry[], material: THREE.Material): THREE.Mesh | null => {
        const g = list.length ? mergeGeometries(list, false) : null;
        list.forEach((x) => x.dispose());
        if (!g) return null;
        const mesh = new THREE.Mesh(g, material);
        mesh.castShadow = true;
        mesh.receiveShadow = true;
        set.parent.add(mesh);
        return mesh;
      };
      set.lit = make(lit, this.gilt);
      set.locked = make(locked, this.bronze);
      set.brackets = make(brackets, this.bronze);
    }
  }

  private buildHandles(statics: readonly BoxDef[]): void {
    const posts: THREE.BufferGeometry[] = [];
    const wheels: THREE.BufferGeometry[] = [];
    for (const h of this.o.level.handles) {
      const pivot = this.o.level.groups.find((g) => g.id === h.controls);
      const toward = pivot && pivot.kind === 'turn' ? vec(pivot.pivot).sub(vec(h.at)) : new THREE.Vector3(0, 0, 1);
      toward.y = 0;
      const rotY = toward.lengthSq() > 1e-6 ? Math.atan2(toward.x, toward.z) : 0;
      // the post stands on the highest box top under the handle (within 3 m), or is 1.2 m long
      let floor: number | null = null;
      for (const s of statics)
        if (h.at[0] > s.min[0] && h.at[0] < s.max[0] && h.at[2] > s.min[2] && h.at[2] < s.max[2] && s.max[1] <= h.at[1] + 0.05 && s.max[1] >= h.at[1] - 3)
          floor = floor === null ? s.max[1] : Math.max(floor, s.max[1]);
      const len = floor === null ? 1.2 : Math.max(0.3, h.at[1] - floor);
      posts.push(new THREE.CylinderGeometry(0.06, 0.08, len, 8).translate(h.at[0], h.at[1] - len / 2, h.at[2]));
      const wheel = [
        new THREE.TorusGeometry(0.4, 0.05, 8, 28),
        new THREE.CylinderGeometry(0.09, 0.09, 0.1, 10).rotateX(Math.PI / 2),
        ...[0, 1, 2, 3].map((k) => new THREE.BoxGeometry(0.8, 0.04, 0.04).rotateZ((k * Math.PI) / 4)),
      ];
      const m = new THREE.Matrix4().makeRotationY(rotY).setPosition(h.at[0], h.at[1], h.at[2]);
      for (const part of wheel) wheels.push(part.applyMatrix4(m));
      this.handleWheels.set(h.id, { at: h.at, rotY });
    }
    for (const [list, material] of [[posts, this.bronze], [wheels, this.gilt]] as const) {
      const merged = list.length ? mergeGeometries(list, false) : null;
      if (!merged) continue;
      const mesh = new THREE.Mesh(merged, material);
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.root.add(mesh);
    }
  }

  private buildGate(kit: Kit): void {
    const { goal, spawn } = this.o.level;
    const holder = new THREE.Group();
    const gate = kit.build([{ piece: 'gate', matrix: new THREE.Matrix4() }]);
    const disc = kit.build([{ piece: 'CoreDisc', matrix: new THREE.Matrix4() }]);
    disc.position.copy(kit.origin('CoreDisc'));
    const portal = portalMaterial(accentOf(this.o.M));
    disc.traverse((x) => {
      const mesh = x as THREE.Mesh;
      if (!mesh.isMesh) return;
      prepareDisc(mesh.geometry);
      mesh.material = portal;
      mesh.castShadow = false;
    });
    holder.add(gate, disc);
    holder.position.set(goal.at[0], goal.at[1], goal.at[2]);
    holder.rotation.y = Math.atan2(spawn.at[0] - goal.at[0], spawn.at[2] - goal.at[2]); // its face towards where the player starts
    holder.scale.setScalar(0.7);
    this.root.add(holder);
    this.gate = { holder, portal, open: 0 };
  }

  // --- per step ---------------------------------------------------------------------------------------------------------

  /** A refusal: the group's boxes flash for 0.4 s. */
  flash(group: string): void {
    const f = this.flashes.get(group);
    if (f) f.t = FLASH_SECONDS;
  }

  /** The objective was collected just now: it rises and fades over 1.5 s (a crane just goes). */
  collected(id: string): void {
    const k = this.keystones.get(id);
    if (k) k.since = this.t;
    else this.craneSince.set(id, this.t);
  }

  /** Put the collected objectives (a restored run) away at once, or bring all back (a new start). */
  syncObjectives(done: ReadonlySet<string>): void {
    for (const [id, k] of this.keystones) k.since = done.has(id) ? -1e9 : null;
    for (const id of this.craneIds) if (done.has(id)) this.craneSince.set(id, -1e9);
    else this.craneSince.delete(id);
  }

  /** The kit's gilt materials of this view, for `giltTakesSky`. */
  giltMaterials(): THREE.MeshStandardMaterial[] {
    return [this.gilt, ...[...this.keystones.values()].map((k) => k.material)];
  }

  /** Where the thread hangs now (null: hidden). */
  setThread(thread: { from: V3; to: V3 } | null): void {
    if (thread) this.thread.place(thread.from, thread.to);
    else this.thread.hide();
  }

  update(dt: number, s: ViewState): void {
    this.t += dt;
    this.sync(dt);
    this.setThread(s.thread);
    // the targeted ring and the handle in reach
    if (s.aim) {
      const a = this.o.world.anchorDef(s.aim);
      if (a) {
        const parent = a.group !== undefined ? this.holders.get(a.group) ?? this.root : this.root;
        if (this.ringGlow.parent !== parent) parent.add(this.ringGlow);
        this.ringGlow.matrix.copy(this.ringMatrix(a.face, a.at));
        this.ringGlow.matrixAutoUpdate = false;
        this.ringGlow.visible = true;
      }
    } else this.ringGlow.visible = false;
    // the fold preview
    for (const [gid, pair] of this.ghosts) {
      const want = (s.preview ?? []).filter((p) => p.group === gid);
      pair.forEach((ghost, k) => {
        const p = want[k];
        ghost.ok.visible = !!p && p.ok;
        ghost.blocked.visible = !!p && !p.ok;
        if (!p) return;
        const g = this.o.level.groups.find((x) => x.id === gid);
        if (!g || g.kind !== 'turn') return;
        const m = quarterMatrix(g.axis, quartersOf(g, p.index));
        HOLDER_R.set(m[0], m[1], m[2], 0, m[3], m[4], m[5], 0, m[6], m[7], m[8], 0, 0, 0, 0, 1);
        HOLDER_T.makeTranslation(g.pivot[0], g.pivot[1], g.pivot[2]);
        HOLDER_P.makeTranslation(-g.pivot[0], -g.pivot[1], -g.pivot[2]);
        const into = p.ok ? ghost.ok : ghost.blocked;
        into.matrix.copy(HOLDER_T).multiply(HOLDER_R).multiply(HOLDER_P);
        // (a slow breath, so a ghost never reads as a solid: none with reduceMotion)
        const breath = this.o.reduceMotion() ? 1 : 0.8 + 0.2 * Math.sin(this.t * 4);
        (into.children[0] as THREE.Mesh<THREE.BufferGeometry, THREE.MeshBasicMaterial>).material.opacity = (p.ok ? 0.16 : 0.2) * breath;
      });
    }
    if (this.tetherLine) {
      if (s.tether) this.tetherLine.place(s.tether.from, s.tether.to);
      else this.tetherLine.hide();
    }
    const hw = s.handle ? this.handleWheels.get(s.handle) : undefined;
    if (hw) {
      this.handleGlow.matrixAutoUpdate = false;
      this.handleGlow.matrix.makeRotationY(hw.rotY).setPosition(hw.at[0], hw.at[1], hw.at[2]);
      this.handleGlow.visible = true;
    } else this.handleGlow.visible = false;
    this.root.updateMatrixWorld(true); // (the camera's ray reads the colliders' matrices before the frame is drawn)
  }

  /** Everything that follows the world's state: group transforms, ring colours, keystones, cranes, strips, flashes, the gate. */
  private sync(dt: number): void {
    const { world, level } = this.o;
    for (const gd of level.groups) {
      const holder = this.holders.get(gd.id)!;
      const tr = world.groupTransform(gd.id);
      if (tr?.kind === 'clock') holder.matrix.makeTranslation(tr.offset[0], tr.offset[1], tr.offset[2]);
      else if (tr?.kind === 'turn') {
        HOLDER_T.makeTranslation(tr.pivot[0], tr.pivot[1], tr.pivot[2]);
        HOLDER_R.makeRotationAxis(AXIS_V[tr.axis], tr.angle);
        HOLDER_P.makeTranslation(-tr.pivot[0], -tr.pivot[1], -tr.pivot[2]);
        holder.matrix.copy(HOLDER_T).multiply(HOLDER_R).multiply(HOLDER_P);
      }
      holder.matrixWorldNeedsUpdate = true;
      const f = this.flashes.get(gd.id);
      if (f) {
        f.t = Math.max(0, f.t - dt);
        f.group.visible = f.t > 0;
        f.material.opacity = 0.45 * Math.min(1, f.t / FLASH_SECONDS);
      }
      const strip = this.strips.get(gd.id);
      if (strip && gd.kind === 'clock') {
        const info = world.clockInfo(gd.id);
        // lit while it rests, dimming as the rest runs out; a warning blink in the last 0.45 s (none under reduceMotion)
        let level_ = info.moving ? 0.12 : 0.25 + 0.75 * Math.min(1, info.dwellLeftMs / gd.dwellMs);
        if (!info.moving && info.dwellLeftMs < 450 && !this.o.reduceMotion() && Math.floor(this.t * 14) % 2 === 0) level_ *= 0.3;
        strip.material.color.copy(this.o.M.accent).multiplyScalar(1.8 * level_);
      }
    }
    this.rebuildRings(world.keystones);
    // keystones
    for (const [id, k] of this.keystones) {
      const p = world.objectivePos(id);
      const done = k.since !== null ? this.t - k.since : -1;
      const rise = done < 0 ? 0 : Math.min(1, done / COLLECT_SECONDS);
      const e = 1 - (1 - rise) ** 2;
      k.mesh.visible = k.shaft.visible = done < COLLECT_SECONDS;
      k.mesh.position.set(p[0], p[1] + KEYSTONE_R + 0.6 + 2.2 * e, p[2]);
      k.mesh.rotation.y = this.t * 0.8 + k.phase;
      k.mesh.rotation.x = 0.0;
      k.material.transparent = rise > 0;
      k.material.opacity = 1 - e;
      k.shaft.position.set(p[0], p[1] + 0.6 + SHAFT_H / 2, p[2]);
      k.shaftMaterial.opacity = 0.2 * (1 - e);
    }
    // cranes: bobbing a little, turning slowly; collected ones leave
    if (this.crane) {
      const q = this.quat;
      this.craneIds.forEach((id, i) => {
        const p = world.objectivePos(id);
        const gone = this.craneSince.has(id) ? this.t - this.craneSince.get(id)! : -1;
        const shrink = gone < 0 ? 1 : Math.max(0, 1 - gone / 0.5);
        q.setFromAxisAngle(AXIS_V.y, this.t * 0.4 + i * 2.1);
        this.scaleV.setScalar(shrink);
        this.tmp.compose(new THREE.Vector3(p[0], p[1] + 0.25 + Math.sin(this.t * 1.6 + i * 1.3) * 0.07, p[2]), q, this.scaleV);
        this.crane!.setMatrixAt(i, this.tmp);
      });
      this.crane.instanceMatrix.needsUpdate = true;
    }
    // the gate: its core dim until the keystones the goal needs are in, then lit
    if (this.gate) {
      const want = world.keystones >= level.goal.requires ? 1 : 0;
      this.gate.open += Math.sign(want - this.gate.open) * Math.min(Math.abs(want - this.gate.open), dt / GATE_OPEN_SECONDS);
      this.gate.portal.uniforms.uOpen.value = this.gate.open;
      this.gate.portal.uniforms.uTime.value = this.t;
    }
  }
}
