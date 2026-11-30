// Static checks of a level: what the run time takes for granted. `checkLevel(level)` returns the problems found (none
// for a sound level). Pure data in, data out.
//
// Rules ('rule' of a problem):
// - 'id':     ids are unique within boxes, groups, handles, anchors and objectives.
// - 'ref':    every reference resolves (a box's group, a handle's group, a ring's or objective's group), a handle controls
//             a turn group, and the keystones that anything requires exist.
// - 'data':   group data that cannot run (no states, a turn that does not turn, a dwell not shorter than the period, an
//             `initial` out of range, a box with no volume, a point outside the bounds).
// - 'inside': the spawn's body, handles, rings, objectives and the goal are not inside any box, in any pose of any group.
// - 'sweep':  every turn group's sweep of every step misses every box outside the group (the same sampling as the
//             refusal at run time, but against every pose of the other groups, so it is the stricter of the two).
// - 'clock':  every clock box's path misses every static box (and every rest pose of a turn group).
import type { BoxDef, LevelDef, V3 } from './types.ts';
import { type ClockGroupDef, type TurnGroupDef, planTurnStep, turnPoseBoxes, turnSweepHits } from './world.ts';
import { add3, overlaps, pointInside, quarterMatrix, rotateAbout, sub3 } from './geom.ts';
import { PLAYER_H, PLAYER_HALF } from './physics.ts';

export type CheckRule = 'id' | 'ref' | 'data' | 'inside' | 'sweep' | 'clock';

export interface Problem {
  rule: CheckRule;
  message: string;
  ids: string[];
}

interface Obstacle {
  id: string;
  min: V3;
  max: V3;
}

const CLOCK_SAMPLE = 0.25;

const dupes = (ids: string[]): string[] => ids.filter((id, i) => ids.indexOf(id) !== i).filter((id, i, a) => a.indexOf(id) === i);

/** Options of `checkLevel`. */
export interface CheckOptions {
  /**
   * How many keystones the finished level will have, for a level built in parts whose goal already asks for all of them
   * (default: the keystones the level has now). The 'ref' rule then compares `requires` against this number.
   */
  keystones?: number;
}

