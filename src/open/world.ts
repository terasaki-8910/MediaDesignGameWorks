// The level at run time: group states, turns in progress, clocks, collected objectives, and collision queries.
//
// Who advances time: `stepPlayer` (src/open/physics.ts) calls `world.step(dt)` itself, once per call, so one call of
// `stepPlayer` is one atomic tick of the whole simulation (the carried player needs the clock's before and after in the
// same tick). A caller that only wants the world to run (a renderer idling, a test) calls `world.step(dt)` directly;
// it must not do both for the same tick.
//
// What a query sees: the static boxes plus the boxes of every group that is not turning. While a turn group turns, its
// boxes are left out of every query; at the end of the turn the new axis-aligned boxes come back (exact, rebuilt from
// the definition with quarter-turn matrices, never accumulated). The renderer draws a group's boxes from their
// definition and `groupTransform(id)`.
import type { AnchorDef, BoxDef, GroupDef, HandleDef, LevelDef, Look, ObjectiveDef, OpenEvent, V3 } from './types.ts';
import {
  type Aabb,
  add3,
  angleMatrix,
  dist3,
  overlaps,
  quarterMatrix,
  rotateAbout,
  rotateBox,
  rotateBoxQuarter,
  segmentHitsBox,
  shrinkBox,
  smoothstep,
  sub3,
} from './geom.ts';

export type TurnGroupDef = Extract<GroupDef, { kind: 'turn' }>;
export type ClockGroupDef = Extract<GroupDef, { kind: 'clock' }>;

/** A box as the collision queries see it. `min` and `max` belong to the world: do not change them. */
export interface CollisionBox {
  id: string;
  min: V3;
  max: V3;
  /** The id of the group the box belongs to, or null for a static box. */
  group: string | null;
  look?: Look;
}

interface StaticBox extends CollisionBox {
  mark: number;
}

/** One step of a turn group: from state index `from` to `to`, by `quarters` (signed; +1 is a right-hand quarter turn). */
export interface TurnPlan {
  group: string;
  from: number;
  to: number;
  quarters: number;
}

export type GroupTransform =
  | { kind: 'turn'; group: string; pivot: V3; axis: 'x' | 'y' | 'z'; angle: number; turning: boolean }
  | { kind: 'clock'; group: string; offset: V3 };

export interface HandleInReach {
  def: HandleDef;
  /** 3D distance from the chest to the handle point. */
  dist: number;
  /** Line of sight from the chest to the handle (except within 0.6 m of the handle). */
  visible: boolean;
  /** The keystones it requires are collected. */
  unlocked: boolean;
}

export interface AnchorReach {
  ok: boolean;
  reason: 'ok' | 'unknown' | 'range' | 'locked' | 'blocked';
  dist: number;
}

export interface ClockInfo {
  /** The state index the clock rests at, or is leaving while it moves. */
  state: number;
  /** The state index the clock moves to next (the following one, wrapping). */
  next: number;
  moving: boolean;
  /** Milliseconds of rest left (0 while moving). */
  dwellLeftMs: number;
}

/** A ring's default range (m) and a handle's default reach (m). */
export const SWING_RANGE = 30;
export const TURN_REACH = 4;
/** The line of sight to a ring or a handle ignores boxes within this distance of it. */
export const RING_EXEMPT = 0.6;
export const TURN_SAMPLE_DEG = 5;
export const TURN_SHRINK = 0.05;
const CELL = 8;

interface GroupState {
  index: number;
  turn: { from: number; to: number; quarters: number; elapsedMs: number } | null;
}

export interface WorldData {
  boxDefs: Map<string, BoxDef>;
  groupDefs: Map<string, GroupDef>;
  groupBoxes: Map<string, BoxDef[]>;
  anchorDefs: Map<string, AnchorDef>;
  handleDefs: Map<string, HandleDef>;
  objectiveDefs: Map<string, ObjectiveDef>;
  statics: StaticBox[];
  staticById: Map<string, StaticBox>;
  grid: Map<number, StaticBox[]>;
  /** For each turn group, the boxes at every state index. */
  turnPoses: Map<string, CollisionBox[][]>;
  clocks: ClockGroupDef[];
  turns: TurnGroupDef[];
  keystoneTotal: number;
}

