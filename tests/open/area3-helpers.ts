// Shared helpers of the area 3 tests (not a test file: the glob only runs *.test.ts): jump sweeps from an edge, climb attempts at a
// wall, posing a turn group, and the random-input soundness harness parameterised by level.
import assert from 'node:assert/strict';
import { pickAnchor } from '../../src/open/aim.ts';
import { giveKeystones } from '../../src/open/bot.ts';
import { PlayerState, createPlayer, idleInput, overlapDepth, playerBox, stepPlayer, type PlayerInput } from '../../src/open/physics.ts';
import type { LevelDef, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { Sim } from './helpers.ts';

export const DT = 1 / 60;

/**
 * How far from its ring a pumped swing can land (reeling in with taps, pumping along the velocity up to 28 m/s, letting go and flying on): about 36 m,
 * measured by the sweeps of area3-sw.test.ts. A ring takes a player from 30 m (its default range), so a ring within this distance of a gate's near side
 * is a candidate for a shortcut past it: every ring-proximity test checks against this, not against 30 m.
 */
export const PUMPED_REACH = 36;

/** A world with the turn group `group` stepped (by the handle, in the direction of `index`) until it rests at state index `index`. */
export function posedWorld(level: LevelDef, group: string, index: number): OpenWorld {
  const w = new OpenWorld(level);
  for (let guard = 0; guard < 8 && w.groupIndex(group) !== index; guard++) {
    const plan = w.planTurn(group, w.groupIndex(group) < index ? 1 : -1);
    assert.ok(plan, `no step from state ${w.groupIndex(group)} of ${group}`);
    w.beginTurn(plan);
    for (let i = 0; i < 400 && w.isTurning(group); i++) w.step(DT);
  }
  assert.equal(w.groupIndex(group), index, `${group} rests at ${index}`);
  return w;
}

export interface Trial {
  start: V3;
  dir: [number, number];
  sprint: boolean;
  delay: number;
  hold: boolean;
}

export interface TrialResult {
  trial: Trial;
  /** The ids of the boxes stood on, in order (a mantle counts). */
  stood: string[];
  fell: boolean;
  /** The highest feet y. */
  maxY: number;
  /** Where it ended. */
  end: V3;
}

/**
 * Run from `start` along `dir`, press jump `delay` frames after the ground is lost (the coyote jump), and follow the jump for
 * `seconds`. `hold` keeps pushing along `dir` once airborne (so the far face can catch the player with a mantle); without it the
 * stick is let go. A run that is stopped by a wall never loses the ground and never jumps.
 */
export function hop(level: LevelDef, t: Trial, o: { seconds?: number; world?: OpenWorld } = {}): TrialResult {
  const s = new Sim(level, t.start);
  if (o.world) s.world = o.world.clone();
  s.settle();
  let off = -1;
  let jumped = false;
  const stood: string[] = [];
  let maxY = s.p.feet[1];
  const frames = Math.round((o.seconds ?? 4) * 60);
  for (let i = 0; i < frames; i++) {
    const press = !jumped && off >= 0 && s.frame - off >= t.delay;
    s.step({ move: jumped && !t.hold ? [0, 0] : t.dir, sprint: t.sprint, jumpPressed: press, jumpHeld: jumped || press });
    if (press) jumped = true;
    if (off < 0 && !s.p.grounded) off = s.frame;
    if (s.p.grounded && s.p.groundBox !== null && stood[stood.length - 1] !== s.p.groundBox) stood.push(s.p.groundBox);
    if (s.p.feet[1] > maxY) maxY = s.p.feet[1];
    if (s.events.some((e) => e.type === 'respawn')) break;
  }
  return { trial: t, stood, fell: s.events.some((e) => e.type === 'respawn'), maxY, end: [s.p.feet[0], s.p.feet[1], s.p.feet[2]] };
}

export interface Sweep {
  /** Where the trials start (the feet): behind the lip, so a run-up is possible. */
  starts: V3[];
  /** Directions of the run (horizontal, any length: they are normalised). */
  dirs: [number, number][];
  sprint?: boolean[];
  delays?: number[];
  holds?: boolean[];
  /** Offsets added along the run to vary the phase of the run-up within a frame (m). */
  phases?: number[];
  seconds?: number;
  world?: OpenWorld;
}

export interface SweepResult {
  trials: number;
  results: TrialResult[];
  falls: number;
  maxY: number;
  /** The trials that stood on any of `ids`. */
  reaching(ids: (id: string) => boolean): TrialResult[];
  /** Every box stood on in any trial. */
  stoodOn(): Set<string>;
}

export function sweep(level: LevelDef, sw: Sweep): SweepResult {
  const results: TrialResult[] = [];
  for (const start of sw.starts)
    for (const d of sw.dirs) {
      const l = Math.hypot(d[0], d[1]);
      const dir: [number, number] = [d[0] / l, d[1] / l];
      for (const sprint of sw.sprint ?? [false, true])
        for (const delay of sw.delays ?? [0, 1, 2, 3, 4, 5, 6])
          for (const hold of sw.holds ?? [true, false])
            for (const ph of sw.phases ?? [0]) {
              const at: V3 = [start[0] - dir[0] * ph, start[1], start[2] - dir[1] * ph];
              results.push(hop(level, { start: at, dir, sprint, delay, hold }, { seconds: sw.seconds, world: sw.world }));
            }
    }
  return {
    trials: results.length,
    results,
    falls: results.filter((r) => r.fell).length,
    maxY: Math.max(...results.map((r) => r.maxY)),
    reaching: (f) => results.filter((r) => r.stood.some(f)),
    stoodOn: () => new Set(results.flatMap((r) => r.stood)),
  };
}

/** A short description of a trial, for a failure message. */
export function describe(r: TrialResult): string {
  const t = r.trial;
  return `start (${t.start.map((v) => v.toFixed(2)).join(', ')}) dir (${t.dir.map((v) => v.toFixed(2)).join(', ')}) ${t.sprint ? 'sprint' : 'walk'} delay ${t.delay} ${t.hold ? 'holding' : 'letting go'}: stood on ${r.stood.join(' > ') || 'nothing'}, ended at (${r.end.map((v) => v.toFixed(1)).join(', ')})`;
}

/**
 * A bot that tries to climb a wall: it runs at it along `dir`, starting `jumps` jumps, each pressed when the player is `lead` metres
 * from the point where it stops (or at once when `lead` is 0), holding the button for `hold` seconds, and keeps pushing into the wall.
 * With `until` the attempt stops at the first moment it stands on a box for which `until(id)` holds.
 * Returns the highest feet y and the boxes stood on.
 */
export function climbAttempt(
  level: LevelDef,
  start: V3,
  dir: [number, number],
  o: { sprint: boolean; period: number; hold: number; firstAt: number; seconds?: number; world?: OpenWorld; until?: (id: string) => boolean },
): { maxY: number; stood: string[]; mantles: number } {
  const s = new Sim(level, start);
  if (o.world) s.world = o.world.clone();
  s.settle();
  const l = Math.hypot(dir[0], dir[1]);
  const move: [number, number] = [dir[0] / l, dir[1] / l];
  const stood: string[] = [];
  let maxY = s.p.feet[1];
  let heldUntil = -1;
  const frames = Math.round((o.seconds ?? 8) * 60);
  for (let i = 0; i < frames; i++) {
    const press = i >= o.firstAt && (i - o.firstAt) % o.period === 0;
    if (press) heldUntil = i + Math.round(o.hold * 60);
    s.step({ move, sprint: o.sprint, jumpPressed: press, jumpHeld: i < heldUntil });
    if (s.p.grounded && s.p.groundBox !== null && stood[stood.length - 1] !== s.p.groundBox) stood.push(s.p.groundBox);
    if (s.p.feet[1] > maxY) maxY = s.p.feet[1];
    if (s.events.some((e) => e.type === 'respawn')) break;
    if (o.until && s.p.grounded && s.p.groundBox !== null && o.until(s.p.groundBox)) break;
  }
  return { maxY, stood, mantles: s.count('mantle') };
}

// --- soundness: random input against the real controller (the harness of soundness.test.ts, for any level) ---------------------

/** A small seeded generator (mulberry32): no Math.random. */
export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const finite = (v: readonly number[]): boolean => v.every((x) => Number.isFinite(x));

/** NaN, sinking into boxes (by more than 0.02 m on all three axes), a stretched rope. */
function assertSound(world: OpenWorld, p: PlayerState, frame: number, tag: string): void {
  assert.ok(finite(p.feet) && finite(p.vel) && Number.isFinite(p.yaw) && Number.isFinite(p.rope), `${tag} frame ${frame}: a NaN or infinity in the player`);
  assert.ok(Number.isFinite(world.timeMs), `${tag} frame ${frame}: world time`);
  const boxes = world.boxesNow();
  for (const b of boxes) assert.ok(finite(b.min) && finite(b.max), `${tag} frame ${frame}: box ${b.id} is not finite`);
  if (p.mode === 'respawn') return; // removed from play for 0.6 s
  const pb = playerBox(p.feet);
  for (const b of boxes) {
    const d = overlapDepth(pb.min, pb.max, b.min, b.max);
    assert.ok(!(d[0] > 0.02 && d[1] > 0.02 && d[2] > 0.02), `${tag} frame ${frame}: the player (${p.mode}) is inside ${b.id} by ${d.map((v) => v.toFixed(3)).join(', ')} at ${p.feet.map((v) => v.toFixed(2)).join(', ')}`);
  }
  if (p.mode === 'swing' && p.anchor !== null) {
    const ring = world.anchorPos(p.anchor);
    const dist = Math.hypot(p.feet[0] - ring[0], p.feet[1] + 1.3 - ring[1], p.feet[2] - ring[2]);
    assert.ok(dist <= p.rope + 0.01, `${tag} frame ${frame}: the rope stretched: ${dist} > ${p.rope}`);
  }
}

/** Can the player get anywhere? Eight directions with sprint for 0.5 s, or a jump, each from a clone. */
function notStuck(world: OpenWorld, p: PlayerState): boolean {
  const probe = (f: (i: number) => Partial<PlayerInput>): number => {
    const w = world.clone();
    const q = p.clone();
    const from: V3 = [q.feet[0], q.feet[1], q.feet[2]];
    for (let i = 0; i < 30; i++) stepPlayer(w, q, { ...idleInput(), ...f(i) }, DT);
    return Math.hypot(q.feet[0] - from[0], q.feet[1] - from[1], q.feet[2] - from[2]);
  };
  for (let k = 0; k < 8; k++) {
    const a = (k * Math.PI) / 4;
    if (probe(() => ({ move: [Math.sin(a), -Math.cos(a)], sprint: true })) > 0.2) return true;
  }
  return probe((i) => ({ jumpPressed: i === 0, jumpHeld: true })) > 0.2;
}

interface Segment {
  length: number;
  age: number;
  move: [number, number];
  sprint: boolean;
  jump: 'none' | 'tap' | 'hold';
  swing: boolean;
  zip: boolean;
  turn: -1 | 0 | 1;
  turnNear: number;
  ret: boolean;
  camOffset: V3;
  aimAt: V3 | null;
  aimDir: V3;
}

function newSegment(rnd: () => number, level: LevelDef): Segment {
  const dir = rnd() < 0.15 ? null : Math.floor(rnd() * 8);
  const jump = rnd();
  const yaw = rnd() * Math.PI * 2;
  const pitch = (rnd() - 0.3) * 0.8;
  const ring = level.anchors[Math.floor(rnd() * level.anchors.length)];
  const mag = 0.5 + rnd() * 0.5;
  return {
    length: 6 + Math.floor(rnd() * 31), // 0.1 - 0.6 s
    age: 0,
    move: dir === null || rnd() < 0.3 ? [0, 0] : [Math.sin((dir * Math.PI) / 4) * mag, -Math.cos((dir * Math.PI) / 4) * mag],
    sprint: rnd() < 0.5,
    jump: jump < 0.3 ? 'hold' : jump < 0.55 ? 'tap' : 'none',
    swing: rnd() < 0.3,
    zip: rnd() < 0.1,
    turn: rnd() < 0.12 ? (rnd() < 0.5 ? -1 : 1) : 0,
    turnNear: rnd(),
    ret: rnd() < 0.03,
    camOffset: [Math.sin(yaw) * 4, 2 + rnd() * 2, Math.cos(yaw) * 4],
    aimAt: rnd() < 0.6 ? [ring.at[0] + (rnd() - 0.5) * 3, ring.at[1] + (rnd() - 0.5) * 3, ring.at[2] + (rnd() - 0.5) * 3] : null,
    aimDir: [-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch)],
  };
}

