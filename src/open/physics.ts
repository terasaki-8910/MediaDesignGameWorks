// The movement core of the open world: constants, the axis-separated collision move, and the player controller.
// Pure TypeScript (no three.js, no DOM, no Math.random). Numbers are in metres, seconds and m/s, and every one of them
// is an exported constant that tests/open/physics.test.ts checks. See docs/design/area3.md section 2.
//
// One call of `stepPlayer(world, player, input, dt)` is one tick of everything: it advances the world (`world.step`),
// then moves the player. dt may be any value in (0, 1/60]; tests and bots use exactly 1/60.
//
// Interpretations of the spec (also listed in the report of the task):
// - The x2.2 gravity of a released jump applies only to the rising part of a jump (state `jumping`). A rise that did
//   not come from a jump (a thread release, a zip pop) feels plain gravity, or the thread's +2 m/s and the pop's 7 m/s
//   would be cut short.
// - Vertical motion is integrated with the average of the old and the new velocity, so a held jump peaks at 1.62 m.
// - On a zip, 'arrival' (chest within 0.6 m of the target point) is the trigger only: the last stretch is flown (with
//   collisions) to the point 1 m below the ring, and the ledge probe starts from there.
// - Overlaps are resolved at the end of every step in every mode except 'ride': the smallest push of at most 1 m among
//   the six axis directions that ends free; if there is none the player is crushed.
// - A mantle can also start from a swing (the thread is released), when the input pushes into the face; the centre of
//   the body must end over the top surface.
// - A respawn is placed on the last safe spot after 0.6 s, but waits (at most 5 s) while a clockwork box is over that
//   spot, instead of placing the body inside it and crushing again.
// - A thread that is lost for any reason other than letting go of the button does not re-attach while the button is
//   still held.
// - A thread attaches whenever the button is held, a target is valid and nothing is attached: not only on the press.
// - With no input in the air the body brakes at 18 m/s^2 down to the top speed (above it, only the 2 m/s^2 decay).
// - The goal and the objectives are measured from the centre of the body (feet + 0.9 m).
import { planSwing, pathAt, type SwingPath } from '../game/swing.ts';
import type { OpenEvent, TetherDef, V3 } from './types.ts';
import type { CollisionBox, OpenWorld, TurnPlan } from './world.ts';
import { RING_EXEMPT, SWING_RANGE, TURN_REACH, TURN_SAMPLE_DEG, TURN_SHRINK, turnSamples } from './world.ts';
import {
  type Axis,
  add3,
  angleMatrix,
  copy3,
  dist3,
  dot3,
  finite3,
  len3,
  overlaps,
  quarterMatrix,
  rotateAbout,
  scale3,
  shrinkBox,
  sub3,
  unit3,
} from './geom.ts';

export * from './geom.ts';
// the constants that live next to the world code that uses them
export { RING_EXEMPT, SWING_RANGE, TURN_REACH, TURN_SAMPLE_DEG, TURN_SHRINK };

// --- constants ------------------------------------------------------------------------------------------------------

export const PLAYER_W = 0.7;
export const PLAYER_H = 1.8;
export const PLAYER_HALF = PLAYER_W / 2;
/** Chest = feet + 1.3 m. The centre of the body (objectives) = feet + 0.9 m. */
export const CHEST_HEIGHT = 1.3;
export const CENTRE_HEIGHT = 0.9;

export const WALK_SPEED = 5;
export const SPRINT_MULT = 1.6;
export const SPRINT_SPEED = WALK_SPEED * SPRINT_MULT;
export const GROUND_ACCEL = 60;
export const GROUND_DECEL = 50;
export const AIR_ACCEL = 18;
export const AIR_DECAY = 2;

export const JUMP_SPEED = 9;
export const GRAVITY = 25;
export const RELEASE_GRAVITY_MULT = 2.2;
export const FALL_GRAVITY_MULT = 1.35;
export const TERMINAL_SPEED = 35;
export const COYOTE_TIME = 0.12;
export const JUMP_BUFFER_TIME = 0.12;
export const SUBSTEP_MAX_MOVE = 0.25;
/** The slowest fall (m/s) that counts as a landing event. */
export const LAND_EVENT_MIN = 1.5;

export const STEP_UP_HEIGHT = 0.5;
export const STEP_DOWN_HEIGHT = 0.5;

export const MANTLE_MIN = 0.5;
export const MANTLE_MAX_GROUND = 1.55;
export const MANTLE_MAX_AIR = 2.0;
export const MANTLE_REACH = 0.5;
export const MANTLE_INSET = 0.45;
export const MANTLE_DOT = 0.6;
export const MANTLE_TIME = 0.35;
/** The share of the mantle time spent rising; the rest moves in. */
export const MANTLE_RISE_SHARE = 0.6;

export const RESPAWN_TIME = 0.6;
export const SAFE_INTERVAL = 0.2;
export const SAFE_INSET = 0.6;
export const CRUSH_PUSH = 1;
/** The longest a respawn waits for the last safe spot to be free (seconds). */
export const RESPAWN_WAIT_MAX = 5;

export const SWING_MIN_ROPE = 3;
export const SWING_ROPE_SHRINK = 0.8;
export const SWING_SHRINK_TIME = 0.3;
export const SWING_LAUNCH_UP = 4.5;
export const SWING_LAUNCH_TOWARDS = 3;
export const SWING_ACCEL = 7;
export const SWING_MAX_SPEED = 28;
export const SWING_RELEASE_UP = 2;
export const SWING_LOS_GRACE = 0.15;

export const ZIP_BELOW_RING = 1.0;
export const ZIP_ACCEL = 80;
export const ZIP_SPEED = 24;
export const ZIP_ARRIVE = 0.6;
export const ZIP_PROBE = 0.9;
export const ZIP_POP_UP = 7;
export const ZIP_POP_FORWARD = 3;
export const ZIP_LEDGE_BELOW = 0.5;
export const ZIP_LEDGE_ABOVE = 1.6;

export const OBJECTIVE_RADIUS = 1.3;

/** A tether's pad: the feet within this of its point (horizontally), on the ground, can swing along its thread. */
export const TETHER_PAD = 1.6;
/** ...and the pad's floor within this of the feet, up or down. */
export const TETHER_PAD_UP = 0.6;

/** Overlap tolerances. */
const LATERAL_EPS = 1e-6;
const IGNORE_PENETRATION = 1e-3;
const RESOLVE_EPS = 1e-3;

// --- input and state ------------------------------------------------------------------------------------------------