export function checkLevel(level: LevelDef, opts: CheckOptions = {}): Problem[] {
  const out: Problem[] = [];
  /** A broken reference or group makes the geometry checks meaningless. */
  let structural = false;
  const problem = (rule: CheckRule, message: string, ids: string[], breaksGroups = false): void => {
    out.push({ rule, message, ids });
    if (breaksGroups || rule === 'ref') structural = true;
  };

  // --- ids ---------------------------------------------------------------------------------------------------------
  const lists: [string, string[]][] = [
    ['box', level.boxes.map((b) => b.id)],
    ['group', level.groups.map((g) => g.id)],
    ['handle', level.handles.map((h) => h.id)],
    ['anchor', level.anchors.map((a) => a.id)],
    ['objective', level.objectives.map((o) => o.id)],
  ];
  for (const [kind, ids] of lists) for (const d of dupes(ids)) problem('id', `duplicate ${kind} id ${d}`, [d]);

  // --- references --------------------------------------------------------------------------------------------------
  const groups = new Map(level.groups.map((g) => [g.id, g]));
  const keystones = Math.max(level.objectives.filter((o) => o.kind === 'keystone').length, opts.keystones ?? 0);
  for (const b of level.boxes) if (b.group !== undefined && !groups.has(b.group)) problem('ref', `box ${b.id} is in the unknown group ${b.group}`, [b.id, b.group]);
  for (const h of level.handles) {
    const g = groups.get(h.controls);
    if (!g) problem('ref', `handle ${h.id} controls the unknown group ${h.controls}`, [h.id, h.controls]);
    else if (g.kind !== 'turn') problem('ref', `handle ${h.id} controls ${h.controls}, which is not a turn group`, [h.id, h.controls]);
    if ((h.requires ?? 0) > keystones) problem('ref', `handle ${h.id} requires ${h.requires} keystones; the level has ${keystones}`, [h.id]);
  }
  for (const a of level.anchors) {
    if (a.group !== undefined && !groups.has(a.group)) problem('ref', `ring ${a.id} is on the unknown group ${a.group}`, [a.id, a.group]);
    if ((a.requires ?? 0) > keystones) problem('ref', `ring ${a.id} requires ${a.requires} keystones; the level has ${keystones}`, [a.id]);
  }
  for (const o of level.objectives) if (o.group !== undefined && !groups.has(o.group)) problem('ref', `objective ${o.id} is on the unknown group ${o.group}`, [o.id, o.group]);
  if (level.goal.requires > keystones) problem('ref', `the goal requires ${level.goal.requires} keystones; the level has ${keystones}`, ['goal']);

  // --- data --------------------------------------------------------------------------------------------------------
  for (const b of level.boxes) if (!(b.max[0] > b.min[0] && b.max[1] > b.min[1] && b.max[2] > b.min[2])) problem('data', `box ${b.id} has no volume`, [b.id]);
  for (const g of level.groups) {
    if (!level.boxes.some((b) => b.group === g.id)) problem('data', `group ${g.id} has no boxes`, [g.id]);
    if (g.kind === 'turn') {
      if (g.states.length < 2) problem('data', `turn group ${g.id} needs at least two states`, [g.id], true);
      if (!(g.initial >= 0 && g.initial < g.states.length)) problem('data', `turn group ${g.id}: initial ${g.initial} is not a state`, [g.id], true);
      if (!(g.durationMs > 0)) problem('data', `turn group ${g.id}: durationMs must be positive`, [g.id], true);
      for (let i = 0; i + 1 < g.states.length; i++)
        if ((((g.states[i + 1] - g.states[i]) % 4) + 4) % 4 === 0) problem('data', `turn group ${g.id}: states ${i} and ${i + 1} are the same pose`, [g.id], true);
    } else {
      if (g.offsets.length < 2) problem('data', `clock group ${g.id} needs at least two offsets`, [g.id], true);
      if (!(g.initial >= 0 && g.initial < g.offsets.length)) problem('data', `clock group ${g.id}: initial ${g.initial} is not a state`, [g.id], true);
      if (!(g.periodMs > 0 && g.dwellMs >= 0 && g.dwellMs < g.periodMs)) problem('data', `clock group ${g.id}: dwellMs must be shorter than periodMs`, [g.id], true);
    }
  }
  const inBounds = (p: V3): boolean => [0, 1, 2].every((a) => p[a] >= level.bounds.min[a] && p[a] <= level.bounds.max[a]);
  const points: { id: string; kind: string; at: V3; group?: string }[] = [
    { id: 'spawn', kind: 'spawn', at: level.spawn.at },
    ...level.handles.map((h) => ({ id: h.id, kind: 'handle', at: h.at })),
    ...level.anchors.map((a) => ({ id: a.id, kind: 'ring', at: a.at, group: a.group })),
    ...level.objectives.map((o) => ({ id: o.id, kind: 'objective', at: o.at, group: o.group })),
    { id: 'goal', kind: 'goal', at: level.goal.at },
  ];
  for (const p of points) if (!inBounds(p.at)) problem('data', `${p.kind} ${p.id} is outside the bounds`, [p.id]);
  if (structural) return out;

  // --- poses -------------------------------------------------------------------------------------------------------
  const boxesOf = (id: string): BoxDef[] => level.boxes.filter((b) => b.group === id);
  const turnGroups = level.groups.filter((g): g is TurnGroupDef => g.kind === 'turn');
  const clockGroups = level.groups.filter((g): g is ClockGroupDef => g.kind === 'clock');
  const statics: Obstacle[] = level.boxes.filter((b) => b.group === undefined).map((b) => ({ id: b.id, min: b.min, max: b.max }));
  /** The boxes of a group in the pose of state index i. */
  const poseOf = (gid: string, i: number): Obstacle[] => {
    const g = groups.get(gid)!;
    if (g.kind === 'turn') return turnPoseBoxes(g, boxesOf(gid), i);
    const off = sub3(g.offsets[i], g.offsets[0]);
    return boxesOf(gid).map((b) => ({ id: b.id, min: add3(b.min, off), max: add3(b.max, off) }));
  };
  const poseCount = (gid: string): number => {
    const g = groups.get(gid)!;
    return g.kind === 'turn' ? g.states.length : g.offsets.length;
  };
  /** Every box of a group over its whole motion: all rest poses of a turn group, the path of a clock group. */
  const envelope = (gid: string): Obstacle[] => {
    const g = groups.get(gid)!;
    const res: Obstacle[] = [];
    if (g.kind === 'turn') {
      for (let i = 0; i < g.states.length; i++) res.push(...poseOf(gid, i));
      return res;
    }
    for (const b of clockBoxesAlong(g)) res.push(b);
    return res;
  };
  const clockBoxesAlong = (g: ClockGroupDef): Obstacle[] => {
    const res: Obstacle[] = [];
    const n = g.offsets.length;
    for (let i = 0; i < n; i++) {
      const a = g.offsets[i];
      const b = g.offsets[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      const k = Math.max(1, Math.ceil(len / CLOCK_SAMPLE));
      for (let s = 0; s <= k; s++) {
        const off = sub3([a[0] + ((b[0] - a[0]) * s) / k, a[1] + ((b[1] - a[1]) * s) / k, a[2] + ((b[2] - a[2]) * s) / k], g.offsets[0]);
        for (const bx of boxesOf(g.id)) res.push({ id: bx.id, min: add3(bx.min, off), max: add3(bx.max, off) });
      }
    }
    return res;
  };

  // --- inside ------------------------------------------------------------------------------------------------------
  const body = (at: V3): Obstacle => ({ id: 'spawn', min: [at[0] - PLAYER_HALF, at[1], at[2] - PLAYER_HALF], max: [at[0] + PLAYER_HALF, at[1] + PLAYER_H, at[2] + PLAYER_HALF] });
  const sp = body(level.spawn.at);
  const spawnHits = new Set<string>();
  for (const o of [...statics, ...level.groups.flatMap((g) => envelope(g.id))]) if (overlaps(sp.min, sp.max, o.min, o.max, 1e-3)) spawnHits.add(o.id);
  if (spawnHits.size > 0) problem('inside', `the spawn body overlaps ${[...spawnHits].join(', ')}`, ['spawn', ...spawnHits]);
  for (const p of points.slice(1)) {
    // a point on a group moves with it: test it at every pose of its group, against the other groups' whole motion and its own group's matching pose
    const poses = p.group !== undefined && groups.has(p.group) ? Array.from({ length: poseCount(p.group) }, (_, i) => i) : [0];
    const hit = new Set<string>();
    for (const i of poses) {
      let at: V3 = p.at;
      const g = p.group !== undefined ? groups.get(p.group) : undefined;
      if (g?.kind === 'turn') {
        const q = (((g.states[i] - g.states[0]) % 4) + 4) % 4;
        if (q !== 0) at = rotateAbout(quarterMatrix(g.axis, q), g.pivot, p.at);
      } else if (g?.kind === 'clock') at = add3(p.at, sub3(g.offsets[i], g.offsets[0]));
      const obstacles = [...statics, ...level.groups.flatMap((og) => (og.id === p.group ? poseOf(og.id, i) : envelope(og.id)))];
      for (const o of obstacles) if (pointInside(at, o.min, o.max)) hit.add(o.id);
    }
    if (hit.size > 0) problem('inside', `${p.kind} ${p.id} is inside ${[...hit].join(', ')}`, [p.id, ...hit]);
  }

  // --- sweep -------------------------------------------------------------------------------------------------------
  for (const g of turnGroups) {
    const defs = boxesOf(g.id);
    const others: Obstacle[] = [...statics, ...level.groups.filter((og) => og.id !== g.id).flatMap((og) => envelope(og.id))];
    const seen = new Set<string>();
    for (let i = 0; i < g.states.length; i++)
      for (const dir of [1, -1] as const) {
        const plan = planTurnStep(g, i, dir);
        if (!plan) continue;
        const key = `${plan.from}>${plan.to}`;
        if (seen.has(key)) continue;
        seen.add(key);
        const hits = turnSweepHits(g, defs, plan, others);
        if (hits.length > 0) problem('sweep', `turn group ${g.id}, state ${plan.from} to ${plan.to}: the sweep passes through ${hits.join(', ')}`, [g.id, ...hits]);
      }
  }

  // --- clock -------------------------------------------------------------------------------------------------------
  const rest: Obstacle[] = [...statics, ...turnGroups.flatMap((g) => envelope(g.id))];
  for (const g of clockGroups) {
    const hits = new Set<string>();
    for (const cb of clockBoxesAlong(g)) for (const o of rest) if (overlaps(cb.min, cb.max, o.min, o.max, 1e-6)) hits.add(o.id);
    if (hits.size > 0) problem('clock', `clock group ${g.id}: its path passes through ${[...hits].join(', ')}`, [g.id, ...hits]);
  }
  return out;
}