export interface SoundnessResult {
  frames: number;
  respawns: number;
  probes: number;
  modes: Record<string, number>;
  events: Record<string, number>;
  /** The reasons of the refused turns, for the report. */
  refusals: string[];
}

/** `seconds` of random input from `start` (or the spawn when null), with `opts.keystones` keystones in hand. Asserts soundness on every frame and a not-stuck probe every 5 s. */
export function soundnessRun(level: LevelDef, seed: number, start: V3 | null, seconds: number, tag: string, opts: { keystones?: number } = {}): SoundnessResult {
  const rnd = mulberry32(seed);
  const world = new OpenWorld(level);
  if (opts.keystones) giveKeystones(world, opts.keystones);
  const p = start ? new PlayerState(start, 0) : createPlayer(level);
  const frames = Math.round(seconds / DT);
  const res: SoundnessResult = { frames, respawns: 0, probes: 0, modes: {}, events: {}, refusals: [] };
  let seg = newSegment(rnd, level);
  let probeDue = false;
  for (let f = 0; f < frames; f++) {
    if (seg.age >= seg.length) seg = newSegment(rnd, level);
    const first = seg.age === 0;
    const chest = p.chest();
    const camPos: V3 = [chest[0] + seg.camOffset[0], chest[1] + seg.camOffset[1], chest[2] + seg.camOffset[2]];
    const fwd: V3 = seg.aimAt ? [seg.aimAt[0] - camPos[0], seg.aimAt[1] - camPos[1], seg.aimAt[2] - camPos[2]] : seg.aimDir;
    const picked = pickAnchor(world, chest, camPos, fwd);
    const input: PlayerInput = {
      move: [seg.move[0], seg.move[1]],
      sprint: seg.sprint,
      jumpPressed: first && seg.jump !== 'none',
      jumpHeld: seg.jump === 'hold' || (seg.jump === 'tap' && seg.age < 2),
      swingHeld: seg.swing,
      swingTarget: seg.swing ? picked : null,
      zipPressed: first && seg.zip,
      zipTarget: first && seg.zip ? picked : null,
      turn: first ? (seg.turn !== 0 ? seg.turn : seg.turnNear < 0.7 && world.handlesInReach(chest).length > 0 ? (seg.turnNear < 0.35 ? -1 : 1) : 0) : 0,
      returnPressed: first && seg.ret,
    };
    seg.age++;
    for (const e of stepPlayer(world, p, input, DT)) {
      res.events[e.type] = (res.events[e.type] ?? 0) + 1;
      if (e.type === 'respawn') res.respawns++;
      if (e.type === 'refused') res.refusals.push(`${e.handle}:${e.reason}${e.blockedBy.length ? '(' + e.blockedBy.join(',') + ')' : ''}`);
    }
    res.modes[p.mode] = (res.modes[p.mode] ?? 0) + 1;
    assertSound(world, p, f, tag);
    if (f % 300 === 299) probeDue = true;
    if (probeDue && p.mode === 'move') {
      probeDue = false; // every 5 s, at the next frame in 'move' mode
      res.probes++;
      assert.ok(notStuck(world, p), `${tag} frame ${f}: stuck at ${p.feet.map((v) => v.toFixed(2)).join(', ')} (grounded ${p.grounded})`);
    }
  }
  return res;
}