export interface PlayerInput {
  /** World-space horizontal move [x, z], length <= 1 (the runtime converts from the camera). */
  move: [number, number];
  sprint: boolean;
  jumpHeld: boolean;
  jumpPressed: boolean;
  swingHeld: boolean;
  swingTarget: string | null;
  zipPressed: boolean;
  zipTarget: string | null;
  /** A one-step request: the runtime sends it on the key press. */
  turn: -1 | 0 | 1;
  returnPressed: boolean;
  /** The press that swings along a tether's thread (the left button, on a pad), and the pad it leaves from. */
  tetherPressed?: boolean;
  tetherFrom?: string | null;
}

export function idleInput(): PlayerInput {
  return { move: [0, 0], sprint: false, jumpHeld: false, jumpPressed: false, swingHeld: false, swingTarget: null, zipPressed: false, zipTarget: null, turn: 0, returnPressed: false };
}

export type PlayerMode = 'move' | 'mantle' | 'swing' | 'zip' | 'ride' | 'hold' | 'respawn' | 'tether';

/** A swing along a tether's thread: its planned path (src/game/swing.ts) from the feet to the far pad, and the time along it. */
interface TetherState {
  from: string;
  to: string;
  a: V3;
  b: V3;
  path: SwingPath;
  t: number;
}

interface MantleState {
  from: V3;
  via: V3;
  to: V3;
  t: number;
  box: string;
  group: string | null;
}

interface ZipState {
  anchor: string;
  target: V3;
  speed: number;
  dir: V3;
}

interface RideState {
  group: string;
  box: string | null;
  feet0: V3;
  yaw0: number;
  pivot: V3;
  axis: Axis;
  quarters: number;
}

export class PlayerState {
  /** The centre of the feet. */
  feet: V3;
  vel: V3 = [0, 0, 0];
  /** Forward is (-sin yaw, 0, -cos yaw): yaw 0 faces north (-z). */
  yaw: number;
  grounded = false;
  /** The id of the box under the feet while grounded. */
  groundBox: string | null = null;
  mode: PlayerMode = 'move';
  /** The ring the thread hangs from while mode is 'swing'. */
  anchor: string | null = null;
  /** The rope length while attached (0 otherwise). */
  rope = 0;
  lastSafe: V3;
  sinceSafe = 0;
  coyote = 0;
  buffer = 0;
  /** Rising because of a jump (variable height applies). */
  jumping = false;
  rope0 = 0;
  swingT = 0;
  losT = 0;
  swingLatch = false;
  zip: ZipState | null = null;
  tether: TetherState | null = null;
  mantle: MantleState | null = null;
  ride: RideState | null = null;
  respawnT = 0;

  constructor(at: V3, yaw: number) {
    this.feet = copy3(at);
    this.lastSafe = copy3(at);
    this.yaw = yaw;
  }

  chest(): V3 {
    return [this.feet[0], this.feet[1] + CHEST_HEIGHT, this.feet[2]];
  }

  centre(): V3 {
    return [this.feet[0], this.feet[1] + CENTRE_HEIGHT, this.feet[2]];
  }

  clone(): PlayerState {
    const c = new PlayerState(this.feet, this.yaw);
    Object.assign(c, structuredClone({ ...this }));
    return c;
  }
}

export function createPlayer(level: { spawn: { at: V3; yaw: number } }): PlayerState {
  return new PlayerState(level.spawn.at, level.spawn.yaw);
}

// --- the collision move ---------------------------------------------------------------------------------------------

export function playerBox(feet: readonly number[]): { min: V3; max: V3 } {
  return { min: [feet[0] - PLAYER_HALF, feet[1], feet[2] - PLAYER_HALF], max: [feet[0] + PLAYER_HALF, feet[1] + PLAYER_H, feet[2] + PLAYER_HALF] };
}

export interface SweepResult {
  moved: number;
  /** The box that stopped the move, or null when it was free. */
  box: CollisionBox | null;
}

/**
 * Move the feet along one axis by `delta`, clamped against the boxes (they stop it exactly at their face). Touching
 * faces of the other two axes do not block. A box the player is already inside by more than 1 mm along the axis is
 * ignored here (the overlap resolution deals with it).
 */
export function sweepAxis(world: OpenWorld, feet: V3, axis: 0 | 1 | 2, delta: number): SweepResult {
  if (delta === 0 || !Number.isFinite(delta)) return { moved: 0, box: null };
  const a = axis;
  const b = (a + 1) % 3;
  const c = (a + 2) % 3;
  const pmin: V3 = [feet[0] - PLAYER_HALF, feet[1], feet[2] - PLAYER_HALF];
  const pmax: V3 = [feet[0] + PLAYER_HALF, feet[1] + PLAYER_H, feet[2] + PLAYER_HALF];
  const qmin = copy3(pmin);
  const qmax = copy3(pmax);
  if (delta > 0) qmax[a] += delta;
  else qmin[a] += delta;
  const abs = Math.abs(delta);
  let allowed = abs;
  let hit: CollisionBox | null = null;
  let hitArea = -1;
  for (const bx of world.query(qmin, qmax)) {
    if (!(pmin[b] < bx.max[b] - LATERAL_EPS && pmax[b] > bx.min[b] + LATERAL_EPS && pmin[c] < bx.max[c] - LATERAL_EPS && pmax[c] > bx.min[c] + LATERAL_EPS)) continue;
    const gap = delta > 0 ? bx.min[a] - pmax[a] : pmin[a] - bx.max[a];
    if (gap < -IGNORE_PENETRATION || gap >= abs) continue;
    const g = Math.max(gap, 0);
    const area = (Math.min(pmax[b], bx.max[b]) - Math.max(pmin[b], bx.min[b])) * (Math.min(pmax[c], bx.max[c]) - Math.max(pmin[c], bx.min[c]));
    if (g < allowed - 1e-9 || (hit !== null && Math.abs(g - allowed) <= 1e-9 && area > hitArea)) {
      allowed = Math.min(g, allowed);
      hit = bx;
      hitArea = area;
    }
  }
  const before = feet[a];
  if (hit) {
    // assign the surface coordinate (not a sum) so heights and walls are exact
    if (a === 1) feet[1] = delta > 0 ? hit.min[1] - PLAYER_H : hit.max[1];
    else feet[a] = delta > 0 ? hit.min[a] - PLAYER_HALF : hit.max[a] + PLAYER_HALF;
  } else feet[a] += delta;
  return { moved: feet[a] - before, box: hit };
}