const cellKey = (ix: number, iy: number, iz: number): number => ((ix + 512) & 1023) * 1048576 + ((iy + 512) & 1023) * 1024 + ((iz + 512) & 1023);
let queryStamp = 0;

/** The quarter turns (0-3) a turn group is turned from state index 0 in the pose of state `index`. */
export const quartersOf = (g: TurnGroupDef, index: number): number => (((g.states[index] - g.states[0]) % 4) + 4) % 4;

/** The boxes of a turn group in the pose of state `index` (rotation q_index - q_0 quarter turns about the pivot). */
export function turnPoseBoxes(g: TurnGroupDef, defs: readonly BoxDef[], index: number): CollisionBox[] {
  const q = quartersOf(g, index);
  return defs.map((b) => {
    const r = rotateBoxQuarter(b.min, b.max, g.axis, q, g.pivot);
    return { id: b.id, min: r.min, max: r.max, group: g.id, look: b.look };
  });
}

/** Where a clock group is at world time `tMs` (offsets, not relative to state 0). */
export function clockAt(g: ClockGroupDef, tMs: number): ClockInfo & { offset: V3 } {
  const n = g.offsets.length;
  const t = tMs + (g.phaseMs ?? 0);
  const k = Math.floor(t / g.periodMs);
  const within = t - k * g.periodMs;
  const state = (((g.initial + k) % n) + n) % n;
  const next = (state + 1) % n;
  const move = g.periodMs - g.dwellMs;
  if (within < g.dwellMs || move <= 0) return { state, next, moving: false, dwellLeftMs: Math.max(0, g.dwellMs - within), offset: [...g.offsets[state]] as V3 };
  const s = smoothstep((within - g.dwellMs) / move);
  const a = g.offsets[state];
  const b = g.offsets[next];
  return { state, next, moving: true, dwellLeftMs: 0, offset: [a[0] + (b[0] - a[0]) * s, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s] };
}

/** The signed quarter turns of the step that leaves index `cur` in direction `dir`, or null at the end of a non-wrapping list. */
export function planTurnStep(g: TurnGroupDef, cur: number, dir: 1 | -1): TurnPlan | null {
  let to = cur + dir;
  if (to < 0 || to >= g.states.length) {
    const distinct = new Set(g.states.map((q) => ((q % 4) + 4) % 4));
    if (distinct.size !== 4) return null; // wraps only when the list holds four distinct quarter values
    to = (to + g.states.length) % g.states.length;
  }
  const d = (((g.states[to] - g.states[cur]) % 4) + 4) % 4;
  const quarters = d === 1 ? 1 : d === 3 ? -1 : d === 2 ? 2 * dir : 4 * dir;
  return { group: g.id, from: cur, to, quarters };
}

export interface TurnSample {
  /** Angle turned from the pose at `from` (radians, signed). */
  theta: number;
  boxes: { id: string; min: V3; max: V3 }[];
}

/**
 * The poses a turn passes through, for the sweep checks: the start pose, one sample every 5 degrees (each the AABB of
 * the box turned by that angle), and the end pose exactly. Used by the run-time refusal and by `checkLevel`.
 */
export function turnSamples(g: TurnGroupDef, defs: readonly BoxDef[], plan: TurnPlan): TurnSample[] {
  const start = turnPoseBoxes(g, defs, plan.from);
  const end = turnPoseBoxes(g, defs, plan.to);
  const n = Math.max(1, Math.ceil((Math.abs(plan.quarters) * 90) / TURN_SAMPLE_DEG));
  const out: TurnSample[] = [];
  for (let k = 0; k <= n; k++) {
    if (k === n) {
      out.push({ theta: (plan.quarters * Math.PI) / 2, boxes: end.map((b) => ({ id: b.id, min: b.min, max: b.max })) });
      continue;
    }
    const theta = ((plan.quarters * Math.PI) / 2) * (k / n);
    const m = k === 0 ? null : angleMatrix(g.axis, theta);
    out.push({
      theta,
      boxes: start.map((b) => {
        if (!m) return { id: b.id, min: b.min, max: b.max };
        const r = rotateBox(b.min, b.max, m, g.pivot);
        return { id: b.id, min: r.min, max: r.max };
      }),
    });
  }
  return out;
}