// --- the thread's energy: reeling in and pumping ---------------------------------------------------------------------------------------------

/**
 * A swing played for energy: `taps` times hold the thread 0.3 s and let go for one frame (each attach shrinks the rope by a fifth, so
 * this reels the player in), then hold it for `pump + release` seconds pushing the stick along the horizontal velocity (7 m/s^2, up to
 * 28 m/s), let go, and fly towards `to` (sprinting) until grounded. Returns the ids of the boxes stood on, in order.
 */
export function pumpedSwing(level: LevelDef, ring: string, start: V3, p: { taps: number; pump: number; release: number; to: V3 }, world?: OpenWorld): string[] {
  const w = world ? world.clone() : new OpenWorld(level);
  const pl = new PlayerState(start, 0);
  const stood: string[] = [];
  const step = (patch: Partial<PlayerInput>): void => {
    stepPlayer(w, pl, { ...idleInput(), ...patch }, DT);
    if (pl.grounded && pl.groundBox !== null && stood[stood.length - 1] !== pl.groundBox) stood.push(pl.groundBox);
  };
  const towards = (): [number, number] => {
    const dx = p.to[0] - pl.feet[0];
    const dz = p.to[2] - pl.feet[2];
    const d = Math.hypot(dx, dz) || 1;
    return [dx / d, dz / d];
  };
  for (let i = 0; i < 10; i++) step({});
  for (let k = 0; k < p.taps; k++) {
    for (let i = 0; i < 18; i++) step({ move: towards(), swingHeld: true, swingTarget: ring });
    step({ swingHeld: false });
  }
  const frames = Math.round((p.pump + p.release) * 60);
  for (let i = 0; i < frames; i++) {
    const vh = Math.hypot(pl.vel[0], pl.vel[2]);
    step({ move: vh > 0.5 ? [pl.vel[0] / vh, pl.vel[2] / vh] : towards(), swingHeld: true, swingTarget: ring });
  }
  for (let i = 0; i < 300; i++) {
    step({ move: towards(), sprint: true, swingHeld: false });
    if (pl.grounded && pl.mode === 'move' && i > 20) break;
    if (pl.feet[1] < -5) break;
  }
  return stood;
}

