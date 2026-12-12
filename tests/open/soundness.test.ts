// Random input against the real controller: no NaN, no sinking into boxes, no getting stuck, no exceptions.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickAnchor } from '../../src/open/aim.ts';
import { playground } from '../../src/open/levels/playground.ts';
import { PlayerState, createPlayer, idleInput, overlapDepth, playerBox, stepPlayer, type PlayerInput } from '../../src/open/physics.ts';
import type { V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';

const DT = 1 / 60;

/** A small seeded generator (mulberry32): no Math.random. */
function mulberry32(seed: number): () => number {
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
  // in 'ride' the carried group's boxes are not in boxesNow(): only the boxes outside it count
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
  /** Next to a handle the turn key is pressed with this chance. */
  turnNear: number;
  ret: boolean;
  camOffset: V3;
  /** Aimed at a point (a ring, roughly) or along a direction. */
  aimAt: V3 | null;
  aimDir: V3;
}

function newSegment(rnd: () => number): Segment {
  const dir = rnd() < 0.15 ? null : Math.floor(rnd() * 8);
  const jump = rnd();
  const yaw = rnd() * Math.PI * 2;
  const pitch = (rnd() - 0.3) * 0.8;
  const ring = playground.anchors[Math.floor(rnd() * playground.anchors.length)];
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

interface Result {
  frames: number;
  respawns: number;
  probes: number;
  modes: Record<string, number>;
  events: Record<string, number>;
}

function run(seed: number, start: V3 | null, seconds: number, tag: string): Result {
  const rnd = mulberry32(seed);
  const world = new OpenWorld(playground);
  const p = start ? new PlayerState(start, 0) : createPlayer(playground);
  p.lastSafe = [...playground.spawn.at]; // starts on a lift or a turntable are not safe spots to return to
  const frames = Math.round(seconds / DT);
  const res: Result = { frames, respawns: 0, probes: 0, modes: {}, events: {} };
  let seg = newSegment(rnd);
  let probeDue = false;
  for (let f = 0; f < frames; f++) {
    if (seg.age >= seg.length) seg = newSegment(rnd);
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

for (const seed of [1, 2]) {
  test(`soundness: seed ${seed}, 60 s of random input from the spawn`, (t) => {
    const r = run(seed, null, 60, `seed ${seed}`);
    t.diagnostic(`seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} not-stuck probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}`);
    assert.ok(r.probes >= 1, 'at least one stuck probe ran');
  });
}

test('soundness: the same random input started on every part of the playground (20 s each, two seeds)', (t) => {
  const starts: [string, V3][] = [
    ['p1', [0, 0, -15]],
    ['w1 top', [0, 1.4, -20]],
    ['w2 top', [0, 4.6, -24]],
    ['p3 by the handle', [3.2, -2, -35]],
    ['p4 by the lift', [4.5, -2, -54.5]],
    ['the lift', [7.8, -2, -54.5]],
    ['p5', [12, 10, -54]],
    ['the turntable', [8.5, 0, 0]],
    ['s1', [-23, 0, 0]],
    ['the pillar', [-28, 9, -12]],
  ];
  let respawns = 0;
  let probes = 0;
  const events: Record<string, number> = {};
  starts.forEach(([name, at], n) => {
    for (const seed of [11, 12]) {
      const r = run(seed * 100 + n, at, 20, `${name} seed ${seed}`);
      respawns += r.respawns;
      probes += r.probes;
      for (const [k, v] of Object.entries(r.events)) events[k] = (events[k] ?? 0) + v;
    }
  });
  t.diagnostic(`${starts.length * 2} runs of 20 s: ${respawns} respawns, ${probes} probes, events ${JSON.stringify(events)}`);
  assert.ok((events.turnStart ?? 0) > 0 && (events.mantle ?? 0) > 0 && (events.swingStart ?? 0) > 0 && (events.zipStart ?? 0) > 0, 'the random input exercised turns, mantles, swings and zips');
});