/** The ids of the obstacles a turn sweeps through (each sample's box shrunk by `shrink`). */
export function turnSweepHits(
  g: TurnGroupDef,
  defs: readonly BoxDef[],
  plan: TurnPlan,
  obstacles: Iterable<{ id: string; min: V3; max: V3 }>,
  shrink = TURN_SHRINK,
): string[] {
  const list = [...obstacles];
  const hit = new Set<string>();
  for (const s of turnSamples(g, defs, plan)) {
    for (const mb of s.boxes) {
      const sb: Aabb = shrinkBox({ min: mb.min, max: mb.max }, shrink);
      for (const o of list) if (overlaps(sb.min, sb.max, o.min, o.max, 0)) hit.add(o.id);
    }
  }
  return [...hit];
}

function buildShared(level: LevelDef): WorldData {
  const boxDefs = new Map(level.boxes.map((b) => [b.id, b]));
  const groupDefs = new Map(level.groups.map((g) => [g.id, g]));
  const groupBoxes = new Map<string, BoxDef[]>(level.groups.map((g) => [g.id, []]));
  const statics: StaticBox[] = [];
  for (const b of level.boxes) {
    if (b.group !== undefined) {
      groupBoxes.get(b.group)?.push(b);
      continue;
    }
    statics.push({ id: b.id, min: [b.min[0], b.min[1], b.min[2]], max: [b.max[0], b.max[1], b.max[2]], group: null, look: b.look, mark: 0 });
  }
  const grid = new Map<number, StaticBox[]>();
  for (const b of statics) {
    for (let ix = Math.floor(b.min[0] / CELL); ix <= Math.floor(b.max[0] / CELL); ix++)
      for (let iy = Math.floor(b.min[1] / CELL); iy <= Math.floor(b.max[1] / CELL); iy++)
        for (let iz = Math.floor(b.min[2] / CELL); iz <= Math.floor(b.max[2] / CELL); iz++) {
          const k = cellKey(ix, iy, iz);
          const list = grid.get(k);
          if (list) list.push(b);
          else grid.set(k, [b]);
        }
  }
  const turns = level.groups.filter((g): g is TurnGroupDef => g.kind === 'turn');
  const turnPoses = new Map<string, CollisionBox[][]>();
  for (const g of turns) {
    const defs = groupBoxes.get(g.id) ?? [];
    turnPoses.set(g.id, g.states.map((_, i) => turnPoseBoxes(g, defs, i)));
  }
  return {
    boxDefs,
    groupDefs,
    groupBoxes,
    anchorDefs: new Map(level.anchors.map((a) => [a.id, a])),
    handleDefs: new Map(level.handles.map((h) => [h.id, h])),
    objectiveDefs: new Map(level.objectives.map((o) => [o.id, o])),
    statics,
    staticById: new Map(statics.map((b) => [b.id, b])),
    grid,
    turnPoses,
    clocks: level.groups.filter((g): g is ClockGroupDef => g.kind === 'clock'),
    turns,
    keystoneTotal: level.objectives.filter((o) => o.kind === 'keystone').length,
  };
}

export class OpenWorld {
  readonly level: LevelDef;
  /** World time in milliseconds. */
  timeMs = 0;
  readonly collected = new Set<string>();
  goalReached = false;
  private readonly sh: WorldData;
  private readonly gs = new Map<string, GroupState>();
  private readonly deltas = new Map<string, V3>();
  private dyn: CollisionBox[] = [];
  private dynById = new Map<string, CollisionBox>();

  constructor(level: LevelDef, shared?: WorldData) {
    this.level = level;
    this.sh = shared ?? buildShared(level);
    for (const g of level.groups) if (g.kind === 'turn') this.gs.set(g.id, { index: g.initial, turn: null });
    for (const g of this.sh.clocks) this.deltas.set(g.id, [0, 0, 0]);
    this.rebuildDyn();
  }

  /** An independent copy (for the soundness probes). The level data and the broadphase are shared; the state is not. */
  clone(): OpenWorld {
    const w = new OpenWorld(this.level, this.sh);
    w.timeMs = this.timeMs;
    for (const [k, v] of this.gs) w.gs.set(k, { index: v.index, turn: v.turn ? { ...v.turn } : null });
    for (const id of this.collected) w.collected.add(id);
    w.goalReached = this.goalReached;
    for (const [k, v] of this.deltas) w.deltas.set(k, [v[0], v[1], v[2]]);
    w.rebuildDyn();
    return w;
  }