/**
 * `pumpedSwing` over a grid of tapping, pumping and releasing, towards each of the `targets`: every id stood on, with the first policy that got there.
 * `grid` narrows the default grid (taps 0-5, pumping 0-5 s, 11 release times 0.12 s apart) for a test that must stay quick.
 */
export function pumpedSwings(
  level: LevelDef,
  ring: string,
  starts: V3[],
  targets: V3[],
  world?: OpenWorld,
  grid: { taps?: number[]; pump?: number[]; releases?: number[] } = {},
): { trials: number; stood: Map<string, string> } {
  const stood = new Map<string, string>();
  let trials = 0;
  for (const start of starts)
    for (const taps of grid.taps ?? [0, 1, 2, 3, 5])
      for (const pump of grid.pump ?? [0, 1.5, 3, 5])
        for (const k of grid.releases ?? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10])
          for (const to of targets) {
            trials++;
            for (const id of pumpedSwing(level, ring, start, { taps, pump, release: k * 0.12, to }, world))
              if (!stood.has(id)) stood.set(id, `from (${start.join(', ')}) taps ${taps}, pump ${pump} s, release ${(k * 0.12).toFixed(2)} s, towards (${to.join(', ')})`);
          }
  return { trials, stood };
}

// --- clocks ------------------------------------------------------------------------------------------------------------------------------------------------

/** A world whose clocks have run for `ms` milliseconds (a sweep that starts there sees the clockwork at that phase). */
export function worldAt(level: LevelDef, ms: number): OpenWorld {
  const w = new OpenWorld(level);
  if (ms > 0) w.step(ms / 1000);
  return w;
}
