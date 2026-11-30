// The level of the open runtime as meshes: the boxes (merged by material, textured with the kit's paving and stone by box
// projection in metres), the supports under them, cornices, rings, handles, keystones, cranes, the gate and the clock strips.
// The physics lives in src/open (physics.ts, world.ts) and knows nothing of this file; this only draws what the world says.
// Axes: x east, y up, z south (north is -z). Metres. See docs/design/area3.md section 5.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { pierKeepOut } from '../game/foldcity/keepout.ts';
import type { KeepOut } from '../game/foldcity/morphplan.ts';
import { GROUND_Y, Z0 } from '../game/foldcity/sheet.ts';
import { place, type Kit } from '../game/kit.ts';
import type { Materials } from '../game/materials.ts';
import { portalMaterial, prepareDisc } from '../game/portal.ts';
import { Thread, threadMaterial } from '../game/thread.ts';
import type { BoxDef, LevelDef, V3 } from './types.ts';
import type { OpenWorld } from './world.ts';

// --- numbers of the art brief ---------------------------------------------------------------------------------------------

/** How often each material's texture repeats, in metres (as on the kit's own pieces). */
export const PAVING_REPEAT = 4;
export const STONE_REPEAT = 3;
/** Vertex colours: tops are the brightest surfaces; walls fall from SIDE_TOP at the top edge to SIDE_LOW, SIDE_FALL metres lower; bottoms are darkest. */
export const TOP_TONE = 1;
export const SIDE_TOP_TONE = 0.6;
export const SIDE_LOW_TONE = 0.35;
export const SIDE_FALL = 20;
export const BOTTOM_TONE = 0.3;
/** A box reaching down to this height (its min y) is a tower or a wall: it is drawn down to the background city's ground. */
export const TALL_FROM = -20;
export const GROUND = GROUND_Y;
/** A paving box thinner than this gets piers under it. */
export const THIN = 3;
/** One support (a pier, or a masonry foot) every this many metres along a long box. */
export const SUPPORT_SPACING = 12;
/** The half sides of the kit's piers (kitLayout.ts), and the platform side from which the thick one is used. */
const PIER_HALF = { pier_a: 1.7, pier_b: 3.4 } as const;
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
    if (b.group !== undefined) continue;
    const dx = b.max[0] - b.min[0];
    const dz = b.max[2] - b.min[2];
    const cx = (b.min[0] + b.max[0]) / 2;
    const cz = (b.min[2] + b.max[2]) / 2;
    const alongX = dx >= dz;
    const long = alongX ? dx : dz;
    const short = alongX ? dz : dx;
    const n = Math.max(1, Math.ceil(long / SUPPORT_SPACING));
    const spotsOf = alongX ? along(b.min[0], b.max[0], n).map((x) => ({ x, z: cz })) : along(b.min[2], b.max[2], n).map((z) => ({ x: cx, z }));
    if (b.min[1] <= TALL_FROM) {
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

export class Acc {
  readonly pos: number[] = [];
  readonly nor: number[] = [];
  readonly uv: number[] = [];
  readonly col: number[] = [];
  readonly idx: number[] = [];

  /** A quad, counter-clockwise seen from outside (the normal's side). */
  quad(p: readonly V3[], n: V3, uv: readonly (readonly [number, number])[], tone: readonly number[]): void {
    const base = this.pos.length / 3;
    for (let i = 0; i < 4; i++) {
      this.pos.push(p[i][0], p[i][1], p[i][2]);
      this.nor.push(n[0], n[1], n[2]);
      this.uv.push(uv[i][0], uv[i][1]);
      this.col.push(tone[i], tone[i], tone[i]);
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

/** The tone of a wall at height y under a top edge at `top`. */
export const wallTone = (top: number, y: number): number => SIDE_TOP_TONE + (SIDE_LOW_TONE - SIDE_TOP_TONE) * Math.min(1, Math.max(0, (top - y) / SIDE_FALL));

/**
 * Add one box to the accumulators: its top to `paving` when the box is paving and to `stone` otherwise; every other face to
 * `stone`. `drawMin` draws it lower than it is (a support). UVs are box-projected in metres on each face's plane, so a
 * texture keeps its size on every box and runs on across a big face.
 */
export function addBox(paving: Acc, stone: Acc, b: BoxDef, drawMin: number = b.min[1]): void {
  const [x0, y0, z0] = [b.min[0], drawMin, b.min[2]];
  const [x1, y1, z1] = b.max;
  const [ou, ov] = uvOffset(b.id);
  const top = b.look === 'paving' ? paving : stone;
  const rt = b.look === 'paving' ? PAVING_REPEAT : STONE_REPEAT;
  const rs = STONE_REPEAT;
  // top (+y) and bottom (-y)
  top.quad(
    [[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0],
    [[x0 / rt + ou, z0 / rt + ov], [x0 / rt + ou, z1 / rt + ov], [x1 / rt + ou, z1 / rt + ov], [x1 / rt + ou, z0 / rt + ov]], [TOP_TONE, TOP_TONE, TOP_TONE, TOP_TONE],
  );
  stone.quad(
    [[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0],
    [[x0 / rs + ou, z0 / rs + ov], [x1 / rs + ou, z0 / rs + ov], [x1 / rs + ou, z1 / rs + ov], [x0 / rs + ou, z1 / rs + ov]], [BOTTOM_TONE, BOTTOM_TONE, BOTTOM_TONE, BOTTOM_TONE],
  );
  // the four walls, in rows (the tone is a straight fall over SIDE_FALL metres, so a row ends there)
  const rows = [y1];
  if (y0 < y1 - SIDE_FALL) rows.push(y1 - SIDE_FALL);
  rows.push(y0);
  // (left and right as seen from outside, and the normal)
  const walls: { l: readonly [number, number]; r: readonly [number, number]; n: V3; ul: number; ur: number }[] = [
    { l: [x1, z1], r: [x1, z0], n: [1, 0, 0], ul: -z1, ur: -z0 },
    { l: [x0, z0], r: [x0, z1], n: [-1, 0, 0], ul: z0, ur: z1 },
    { l: [x0, z1], r: [x1, z1], n: [0, 0, 1], ul: x0, ur: x1 },
    { l: [x1, z0], r: [x0, z0], n: [0, 0, -1], ul: -x1, ur: -x0 },
  ];
  for (const w of walls)
    for (let k = 0; k + 1 < rows.length; k++) {
      const hi = rows[k];
      const lo = rows[k + 1];
      stone.quad(
        [[w.l[0], lo, w.l[1]], [w.r[0], lo, w.r[1]], [w.r[0], hi, w.r[1]], [w.l[0], hi, w.l[1]]], w.n,
        [[w.ul / rs + ou, -lo / rs + ov], [w.ur / rs + ou, -lo / rs + ov], [w.ur / rs + ou, -hi / rs + ov], [w.ul / rs + ou, -hi / rs + ov]],
        [wallTone(y1, lo), wallTone(y1, lo), wallTone(y1, hi), wallTone(y1, hi)],
      );
    }
}

/** The merged geometry of a set of boxes: paving tops, and everything else (null where a set has none). */
export function boxGeometries(boxes: readonly BoxDef[], drawMin: (b: BoxDef) => number = (b) => b.min[1]): { paving: THREE.BufferGeometry | null; stone: THREE.BufferGeometry | null } {
  const paving = new Acc();
  const stone = new Acc();
  for (const b of boxes) addBox(paving, stone, b, drawMin(b));
  return { paving: paving.empty ? null : paving.geometry(), stone: stone.empty ? null : stone.geometry() };
}

// --- cornices (pure) ------------------------------------------------------------------------------------------------------

const CORNICE_LEN = 4;

/**
 * Where the kit's `edge_cornice` goes along the top edges of a paving box: pieces of 4 m from the corner, the last scaled to
 * fit. The piece is modelled on the north edge of a 4 m cell about the origin, so each is put at the middle of such a cell
 * against the edge, turned to the side the edge is on. An edge another box stands against (flush) has none.
 * `corner_outer` closes the corners where two cornices meet.
 */
export function corniceMatrices(b: BoxDef, flush: (x: number, y: number, z: number) => boolean): { edges: THREE.Matrix4[]; corners: THREE.Matrix4[] } {
  const edges: THREE.Matrix4[] = [];
  const corners: THREE.Matrix4[] = [];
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
    }
    open[s] = any;
  };
  side('N');
  side('E');
  side('S');
  side('W');
  // a corner between sides s and the next one clockwise: turns k, the cell's centre 2 m in from both
  const corner = (k: number, ok: boolean, cx: number, cz: number) => {
    if (ok) corners.push(place('corner_outer', cx, y, cz, k).matrix);
  };
  corner(0, open.N && open.E, x1 - 2, z0 + 2);
  corner(1, open.E && open.S, x1 - 2, z1 - 2);
  corner(2, open.S && open.W, x0 + 2, z1 - 2);
  corner(3, open.W && open.N, x0 + 2, z0 + 2);
  return { edges, corners };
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

    // static boxes: two meshes (paving tops, everything else); supports reach down to the city's ground
    const statics = level.boxes.filter((b) => b.group === undefined);
    const { tall, piers } = o.plan;
    const g = boxGeometries(statics, (b) => (tall.has(b.id) ? Math.min(GROUND, b.min[1]) : b.min[1]));
    this.addBoxMeshes(this.root, g, paving, stone);

    // piers under the thin platforms (instanced kit pieces)
    if (kit) {
      for (const piece of ['pier_a', 'pier_b'] as const) {
        const list = piers.filter((p) => p.piece === piece).map((p) => place(piece, p.x, p.y, p.z, 0, p.scale, p.scale).matrix);
        for (const mesh of kit.instances(piece, list)) this.root.add(mesh);
      }
      // cornices along the top edges of the paving boxes
      const flush = (x: number, y: number, z: number) =>
        statics.some((s) => x > s.min[0] && x < s.max[0] && z > s.min[2] && z < s.max[2] && y > s.min[1] && y <= s.max[1] + 0.05);
      const edges: THREE.Matrix4[] = [];
      const corners: THREE.Matrix4[] = [];
      for (const b of statics) {
        if (b.look !== 'paving') continue;
        const c = corniceMatrices(b, flush);
        edges.push(...c.edges);
        corners.push(...c.corners);
      }
      for (const mesh of [...kit.instances('edge_cornice', edges), ...kit.instances('corner_outer', corners)]) this.root.add(mesh);
    }

    // groups: one holder each, its transform set from the world every step; their boxes are drawn where they are at state 0
    for (const gd of level.groups) {
      const holder = new THREE.Group();
      holder.name = `group:${gd.id}`;
      holder.matrixAutoUpdate = false;
      this.holders.set(gd.id, holder);
      this.root.add(holder);
      const boxes = level.boxes.filter((b) => b.group === gd.id);
      this.addBoxMeshes(holder, boxGeometries(boxes), paving, stone);
      if (kit) {
        const flushNone = () => false;
        const edges: THREE.Matrix4[] = [];
        const corners: THREE.Matrix4[] = [];
        for (const b of boxes) {
          if (b.look !== 'paving') continue;
          const c = corniceMatrices(b, flushNone);
          edges.push(...c.edges);
          corners.push(...c.corners);
        }
        for (const mesh of [...kit.instances('edge_cornice', edges), ...kit.instances('corner_outer', corners)]) holder.add(mesh);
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

    // the gate at the goal
    if (kit && kit.has('gate')) this.buildGate(kit);
    this.sync(0);
  }

  // --- building ---------------------------------------------------------------------------------------------------------

  private addBoxMeshes(parent: THREE.Object3D, g: { paving: THREE.BufferGeometry | null; stone: THREE.BufferGeometry | null }, paving: THREE.Material, stone: THREE.Material): void {
    for (const [geometry, material] of [[g.paving, paving], [g.stone, stone]] as const) {
      if (!geometry) continue;
      const mesh = new THREE.Mesh(geometry, material);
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
        const torus = new THREE.TorusGeometry(RING_R, RING_TUBE, 8, 28).applyMatrix4(this.ringMatrix(a.face, a.at));
        ((a.requires ?? 0) > keystones ? locked : lit).push(torus);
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