/** Every box the player box at `feet` overlaps by more than `eps` on all three axes. */
export function overlappingBoxes(world: OpenWorld, feet: readonly number[], eps = RESOLVE_EPS): CollisionBox[] {
  const p = playerBox(feet);
  const out: CollisionBox[] = [];
  for (const bx of world.query(p.min, p.max)) if (overlaps(p.min, p.max, bx.min, bx.max, eps)) out.push(bx);
  return out;
}

/** Move by `d` along Y, then X, then Z; true when any of them was stopped by a box. */
function moveFree(world: OpenWorld, feet: V3, d: readonly number[]): boolean {
  let blocked = false;
  if (sweepAxis(world, feet, 1, d[1]).box) blocked = true;
  if (sweepAxis(world, feet, 0, d[0]).box) blocked = true;
  if (sweepAxis(world, feet, 2, d[2]).box) blocked = true;
  return blocked;
}

/** The smallest push (at most 1 m, along an axis) that frees the player; true when there is none (crushed). */
function resolveOverlaps(world: OpenWorld, p: PlayerState): boolean {
  const over = overlappingBoxes(world, p.feet, RESOLVE_EPS);
  if (over.length === 0) return false;
  const pb = playerBox(p.feet);
  const cands: { axis: number; delta: number }[] = [];
  for (const bx of over)
    for (let a = 0; a < 3; a++) {
      const plus = bx.max[a] - pb.min[a];
      const minus = pb.max[a] - bx.min[a];
      if (plus > 0) cands.push({ axis: a, delta: plus });
      if (minus > 0) cands.push({ axis: a, delta: -minus });
    }
  cands.sort((x, y) => Math.abs(x.delta) - Math.abs(y.delta));
  for (const c of cands) {
    if (Math.abs(c.delta) > CRUSH_PUSH) break;
    const f = copy3(p.feet);
    f[c.axis] += c.delta;
    if (overlappingBoxes(world, f, 1e-4).length === 0) {
      p.feet = f;
      if (p.vel[c.axis] * c.delta < 0) p.vel[c.axis] = 0;
      return false;
    }
  }
  return true;
}

function boxFree(world: OpenWorld, min: readonly number[], max: readonly number[]): boolean {
  for (const bx of world.query(min, max)) if (overlaps(min, max, bx.min, bx.max, 1e-4)) return false;
  return true;
}

// --- mantle ---------------------------------------------------------------------------------------------------------

interface MantlePlan {
  via: V3;
  to: V3;
  box: CollisionBox;
  height: number;
}

/**
 * Where a mantle would put the player, or null. `edge` boxes are the candidates in front; `target` is the point to
 * stand at (feet) given the chosen top, and the paths up and in must be free.
 */
function planClimb(world: OpenWorld, feet: V3, top: number, target: readonly number[]): { via: V3; to: V3 } | null {
  const to: V3 = [target[0], top, target[2]];
  const via: V3 = [feet[0], top, feet[2]];
  const H = PLAYER_HALF;
  // the player box standing at `to` must be free
  const tb = playerBox(to);
  if (!boxFree(world, tb.min, tb.max)) return null;
  // the vertical path: the column from the feet up to the top (and the body above it)
  if (!boxFree(world, [feet[0] - H, feet[1], feet[2] - H], [feet[0] + H, top + PLAYER_H, feet[2] + H])) return null;
  // the way in at the top height
  const lo = [Math.min(feet[0], to[0]) - H, top, Math.min(feet[2], to[2]) - H];
  const hi = [Math.max(feet[0], to[0]) + H, top + PLAYER_H, Math.max(feet[2], to[2]) + H];
  if (!boxFree(world, lo, hi)) return null;
  return { via, to };
}

function planMantle(world: OpenWorld, feet: V3, axis: 0 | 2, sign: 1 | -1, grounded: boolean): MantlePlan | null {
  const lat = axis === 0 ? 2 : 0;
  const front = sign > 0 ? feet[axis] + PLAYER_HALF : feet[axis] - PLAYER_HALF;
  const rmin: V3 = [feet[0] - PLAYER_HALF, feet[1], feet[2] - PLAYER_HALF];
  const rmax: V3 = [feet[0] + PLAYER_HALF, feet[1] + 8, feet[2] + PLAYER_HALF];
  if (sign > 0) {
    rmin[axis] = front;
    rmax[axis] = front + MANTLE_REACH;
  } else {
    rmin[axis] = front - MANTLE_REACH;
    rmax[axis] = front;
  }
  // Every top in front that is within reach is a candidate, the highest first: a ledge further up the same face (out of
  // reach) must not hide one the hands can take. The fit check of planClimb keeps a candidate whose top is covered (a wall
  // built of stacked boxes) from being climbed into.
  const max = grounded ? MANTLE_MAX_GROUND : MANTLE_MAX_AIR;
  const candidates: CollisionBox[] = [];
  for (const bx of world.query(rmin, rmax)) {
    if (!overlaps(rmin, rmax, bx.min, bx.max, 1e-6)) continue;
    const h = bx.max[1] - feet[1];
    if (h >= MANTLE_MIN - 1e-9 && h <= max + 1e-9) candidates.push(bx);
  }
  candidates.sort((a, b) => b.max[1] - a.max[1]);
  for (const best of candidates) {
    const edge = sign > 0 ? best.min[axis] : best.max[axis];
    const target: V3 = [feet[0], best.max[1], feet[2]];
    target[axis] = edge + sign * MANTLE_INSET;
    // the centre must stand over the box's top
    if (!(target[axis] >= best.min[axis] && target[axis] <= best.max[axis] && target[lat] >= best.min[lat] && target[lat] <= best.max[lat])) continue;
    const climb = planClimb(world, feet, best.max[1], target);
    if (climb) return { via: climb.via, to: climb.to, box: best, height: best.max[1] - feet[1] };
  }
  return null;
}

function startMantle(world: OpenWorld, p: PlayerState, plan: { via: V3; to: V3; box: string; height: number }, ev: OpenEvent[]): void {
  p.mantle = { from: copy3(p.feet), via: plan.via, to: plan.to, t: 0, box: plan.box, group: world.groupOfBox(plan.box) };
  p.mode = 'mantle';
  p.vel = [0, 0, 0];
  p.grounded = false;
  p.groundBox = null;
  p.jumping = false;
  const dx = plan.to[0] - p.feet[0];
  const dz = plan.to[2] - p.feet[2];
  if (Math.hypot(dx, dz) > 1e-6) p.yaw = Math.atan2(-dx, -dz);
  ev.push({ type: 'mantle', height: plan.height });
}