  // --- definitions ---------------------------------------------------------------------------------------------------

  groupDef(id: string): GroupDef | null {
    return this.sh.groupDefs.get(id) ?? null;
  }
  boxDef(id: string): BoxDef | null {
    return this.sh.boxDefs.get(id) ?? null;
  }
  anchorDef(id: string): AnchorDef | null {
    return this.sh.anchorDefs.get(id) ?? null;
  }
  handleDef(id: string): HandleDef | null {
    return this.sh.handleDefs.get(id) ?? null;
  }
  objectiveDef(id: string): ObjectiveDef | null {
    return this.sh.objectiveDefs.get(id) ?? null;
  }
  /** The ids of the boxes of a group (whether or not it is turning). */
  groupBoxIds(group: string): string[] {
    return (this.sh.groupBoxes.get(group) ?? []).map((b) => b.id);
  }
  /** The group a box belongs to, or null. */
  groupOfBox(id: string): string | null {
    return this.sh.boxDefs.get(id)?.group ?? null;
  }

  // --- state ---------------------------------------------------------------------------------------------------------

  /** The state index of a group: the one a turn group rests at (or is leaving), the one a clock rests at or is leaving. */
  groupIndex(id: string): number {
    const t = this.gs.get(id);
    if (t) return t.index;
    const g = this.sh.groupDefs.get(id);
    return g && g.kind === 'clock' ? clockAt(g, this.timeMs).state : 0;
  }

  isTurning(id: string): boolean {
    return this.gs.get(id)?.turn != null;
  }

  /** The turn in progress, or null: its plan and progress (0..1, eased). */
  turnInProgress(id: string): { plan: TurnPlan; progress: number; ease: number } | null {
    const t = this.gs.get(id)?.turn;
    const g = this.sh.groupDefs.get(id);
    if (!t || !g || g.kind !== 'turn') return null;
    const progress = Math.min(1, t.elapsedMs / g.durationMs);
    return { plan: { group: id, from: t.from, to: t.to, quarters: t.quarters }, progress, ease: smoothstep(progress) };
  }

  /** The angle (radians) a turn in progress has turned from its start pose; 0 when it is not turning. */
  turnAngle(id: string): number {
    const t = this.turnInProgress(id);
    return t ? ((t.plan.quarters * Math.PI) / 2) * t.ease : 0;
  }

  /** The step a handle would make now, or null at the end of the list (or when the group is not a turn group). */
  planTurn(id: string, dir: 1 | -1): TurnPlan | null {
    const g = this.sh.groupDefs.get(id);
    const s = this.gs.get(id);
    if (!g || g.kind !== 'turn' || !s) return null;
    return planTurnStep(g, s.index, dir);
  }

  /** Start a turn. The group's boxes leave the collision queries until it ends. */
  beginTurn(plan: TurnPlan): void {
    const s = this.gs.get(plan.group);
    if (!s || s.turn) return;
    s.turn = { from: plan.from, to: plan.to, quarters: plan.quarters, elapsedMs: 0 };
    this.rebuildDyn();
  }

  /** The motion of a group now, for the renderer: the boxes are defined at state index 0. */
  groupTransform(id: string): GroupTransform | null {
    const g = this.sh.groupDefs.get(id);
    if (!g) return null;
    if (g.kind === 'clock') {
      const c = clockAt(g, this.timeMs).offset;
      return { kind: 'clock', group: id, offset: sub3(c, g.offsets[0]) };
    }
    const s = this.gs.get(id)!;
    const base = quartersOf(g, s.index);
    const t = this.turnInProgress(id);
    const angle = ((base + (t ? t.plan.quarters * t.ease : 0)) * Math.PI) / 2;
    return { kind: 'turn', group: id, pivot: [g.pivot[0], g.pivot[1], g.pivot[2]], axis: g.axis, angle, turning: t !== null };
  }

  /** How far a clock group moved in the last `step` (its translation, metres). */
  clockDelta(id: string): V3 {
    return this.deltas.get(id) ?? [0, 0, 0];
  }

  clockInfo(id: string): ClockInfo {
    const g = this.sh.groupDefs.get(id);
    if (!g || g.kind !== 'clock') return { state: 0, next: 0, moving: false, dwellLeftMs: 0 };
    const c = clockAt(g, this.timeMs);
    return { state: c.state, next: c.next, moving: c.moving, dwellLeftMs: c.dwellLeftMs };
  }

  /** A point defined at state 0 of `group`, moved with the group to where it is now. */
  private transformPoint(group: string | undefined, p: V3): V3 {
    if (group === undefined) return [p[0], p[1], p[2]];
    const g = this.sh.groupDefs.get(group);
    if (!g) return [p[0], p[1], p[2]];
    if (g.kind === 'clock') return add3(p, sub3(clockAt(g, this.timeMs).offset, g.offsets[0]));
    const s = this.gs.get(group)!;
    const base = quartersOf(g, s.index);
    const t = this.turnInProgress(group);
    if (!t) return base === 0 ? [p[0], p[1], p[2]] : rotateAbout(quarterMatrix(g.axis, base), g.pivot, p);
    return rotateAbout(angleMatrix(g.axis, ((base + t.plan.quarters * t.ease) * Math.PI) / 2), g.pivot, p);
  }

  /** Where a ring is now (it follows its group). */
  anchorPos(id: string): V3 {
    const a = this.sh.anchorDefs.get(id);
    if (!a) throw new Error(`unknown anchor ${id}`);
    return this.transformPoint(a.group, a.at);
  }

  /** Where an objective is now (it follows its group). */
  objectivePos(id: string): V3 {
    const o = this.sh.objectiveDefs.get(id);
    if (!o) throw new Error(`unknown objective ${id}`);
    return this.transformPoint(o.group, o.at);
  }

  // --- objectives ----------------------------------------------------------------------------------------------------

  get keystones(): number {
    let n = 0;
    for (const id of this.collected) if (this.sh.objectiveDefs.get(id)?.kind === 'keystone') n++;
    return n;
  }

  collect(id: string): boolean {
    if (this.collected.has(id) || !this.sh.objectiveDefs.has(id)) return false;
    this.collected.add(id);
    return true;
  }

  // --- collision -----------------------------------------------------------------------------------------------------

  /** Every box that can collide now: the static ones and those of groups that are not turning. */
  boxesNow(): CollisionBox[] {
    return [...this.sh.statics, ...this.dyn];
  }

  /** The current box with this id, or null (a box of a group that is turning is not there). */
  boxNow(id: string): CollisionBox | null {
    return this.sh.staticById.get(id) ?? this.dynById.get(id) ?? null;
  }

  /** The boxes whose AABB intersects [min, max] (touching counts; callers refine). Broadphase: a uniform grid. */
  query(min: readonly number[], max: readonly number[], out: CollisionBox[] = []): CollisionBox[] {
    const stamp = ++queryStamp;
    const x0 = Math.floor(min[0] / CELL), x1 = Math.floor(max[0] / CELL);
    const y0 = Math.floor(min[1] / CELL), y1 = Math.floor(max[1] / CELL);
    const z0 = Math.floor(min[2] / CELL), z1 = Math.floor(max[2] / CELL);
    for (let ix = x0; ix <= x1; ix++)
      for (let iy = y0; iy <= y1; iy++)
        for (let iz = z0; iz <= z1; iz++) {
          const list = this.sh.grid.get(cellKey(ix, iy, iz));
          if (!list) continue;
          for (const b of list) {
            if (b.mark === stamp) continue;
            b.mark = stamp;
            if (b.min[0] <= max[0] && b.max[0] >= min[0] && b.min[1] <= max[1] && b.max[1] >= min[1] && b.min[2] <= max[2] && b.max[2] >= min[2]) out.push(b);
          }
        }
    for (const b of this.dyn)
      if (b.min[0] <= max[0] && b.max[0] >= min[0] && b.min[1] <= max[1] && b.max[1] >= min[1] && b.min[2] <= max[2] && b.max[2] >= min[2]) out.push(b);
    return out;
  }