function updateMantle(world: OpenWorld, p: PlayerState, dt: number): void {
  const m = p.mantle!;
  if (m.group) {
    const g = world.groupDef(m.group);
    if (g && g.kind === 'clock') {
      const d = world.clockDelta(m.group);
      m.from = add3(m.from, d);
      m.via = add3(m.via, d);
      m.to = add3(m.to, d);
    }
  }
  m.t += dt;
  const rise = MANTLE_TIME * MANTLE_RISE_SHARE;
  if (m.t >= MANTLE_TIME - 1e-9) {
    p.feet = copy3(m.to);
    p.vel = [0, 0, 0];
    p.mode = 'move';
    p.grounded = true;
    p.groundBox = m.box;
    p.mantle = null;
    p.coyote = COYOTE_TIME;
    return;
  }
  const lerp = (a: V3, b: V3, k: number): V3 => [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
  p.feet = m.t < rise ? lerp(m.from, m.via, m.t / rise) : lerp(m.via, m.to, (m.t - rise) / (MANTLE_TIME - rise));
}

// --- the free move (walking, jumping, falling, swinging) ------------------------------------------------------------

interface MoveCtx {
  mv: [number, number];
  mantle: boolean;
  ev: OpenEvent[];
  impact: number;
  mantled: boolean;
}

function tryStepUp(world: OpenWorld, p: PlayerState, axis: 0 | 2, rem: number): boolean {
  if (rem === 0) return false;
  const other = axis === 0 ? 2 : 0;
  const pb = playerBox(p.feet);
  const qmin = copy3(pb.min);
  const qmax = copy3(pb.max);
  if (rem > 0) qmax[axis] += rem;
  else qmin[axis] += rem;
  let top = -Infinity;
  for (const bx of world.query(qmin, qmax)) {
    if (!overlaps(qmin, qmax, bx.min, bx.max, 1e-6)) continue;
    if (!(pb.min[other] < bx.max[other] - LATERAL_EPS && pb.max[other] > bx.min[other] + LATERAL_EPS)) continue;
    if (bx.max[1] > p.feet[1] + 1e-4 && bx.max[1] > top) top = bx.max[1];
  }
  const h = top - p.feet[1];
  if (!(h > 1e-4 && h <= STEP_UP_HEIGHT + 1e-9)) return false;
  const f2: V3 = [p.feet[0], top, p.feet[2]];
  if (overlappingBoxes(world, f2, 1e-4).length > 0) return false;
  const before = f2[axis];
  sweepAxis(world, f2, axis, rem);
  if (Math.abs(f2[axis] - before) < 1e-6) return false;
  p.feet = f2;
  return true;
}

function moveH(world: OpenWorld, p: PlayerState, axis: 0 | 2, d: number, ctx: MoveCtx): void {
  if (d === 0) return;
  const r = sweepAxis(world, p.feet, axis, d);
  if (!r.box) return;
  if (p.grounded && tryStepUp(world, p, axis, d - r.moved)) return;
  if (ctx.mantle) {
    const mvLen = Math.hypot(ctx.mv[0], ctx.mv[1]);
    const sign = d > 0 ? 1 : -1;
    if (mvLen > 1e-6 && ((axis === 0 ? ctx.mv[0] : ctx.mv[1]) * sign) / mvLen > MANTLE_DOT) {
      const plan = planMantle(world, p.feet, axis, sign, p.grounded);
      if (plan) {
        startMantle(world, p, { via: plan.via, to: plan.to, box: plan.box.id, height: plan.height }, ctx.ev);
        ctx.mantled = true;
        return;
      }
    }
  }
  p.vel[axis] = 0;
}

/** Integrate the displacement in substeps of at most 0.25 m per axis: Y, then X, then Z in each. */
function integrate(world: OpenWorld, p: PlayerState, disp: V3, ctx: MoveCtx): void {
  const n = Math.max(1, Math.ceil(Math.max(Math.abs(disp[0]), Math.abs(disp[1]), Math.abs(disp[2])) / SUBSTEP_MAX_MOVE));
  let dy = disp[1] / n;
  const dx = disp[0] / n;
  const dz = disp[2] / n;
  for (let i = 0; i < n; i++) {
    const wasGrounded = p.grounded;
    const r = sweepAxis(world, p.feet, 1, dy);
    if (dy === 0) {
      // landed in an earlier substep (or exactly at an apex): nothing to do on the vertical axis
    } else if (dy < 0) {
      if (r.box) {
        ctx.impact = Math.max(ctx.impact, -p.vel[1]);
        p.grounded = true;
        p.groundBox = r.box.id;
        p.vel[1] = 0;
        dy = 0;
      } else p.grounded = false;
    } else {
      p.grounded = false;
      if (r.box) {
        p.vel[1] = 0;
        dy = 0;
      }
    }
    if (wasGrounded && !p.grounded && p.vel[1] <= 0) {
      // stairs down stay grounded: snap onto a surface up to 0.5 m below
      const f = copy3(p.feet);
      const s = sweepAxis(world, f, 1, -STEP_DOWN_HEIGHT);
      if (s.box) {
        p.feet = f;
        p.grounded = true;
        p.groundBox = s.box.id;
        p.vel[1] = 0;
        dy = 0;
      }
    }
    moveH(world, p, 0, dx, ctx);
    if (ctx.mantled) return;
    moveH(world, p, 2, dz, ctx);
    if (ctx.mantled) return;
  }
}

function moveInput(m: readonly number[]): [number, number] {
  const x = Number.isFinite(m[0]) ? m[0] : 0;
  const z = Number.isFinite(m[1]) ? m[1] : 0;
  const l = Math.hypot(x, z);
  return l > 1 ? [x / l, z / l] : [x, z];
}

/** Move the horizontal velocity towards `target` by at most `maxDelta`. */
function approach(v: V3, tx: number, tz: number, maxDelta: number): void {
  const dx = tx - v[0];
  const dz = tz - v[2];
  const l = Math.hypot(dx, dz);
  if (l <= maxDelta || l < 1e-12) {
    v[0] = tx;
    v[2] = tz;
  } else {
    v[0] += (dx / l) * maxDelta;
    v[2] += (dz / l) * maxDelta;
  }
}

function groundVelocity(p: PlayerState, mv: [number, number], sprint: boolean, dt: number): void {
  const len = Math.hypot(mv[0], mv[1]);
  const speed = sprint && len > 0.01 ? SPRINT_SPEED : WALK_SPEED;
  if (len > 1e-6) approach(p.vel, mv[0] * speed, mv[1] * speed, GROUND_ACCEL * dt);
  else approach(p.vel, 0, 0, GROUND_DECEL * dt);
}

function airVelocity(p: PlayerState, mv: [number, number], sprint: boolean, dt: number): void {
  const len = Math.hypot(mv[0], mv[1]);
  const maxS = sprint && len > 0.01 ? SPRINT_SPEED : WALK_SPEED;
  const speed = Math.hypot(p.vel[0], p.vel[2]);
  const steered: V3 = [p.vel[0], 0, p.vel[2]];
  approach(steered, mv[0] * maxS, mv[1] * maxS, AIR_ACCEL * dt);
  if (speed <= maxS) {
    p.vel[0] = steered[0];
    p.vel[2] = steered[2];
    return;
  }
  // above the top speed (from a swing): steering turns the velocity but does not cut it; it decays at 2 m/s^2
  const keep = Math.max(maxS, speed - AIR_DECAY * dt);
  const dir = unit3(steered);
  const d = dir[0] === 0 && dir[2] === 0 ? unit3([p.vel[0], 0, p.vel[2]]) : dir;
  p.vel[0] = d[0] * keep;
  p.vel[2] = d[2] * keep;
}

function swingVelocity(world: OpenWorld, p: PlayerState, mv: [number, number], dt: number): void {
  const ring = world.anchorPos(p.anchor!);
  const rhat = unit3(sub3(p.chest(), ring));
  const w: V3 = [mv[0], 0, mv[1]];
  const k = dot3(w, rhat);
  const a: V3 = [(w[0] - rhat[0] * k) * SWING_ACCEL, (w[1] - rhat[1] * k) * SWING_ACCEL, (w[2] - rhat[2] * k) * SWING_ACCEL];
  p.vel[0] += a[0] * dt;
  p.vel[1] += a[1] * dt - GRAVITY * dt;
  p.vel[2] += a[2] * dt;
  const s = len3(p.vel);
  if (s > SWING_MAX_SPEED) p.vel = scale3(p.vel, SWING_MAX_SPEED / s);
}

// --- swing (the thread) ---------------------------------------------------------------------------------------------

function attachSwing(world: OpenWorld, p: PlayerState, id: string, ev: OpenEvent[]): boolean {
  const chest = p.chest();
  const reach = world.anchorReach(chest, id);
  if (!reach.ok) return false;
  const ring = world.anchorPos(id);
  p.anchor = id;
  p.rope0 = Math.max(SWING_MIN_ROPE, reach.dist);
  p.rope = p.rope0;
  p.swingT = 0;
  p.losT = 0;
  p.mode = 'swing';
  p.jumping = false;
  if (p.grounded && ring[1] > chest[1]) {
    p.vel[1] += SWING_LAUNCH_UP;
    const hx = ring[0] - chest[0];
    const hz = ring[2] - chest[2];
    const hl = Math.hypot(hx, hz);
    if (hl > 1e-6) {
      p.vel[0] += (hx / hl) * SWING_LAUNCH_TOWARDS;
      p.vel[2] += (hz / hl) * SWING_LAUNCH_TOWARDS;
    }
    p.grounded = false;
    p.groundBox = null;
    p.coyote = 0;
  }
  ev.push({ type: 'swingStart', anchor: id });
  return true;
}

function endSwing(p: PlayerState, reason: 'release' | 'los' | 'blocked' | 'respawn' | 'mantle' | 'zip', ev: OpenEvent[]): void {
  if (p.anchor !== null) ev.push({ type: 'swingEnd', anchor: p.anchor, reason });
  p.anchor = null;
  p.rope = 0;
  p.mode = 'move';
  // only letting go of the button lets the next press attach: a thread lost for any other reason does not re-attach while it is held
  if (reason === 'release') {
    if (p.vel[1] > 0) p.vel[1] += SWING_RELEASE_UP;
  } else p.swingLatch = true;
}

/** Put the chest back on the rope's sphere (through the collision move) and drop the outward radial velocity. */
function enforceRope(world: OpenWorld, p: PlayerState, ev: OpenEvent[]): void {
  const ring = world.anchorPos(p.anchor!);
  const chest = p.chest();
  const d = sub3(chest, ring);
  const dist = len3(d);
  if (dist <= p.rope) return;
  const want = add3(ring, scale3(d, p.rope / dist));
  moveFree(world, p.feet, sub3(want, chest));
  const c2 = p.chest();
  const rhat = unit3(sub3(c2, ring));
  const vr = dot3(p.vel, rhat);
  if (vr > 0) p.vel = sub3(p.vel, scale3(rhat, vr));
  if (dist3(c2, ring) > p.rope + 0.01) endSwing(p, 'blocked', ev);
}

// --- zip ------------------------------------------------------------------------------------------------------------

function startZip(world: OpenWorld, p: PlayerState, id: string, ev: OpenEvent[]): boolean {
  const reach = world.anchorReach(p.chest(), id);
  if (!reach.ok) return false;
  if (p.mode === 'swing') endSwing(p, 'zip', ev);
  const ring = world.anchorPos(id);
  const target: V3 = [ring[0], ring[1] - ZIP_BELOW_RING, ring[2]];
  p.zip = { anchor: id, target, speed: 0, dir: unit3(sub3(target, p.chest())) };
  p.mode = 'zip';
  p.vel = [0, 0, 0];
  p.grounded = false;
  p.groundBox = null;
  p.jumping = false;
  ev.push({ type: 'zipStart', anchor: id });
  return true;
}

function endZip(p: PlayerState, how: 'mantle' | 'pop' | 'blocked', ev: OpenEvent[]): void {
  if (p.zip) ev.push({ type: 'zipEnd', anchor: p.zip.anchor, how });
  p.zip = null;
  p.mode = 'move';
}

function finishZip(world: OpenWorld, p: PlayerState, ev: OpenEvent[]): void {
  const z = p.zip!;
  const def = world.anchorDef(z.anchor);
  const chest = p.chest();
  // the probe point: 0.9 m from the arrival point, into the surface (-face), or along the travel without a face
  let dirIn: V3 = [0, 0, 0];
  if (def?.face) dirIn = unit3([-def.face[0], 0, -def.face[2]]);
  if (dirIn[0] === 0 && dirIn[2] === 0) dirIn = unit3([z.dir[0], 0, z.dir[2]]);
  const probe: V3 = [z.target[0] + dirIn[0] * ZIP_PROBE, 0, z.target[2] + dirIn[2] * ZIP_PROBE];
  let top = -Infinity;
  let box: CollisionBox | null = null;
  if (dirIn[0] !== 0 || dirIn[2] !== 0) {
    for (const bx of world.query([probe[0], chest[1] - ZIP_LEDGE_BELOW - 1, probe[2]], [probe[0], chest[1] + ZIP_LEDGE_ABOVE + 1, probe[2]])) {
      if (!(probe[0] >= bx.min[0] && probe[0] <= bx.max[0] && probe[2] >= bx.min[2] && probe[2] <= bx.max[2])) continue;
      const t = bx.max[1];
      if (t >= chest[1] - ZIP_LEDGE_BELOW && t <= chest[1] + ZIP_LEDGE_ABOVE && t > top) {
        top = t;
        box = bx;
      }
    }
  }
  if (box) {
    const climb = planClimb(world, p.feet, top, probe);
    if (climb) {
      endZip(p, 'mantle', ev);
      startMantle(world, p, { via: climb.via, to: climb.to, box: box.id, height: top - p.feet[1] }, ev);
      return;
    }
  }
  const fwd = unit3([z.dir[0], 0, z.dir[2]]);
  endZip(p, 'pop', ev);
  p.vel = [fwd[0] * ZIP_POP_FORWARD, ZIP_POP_UP, fwd[2] * ZIP_POP_FORWARD];
}

function updateZip(world: OpenWorld, p: PlayerState, dt: number, ev: OpenEvent[]): void {
  const z = p.zip!;
  const ring = world.anchorPos(z.anchor);
  z.target = [ring[0], ring[1] - ZIP_BELOW_RING, ring[2]];
  z.speed = Math.min(ZIP_SPEED, z.speed + ZIP_ACCEL * dt);
  const rem = sub3(z.target, p.chest());
  const dist = len3(rem);
  const arrived = dist <= ZIP_ARRIVE;
  if (dist > 1e-9) z.dir = unit3(rem);
  const step = arrived ? dist : Math.min(z.speed * dt, dist);
  const blocked = moveFree(world, p.feet, scale3(z.dir, step));
  if (blocked) {
    p.vel = [0, 0, 0];
    endZip(p, 'blocked', ev);
    return;
  }
  p.vel = scale3(z.dir, z.speed);
  if (p.vel[0] * p.vel[0] + p.vel[2] * p.vel[2] > 0.09) p.yaw = Math.atan2(-p.vel[0], -p.vel[2]);
  if (arrived) finishZip(world, p, ev);
}

// --- turn (handles) -------------------------------------------------------------------------------------------------

/** Whether a turn of the handle in reach would go now, and if not why: what `tryTurn` does, without doing it (the fold preview asks). */
export type TurnCheck =
  | { ok: true; handle: string; group: string; plan: TurnPlan; standing: boolean }
  | { ok: false; handle: string; group: string; reason: 'player' | 'blocked' | 'end' | 'locked'; blockedBy: string[]; plan: TurnPlan | null };

export function checkTurn(world: OpenWorld, p: PlayerState, dir: 1 | -1): TurnCheck | null {
  const cands = world.handlesInReach(p.chest()).filter((c) => c.visible);
  if (cands.length === 0) return null;
  const pick = cands.find((c) => c.unlocked);
  if (!pick) return { ok: false, handle: cands[0].def.id, group: cands[0].def.controls, reason: 'locked', blockedBy: [], plan: null };
  const h = pick.def;
  const gdef = world.groupDef(h.controls);
  if (!gdef || gdef.kind !== 'turn' || world.isTurning(gdef.id)) return null;
  const plan: TurnPlan | null = world.planTurn(gdef.id, dir);
  if (!plan) return { ok: false, handle: h.id, group: gdef.id, reason: 'end', blockedBy: [], plan: null };
  const blocked = world.sweepBlockers(plan);
  if (blocked.length > 0) return { ok: false, handle: h.id, group: gdef.id, reason: 'blocked', blockedBy: blocked, plan };

  const defs = world.groupBoxIds(gdef.id).map((id) => world.boxDef(id)!);
  const samples = turnSamples(gdef, defs, plan);
  const standing = p.grounded && p.groundBox !== null && world.groupOfBox(p.groundBox) === gdef.id;
  const shrinkBy = TURN_SHRINK;
  if (!standing) {
    const pb = playerBox(p.feet);
    const hits = new Set<string>();
    for (const s of samples)
      for (const mb of s.boxes) {
        const sb = shrinkBox({ min: mb.min, max: mb.max }, shrinkBy);
        if (overlaps(pb.min, pb.max, sb.min, sb.max, 0)) hits.add(mb.id);
      }
    if (hits.size > 0) return { ok: false, handle: h.id, group: gdef.id, reason: 'player', blockedBy: [...hits], plan };
  } else {
    const hits = new Set<string>();
    const last = samples.length - 1;
    for (let k = 0; k <= last; k++) {
      const s = samples[k];
      const feetK = k === last ? rotateAbout(quarterMatrix(gdef.axis, plan.quarters), gdef.pivot, p.feet) : rotateAbout(angleMatrix(gdef.axis, s.theta), gdef.pivot, p.feet);
      const pb = shrinkBox(playerBox(feetK), shrinkBy);
      for (const bx of world.query(pb.min, pb.max)) {
        if (bx.group === gdef.id) continue;
        if (overlaps(pb.min, pb.max, bx.min, bx.max, 0)) hits.add(bx.id);
      }
      if (k === last) for (const mb of s.boxes) if (overlaps(pb.min, pb.max, mb.min, mb.max, 0)) hits.add(mb.id);
    }
    if (hits.size > 0) return { ok: false, handle: h.id, group: gdef.id, reason: 'player', blockedBy: [...hits], plan };
  }
  return { ok: true, handle: h.id, group: gdef.id, plan, standing };
}

function tryTurn(world: OpenWorld, p: PlayerState, dir: 1 | -1, ev: OpenEvent[]): boolean {
  const c = checkTurn(world, p, dir);
  if (!c) return false;
  if (!c.ok) {
    ev.push({ type: 'refused', handle: c.handle, group: c.group, reason: c.reason, blockedBy: c.blockedBy });
    return false;
  }
  const { plan, standing } = c;
  const gdef = world.groupDef(c.group);
  if (!gdef || gdef.kind !== 'turn') return false;
  const h = { id: c.handle };
  world.beginTurn(plan);
  p.ride = { group: gdef.id, box: standing ? p.groundBox : null, feet0: copy3(p.feet), yaw0: p.yaw, pivot: copy3(gdef.pivot), axis: gdef.axis, quarters: plan.quarters };
  p.mode = standing ? 'ride' : 'hold';
  p.vel = [0, 0, 0];
  p.jumping = false;
  ev.push({ type: 'turnStart', handle: h.id, group: gdef.id, dir, ride: standing });
  return true;
}

function updateRide(world: OpenWorld, p: PlayerState): void {
  const r = p.ride!;
  p.vel = [0, 0, 0];
  const yawTurns = r.axis === 'y';
  if (world.isTurning(r.group)) {
    const angle = world.turnAngle(r.group);
    p.feet = rotateAbout(angleMatrix(r.axis, angle), r.pivot, r.feet0);
    if (yawTurns) p.yaw = r.yaw0 + angle;
    return;
  }
  // the end: exact, from the quarter-turn matrix
  p.feet = rotateAbout(quarterMatrix(r.axis, r.quarters), r.pivot, r.feet0);
  if (yawTurns) p.yaw = r.yaw0 + (r.quarters * Math.PI) / 2;
  p.mode = 'move';
  p.grounded = true;
  p.groundBox = r.box;
  p.ride = null;
}

function updateHold(world: OpenWorld, p: PlayerState): void {
  p.vel = [0, 0, 0];
  if (!world.isTurning(p.ride!.group)) {
    p.mode = 'move';
    p.ride = null;
  }
}

// --- respawn, objectives --------------------------------------------------------------------------------------------

function beginRespawn(p: PlayerState, reason: 'fall' | 'crush' | 'manual', ev: OpenEvent[]): void {
  if (p.mode === 'swing') endSwing(p, 'respawn', ev);
  if (p.mode === 'zip') endZip(p, 'blocked', ev);
  p.tether = null;
  p.mode = 'respawn';
  p.respawnT = RESPAWN_TIME;
  p.anchor = null;
  p.rope = 0;
  p.zip = null;
  p.mantle = null;
  p.ride = null;
  p.vel = [0, 0, 0];
  p.grounded = false;
  p.groundBox = null;
  p.jumping = false;
  p.coyote = 0;
  p.buffer = 0;
  ev.push({ type: 'respawn', reason });
}

function collectObjectives(world: OpenWorld, p: PlayerState, ev: OpenEvent[]): void {
  const c = p.centre();
  for (const o of world.level.objectives) {
    if (world.collected.has(o.id)) continue;
    if (dist3(c, world.objectivePos(o.id)) <= OBJECTIVE_RADIUS) {
      world.collect(o.id);
      ev.push({ type: 'collect', id: o.id, kind: o.kind });
    }
  }
  const goal = world.level.goal;
  if (!world.goalReached && world.keystones >= goal.requires && dist3(c, goal.at) <= goal.radius) {
    world.goalReached = true;
    ev.push({ type: 'goal' });
  }
}

function updateLastSafe(world: OpenWorld, p: PlayerState, dt: number): void {
  p.sinceSafe += dt;
  if (!p.grounded || p.groundBox === null || p.sinceSafe < SAFE_INTERVAL) return;
  const box = world.boxNow(p.groundBox);
  if (!box || box.group !== null) return;
  if (Math.abs(p.feet[1] - box.max[1]) > 0.01) return;
  if (p.feet[0] < box.min[0] + SAFE_INSET || p.feet[0] > box.max[0] - SAFE_INSET) return;
  if (p.feet[2] < box.min[2] + SAFE_INSET || p.feet[2] > box.max[2] - SAFE_INSET) return;
  p.lastSafe = copy3(p.feet);
  p.sinceSafe = 0;
}

// --- tether (area 2's thread, in the open world) ------------------------------------------------------------------------

/** Are the feet at a tether's pad (within TETHER_PAD of its point, its floor within TETHER_PAD_UP)? */
export function onPad(t: TetherDef, feet: readonly number[]): boolean {
  return Math.hypot(t.at[0] - feet[0], t.at[2] - feet[2]) <= TETHER_PAD && Math.abs(t.at[1] - feet[1]) <= TETHER_PAD_UP;
}

/** The tethers whose pads the feet stand at (a pad may hold several threads, each its own tether). */
export function tethersAt(world: OpenWorld, feet: readonly number[]): TetherDef[] {
  return (world.level.tethers ?? []).filter((t) => onPad(t, feet));
}

/** The pad a tether's thread leads to. */
export function tetherPartner(world: OpenWorld, t: TetherDef): TetherDef | null {
  return world.level.tethers?.find((x) => x.id === t.to) ?? null;
}

/** How far from its point a pad's edge is, along its pair (the pads are 4 m across): where the swing leaves the floor. */
export const TETHER_EDGE = 2;

/** Set out along the thread of the tether `fromId` (the player stands at its pad, on the ground): the path is planned now. */
function startTether(world: OpenWorld, p: PlayerState, fromId: string, ev: OpenEvent[]): boolean {
  if (p.mode !== 'move' || !p.grounded) return false;
  const from = world.level.tethers?.find((t) => t.id === fromId);
  if (!from || !onPad(from, p.feet)) return false;
  const to = tetherPartner(world, from);
  if (!to) return false;
  const a: V3 = copy3(p.feet);
  const b: V3 = copy3(to.at);
  const run = Math.hypot(b[0] - from.at[0], b[2] - from.at[2]) || 1;
  const along = ((a[0] - from.at[0]) * (b[0] - from.at[0]) + (a[2] - from.at[2]) * (b[2] - from.at[2])) / run;
  const path = planSwing(a, b, { leave: Math.max(0.1, TETHER_EDGE - along), arrive: TETHER_EDGE });
  p.tether = { from: from.id, to: to.id, a, b, path, t: 0 };
  p.mode = 'tether';
  p.swingLatch = true; // (the button that started it is still held on the far pad: it takes no ring until it is let go)
  p.grounded = false;
  p.groundBox = null;
  p.jumping = false;
  p.yaw = Math.atan2(-(b[0] - a[0]), -(b[2] - a[2]));
  ev.push({ type: 'tetherStart', from: from.id, to: to.id, seconds: path.seconds });
  return true;
}

/** Along a tether's path: where the plan says, ignoring the boxes (the level keeps the way clear); on the far pad at the end. */
function updateTether(p: PlayerState, dt: number, ev: OpenEvent[]): void {
  const t = p.tether!;
  t.t += dt;
  const s = pathAt(t.path, t.t);
  const f = s.s / t.path.run;
  const done = t.t >= t.path.seconds;
  const next: V3 = done ? copy3(t.b) : [t.a[0] + (t.b[0] - t.a[0]) * f, s.y, t.a[2] + (t.b[2] - t.a[2]) * f];
  p.vel = done ? [0, -0.5, 0] : scale3(sub3(next, p.feet), 1 / Math.max(dt, 1e-6));
  p.feet = next;
  if (done) {
    ev.push({ type: 'tetherEnd', from: t.from, to: t.to });
    p.tether = null;
    p.mode = 'move';
    p.lastSafe = copy3(t.b);
    p.sinceSafe = 0;
  }
}

// --- the step -------------------------------------------------------------------------------------------------------

function updateFree(world: OpenWorld, p: PlayerState, input: PlayerInput, dt: number, ev: OpenEvent[]): void {
  const mv = moveInput(input.move);

  // a tether's thread: from its pad, the press swings along it to the far pad
  if (input.tetherPressed && input.tetherFrom && startTether(world, p, input.tetherFrom, ev)) {
    updateTether(p, dt, ev);
    return;
  }

  // zip: takes over at once
  if (input.zipPressed && input.zipTarget !== null && startZip(world, p, input.zipTarget, ev)) {
    updateZip(world, p, dt, ev);
    return;
  }

  // the thread
  if (p.mode === 'swing') {
    if (!input.swingHeld) endSwing(p, 'release', ev);
    else {
      p.swingT += dt;
      const target = Math.max(SWING_MIN_ROPE, SWING_ROPE_SHRINK * p.rope0);
      p.rope = p.rope0 + (target - p.rope0) * Math.min(1, p.swingT / SWING_SHRINK_TIME);
      if (world.segmentBlocked(p.chest(), world.anchorPos(p.anchor!))) {
        p.losT += dt;
        if (p.losT > SWING_LOS_GRACE) {
          endSwing(p, 'los', ev);
        }
      } else p.losT = 0;
    }
  } else if (!input.swingHeld) p.swingLatch = false;
  else if (!p.swingLatch && input.swingTarget !== null) attachSwing(world, p, input.swingTarget, ev);

  // the handle
  if (input.turn !== 0 && p.mode === 'move' && p.grounded && tryTurn(world, p, input.turn, ev)) return;

  const groundedAtStart = p.grounded;
  const wasSwing = p.mode === 'swing';

  // jump (coyote time and the early press)
  p.coyote = p.grounded ? COYOTE_TIME : Math.max(0, p.coyote - dt);
  p.buffer = input.jumpPressed ? JUMP_BUFFER_TIME : Math.max(0, p.buffer - dt);
  const jump = (): void => {
    p.vel[1] = JUMP_SPEED;
    p.grounded = false;
    p.groundBox = null;
    p.coyote = 0;
    p.buffer = 0;
    p.jumping = true;
    ev.push({ type: 'jump' });
  };
  if (p.buffer > 0 && (p.grounded || p.coyote > 0)) jump();

  // velocity
  const v0 = copy3(p.vel);
  const swinging = p.mode === 'swing' && !p.grounded;
  if (swinging) swingVelocity(world, p, mv, dt);
  else {
    if (p.grounded) groundVelocity(p, mv, input.sprint, dt);
    else airVelocity(p, mv, input.sprint, dt);
    let g = GRAVITY;
    if (p.vel[1] > 0) {
      if (p.jumping) g *= input.jumpHeld ? 1 : RELEASE_GRAVITY_MULT;
    } else g *= FALL_GRAVITY_MULT;
    p.vel[1] = Math.max(-TERMINAL_SPEED, p.vel[1] - g * dt);
    if (p.jumping && p.vel[1] <= 0) p.jumping = false;
  }

  // move
  const ctx: MoveCtx = { mv, mantle: true, ev, impact: 0, mantled: false };
  integrate(world, p, [((v0[0] + p.vel[0]) / 2) * dt, ((v0[1] + p.vel[1]) / 2) * dt, ((v0[2] + p.vel[2]) / 2) * dt], ctx);
  if (ctx.mantled) {
    if (wasSwing) endSwing(p, 'mantle', ev);
    return;
  }
  if (p.mode === 'swing') enforceRope(world, p, ev);

  if (!groundedAtStart && p.grounded) {
    if (ctx.impact >= LAND_EVENT_MIN) ev.push({ type: 'land', speed: ctx.impact });
    p.jumping = false;
    if (p.buffer > 0) jump();
  }
  if (Math.hypot(p.vel[0], p.vel[2]) > 0.3) p.yaw = Math.atan2(-p.vel[0], -p.vel[2]);
  updateLastSafe(world, p, dt);
}

export function stepPlayer(world: OpenWorld, p: PlayerState, input: PlayerInput, dt: number): OpenEvent[] {
  const ev: OpenEvent[] = [];
  if (!(dt > 0)) return ev;
  for (const e of world.step(dt)) ev.push(e);

  if (p.mode === 'respawn') {
    p.respawnT -= dt;
    // placed on the last safe spot once it is free (a clockwork box may be passing over it): at most 5 s late
    if (p.respawnT <= 1e-9 && (overlappingBoxes(world, p.lastSafe).length === 0 || p.respawnT < -RESPAWN_WAIT_MAX)) {
      p.feet = copy3(p.lastSafe);
      p.vel = [0, 0, 0];
      p.mode = 'move';
      p.sinceSafe = 0;
      ev.push({ type: 'respawned' });
    }
    return ev;
  }
  if (input.returnPressed) {
    beginRespawn(p, 'manual', ev);
    return ev;
  }

  // a clockwork platform carries whoever stands on it
  if (p.grounded && p.groundBox !== null && (p.mode === 'move' || p.mode === 'swing' || p.mode === 'hold')) {
    const gid = world.groupOfBox(p.groundBox);
    if (gid !== null && world.groupDef(gid)?.kind === 'clock') p.feet = add3(p.feet, world.clockDelta(gid));
  }

  switch (p.mode) {
    case 'ride':
      updateRide(world, p);
      break;
    case 'hold':
      updateHold(world, p);
      break;
    case 'mantle':
      updateMantle(world, p, dt);
      break;
    case 'zip':
      updateZip(world, p, dt, ev);
      break;
    case 'tether':
      updateTether(p, dt, ev);
      break;
    default:
      updateFree(world, p, input, dt, ev);
  }

  // (read through a function: TypeScript would otherwise keep the narrowing from the respawn test above)
  const modeNow = (): PlayerMode => p.mode;
  // (a tether's path is the plan's, and the level keeps it clear: tests/open/final.test.ts sweeps every one)
  if (modeNow() !== 'ride' && modeNow() !== 'respawn' && modeNow() !== 'tether' && resolveOverlaps(world, p)) beginRespawn(p, 'crush', ev);
  if (modeNow() !== 'respawn' && (p.feet[1] < world.level.killY || !finite3(p.feet))) {
    if (!finite3(p.feet)) p.feet = copy3(p.lastSafe);
    beginRespawn(p, 'fall', ev);
  }
  if (modeNow() !== 'respawn') collectObjectives(world, p, ev);
  return ev;
}