  /** Is the segment a->b blocked by a box (ignoring the last `exempt` metres before b)? */
  segmentBlocked(a: readonly number[], b: readonly number[], exempt = RING_EXEMPT): boolean {
    const total = dist3(a, b);
    if (total <= exempt + 1e-9) return false;
    const k = (total - exempt) / total;
    const end: V3 = [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    const lo = [Math.min(a[0], end[0]) - 1e-3, Math.min(a[1], end[1]) - 1e-3, Math.min(a[2], end[2]) - 1e-3];
    const hi = [Math.max(a[0], end[0]) + 1e-3, Math.max(a[1], end[1]) + 1e-3, Math.max(a[2], end[2]) + 1e-3];
    for (const bx of this.query(lo, hi)) if (segmentHitsBox(a, end, bx.min, bx.max)) return true;
    return false;
  }

  /** Can a thread (or a zip) take this ring from `chest`? Range, requires, and line of sight. */
  anchorReach(chest: readonly number[], id: string): AnchorReach {
    const a = this.sh.anchorDefs.get(id);
    if (!a) return { ok: false, reason: 'unknown', dist: Infinity };
    const pos = this.anchorPos(id);
    const d = dist3(chest, pos);
    if (d > (a.range ?? SWING_RANGE)) return { ok: false, reason: 'range', dist: d };
    if ((a.requires ?? 0) > this.keystones) return { ok: false, reason: 'locked', dist: d };
    if (this.segmentBlocked(chest, pos)) return { ok: false, reason: 'blocked', dist: d };
    return { ok: true, reason: 'ok', dist: d };
  }

  /** The handles within reach of the chest (3D distance), nearest first, with line of sight and lock state. */
  handlesInReach(chest: readonly number[]): HandleInReach[] {
    const out: HandleInReach[] = [];
    for (const h of this.level.handles) {
      const d = dist3(chest, h.at);
      if (d > (h.reach ?? TURN_REACH)) continue;
      out.push({ def: h, dist: d, visible: !this.segmentBlocked(chest, h.at), unlocked: (h.requires ?? 0) <= this.keystones });
    }
    out.sort((a, b) => a.dist - b.dist || (a.def.id < b.def.id ? -1 : 1));
    return out;
  }

  /** The ids of the boxes outside `group` (as they are now) that a planned turn of it would sweep through. */
  sweepBlockers(plan: TurnPlan, shrink = TURN_SHRINK): string[] {
    const g = this.sh.groupDefs.get(plan.group);
    if (!g || g.kind !== 'turn') return [];
    return turnSweepHits(g, this.sh.groupBoxes.get(plan.group) ?? [], plan, this.boxesNow().filter((b) => b.group !== plan.group), shrink);
  }

  // --- time ----------------------------------------------------------------------------------------------------------

  /** Advance clocks and turns by dt seconds. Returns 'turnEnd' events. See the note at the top of this file. */
  step(dt: number): OpenEvent[] {
    const ev: OpenEvent[] = [];
    const t0 = this.timeMs;
    this.timeMs += dt * 1000;
    for (const g of this.sh.clocks) {
      const a = clockAt(g, t0).offset;
      const b = clockAt(g, this.timeMs).offset;
      this.deltas.set(g.id, sub3(b, a));
    }
    for (const g of this.sh.turns) {
      const s = this.gs.get(g.id)!;
      if (!s.turn) continue;
      s.turn.elapsedMs += dt * 1000;
      if (s.turn.elapsedMs >= g.durationMs - 1e-9) {
        s.index = s.turn.to;
        s.turn = null;
        ev.push({ type: 'turnEnd', group: g.id });
      }
    }
    this.rebuildDyn();
    return ev;
  }

  private rebuildDyn(): void {
    const dyn: CollisionBox[] = [];
    for (const g of this.sh.turns) {
      const s = this.gs.get(g.id)!;
      if (s.turn) continue;
      for (const b of this.sh.turnPoses.get(g.id)![s.index]) dyn.push(b);
    }
    for (const g of this.sh.clocks) {
      const off = sub3(clockAt(g, this.timeMs).offset, g.offsets[0]);
      for (const b of this.sh.groupBoxes.get(g.id) ?? []) {
        dyn.push({ id: b.id, min: add3(b.min, off), max: add3(b.max, off), group: g.id, look: b.look });
      }
    }
    this.dyn = dyn;
    this.dynById = new Map(dyn.map((b) => [b.id, b]));
  }
}
