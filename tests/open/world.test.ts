// The world at run time: turns (hold, ride, refusals), clockwork, respawn, objectives, and the broadphase.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { playground } from '../../src/open/levels/playground.ts';
import type { LevelDef, OpenEvent, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { DT, FLOOR, Sim, box, mkLevel, near } from './helpers.ts';
import { rot, apply } from '../../src/core/math.ts';

/** A copy of the playground with some of its boxes replaced or added. */
function variant(patch: (l: LevelDef) => void): LevelDef {
  const l: LevelDef = structuredClone(playground);
  patch(l);
  return l;
}

const refused = (ev: OpenEvent[]) => ev.filter((e): e is Extract<OpenEvent, { type: 'refused' }> => e.type === 'refused');

test('lowering the drawbridge from p3 is allowed, and the player is held still while it turns', () => {
  const s = new Sim(playground, [3.2, -2, -34.5]);
  s.settle();
  assert.equal(s.p.groundBox, 'p3');
  assert.deepEqual(s.world.boxNow('b_bridge')!.max, [1.5, 10, -38], 'raised: a wall beyond the edge');
  const ev = s.step({ turn: 1 });
  assert.deepEqual(ev.filter((e) => e.type === 'turnStart'), [{ type: 'turnStart', handle: 'h_bridge', group: 'g_bridge', dir: 1, ride: false }]);
  assert.equal(s.p.mode, 'hold');
  const at: V3 = [...s.p.feet];
  let frames = 0;
  while (s.p.mode === 'hold' && frames < 200) {
    s.step({ move: [1, 0], jumpPressed: true });
    frames++;
    assert.deepEqual(s.p.feet, at, 'held: no movement');
    if (s.p.mode === 'hold') assert.equal(s.world.boxNow('b_bridge'), null, 'the turning boxes are out of the collision queries');
  }
  assert.ok(frames >= 107 && frames <= 109, `1.8 s = 108 frames, took ${frames}`);
  assert.equal(s.count('turnEnd'), 1);
  assert.equal(s.p.mode, 'move');
  assert.deepEqual(s.p.vel, [0, 0, 0]);
  const b = s.world.boxNow('b_bridge')!;
  const close = (got: readonly number[], want: number[]): void => got.forEach((v, i) => assert.ok(near(v, want[i], 1e-9), `${got} vs ${want}`));
  close(b.min, [-1.5, -2.6, -50]);
  close(b.max, [1.5, -2, -38]);
  // the drawbridge sweeps a quarter circle about its hinge: at half way it stands at 45 degrees
  const w = new OpenWorld(playground);
  w.beginTurn(w.planTurn('g_bridge', 1)!);
  for (let i = 0; i < 54; i++) w.step(DT);
  const half = w.groupTransform('g_bridge') as { angle: number; axis: string };
  assert.equal(half.axis, 'x');
  assert.ok(near(half.angle, -Math.PI / 4, 1e-6), `half way: ${half.angle}`);
});

test("in the playground a player at p3's lip, against the raised deck, is not hit by it when it comes down", () => {
  const s = new Sim(playground, [0, -2, -37.6]);
  s.settle();
  assert.equal(s.p.groundBox, 'p3');
  assert.equal(refused(s.step({ turn: 1 })).length, 0);
  assert.equal(s.p.mode, 'hold');
});

test('turning is refused while the player stands where the sweep passes, allowed elsewhere', () => {
  // the deck's tip comes down on p4's lip: a handle with a long reach lets a player stand there and try
  const far = variant((l) => (l.handles[0].reach = 20));
  const hit = new Sim(far, [0, -2, -50.1]);
  hit.settle();
  assert.equal(hit.p.groundBox, 'p4');
  const ev = refused(hit.step({ turn: 1 }));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].reason, 'player');
  assert.deepEqual(ev[0].blockedBy, ['b_bridge']);
  assert.equal(hit.p.mode, 'move', 'it did not turn');
  assert.equal(hit.world.isTurning('g_bridge'), false);
  // a step to the side, out of the deck's width, is fine
  const aside = new Sim(far, [3.5, -2, -50.1]);
  aside.settle();
  assert.equal(refused(aside.step({ turn: 1 })).length, 0);
  assert.equal(aside.world.isTurning('g_bridge'), true);
});

test('a turn is refused when its sweep passes through a box outside the group, and at the end of a list, and when locked', () => {
  const capped = variant((l) => l.boxes.push(box('cap', [-1, -2.6, -40], [1, -1, -39])));
  const a = new Sim(capped, [3.2, -2, -34.5]);
  a.settle();
  const ra = refused(a.step({ turn: 1 }));
  assert.equal(ra.length, 1);
  assert.equal(ra[0].reason, 'blocked');
  assert.deepEqual(ra[0].blockedBy, ['cap']);

  const b = new Sim(playground, [3.2, -2, -34.5]);
  b.settle();
  const rb = refused(b.step({ turn: -1 }));
  assert.equal(rb.length, 1, 'g_bridge is [0, -1]: index 0 has no step back');
  assert.equal(rb[0].reason, 'end');

  const locked = variant((l) => (l.handles[0].requires = 1));
  const c = new Sim(locked, [3.2, -2, -34.5]);
  c.settle();
  const rc = refused(c.step({ turn: 1 }));
  assert.equal(rc.length, 1);
  assert.equal(rc[0].reason, 'locked');
  c.world.collect('k1');
  assert.equal(refused(c.step({ turn: 1 })).length, 0);
  assert.equal(c.p.mode, 'hold');

  const far = new Sim(playground, [0, -2, -31]);
  far.settle();
  const ev = far.step({ turn: 1 });
  assert.equal(ev.filter((e) => e.type === 'refused' || e.type === 'turnStart').length, 0, 'out of reach: nothing happens');
});

test('a handle needs line of sight', () => {
  const walled = variant((l) => l.boxes.push(box('screen', [-1, -2, -35.2], [2, 3, -35])));
  const s = new Sim(walled, [3.2, -2, -33.5]);
  s.settle();
  assert.equal(s.world.handlesInReach(s.p.chest())[0]?.visible, true, 'the screen is beside the line');
  const t = new Sim(variant((l) => l.boxes.push(box('screen', [2, -2, -35.2], [5, 3, -35]))), [3.2, -2, -33.5]);
  t.settle();
  assert.equal(t.world.handlesInReach(t.p.chest())[0]?.visible, false, 'a wall between chest and handle');
  const ev = t.step({ turn: 1 });
  assert.equal(ev.length, 0);
});

test('riding g_turn carries the player a quarter turn round the pivot and keeps them standing on b_turn', (t) => {
  const s = new Sim(playground, [8.5, 0, 0]);
  s.settle();
  assert.equal(s.p.groundBox, 'b_turn');
  const ev = s.step({ turn: 1 });
  assert.deepEqual(ev.filter((e) => e.type === 'turnStart'), [{ type: 'turnStart', handle: 'h_turn', group: 'g_turn', dir: 1, ride: true }]);
  assert.equal(s.p.mode, 'ride');
  const yaw0 = s.p.yaw;
  let mid = false;
  let frames = 0;
  while (s.p.mode === 'ride' && frames < 300) {
    s.step({ move: [-1, 0], jumpPressed: true });
    frames++;
    const r = Math.hypot(s.p.feet[0] - 11, s.p.feet[2]);
    assert.ok(near(r, 2.5, 1e-9), `rigid: radius ${r}`);
    assert.equal(s.p.feet[1], 0);
    assert.deepEqual(s.p.vel, [0, 0, 0]);
    if (frames === 48) mid = true;
  }
  assert.ok(mid && frames >= 96 && frames <= 98, `1.6 s = 96 frames, took ${frames}`);
  assert.ok(near(s.p.feet[0], 11, 1e-9) && near(s.p.feet[2], 2.5, 1e-9), `a quarter turn: ${s.p.feet}`);
  assert.ok(near(s.p.yaw, yaw0 + Math.PI / 2, 1e-9), 'the yaw turns with a y-axis ride');
  assert.equal(s.p.mode, 'move');
  assert.ok(s.p.grounded);
  assert.equal(s.p.groundBox, 'b_turn');
  s.step();
  assert.equal(s.p.groundBox, 'b_turn');
  assert.equal(s.count('jump'), 0, 'input is ignored during the ride');
  // the other way round: a quarter turn the other way ends on the other side
  const u = new Sim(playground, [8.5, 0, 0]);
  u.settle();
  u.step({ turn: -1 });
  assert.equal(u.p.mode, 'ride');
  u.run(100);
  assert.ok(near(u.p.feet[0], 11, 1e-9) && near(u.p.feet[2], -2.5, 1e-9), `a quarter turn back: ${u.p.feet}`);
  assert.ok(near(u.p.yaw, -Math.PI / 2, 1e-9));
  t.diagnostic('ride: radius 2.5 m held through the whole turn; ends at (11, 0, 2.5) after +1 and (11, 0, -2.5) after -1');
});

test('g_turn wraps (four distinct quarters) and the boxes after 40 turns are exact, with no drift', () => {
  const w = new OpenWorld(playground);
  assert.deepEqual(w.planTurn('g_turn', -1), { group: 'g_turn', from: 0, to: 3, quarters: -1 });
  const s = new Sim(playground, [5, 0, 0]);
  s.settle();
  const defs = playground.boxes.filter((b) => b.group === 'g_turn');
  const pivot: V3 = [11, -0.5, 0];
  for (let k = 1; k <= 40; k++) {
    const ev = s.step({ turn: 1 });
    assert.equal(ev.filter((e) => e.type === 'turnStart').length, 1, `turn ${k} started`);
    s.run(100);
    assert.equal(s.p.mode, 'move');
    assert.deepEqual(s.p.feet, [5, 0, 0], 'the held player never moved');
    for (const d of defs) {
      // the expected box: the corners turned by k quarter turns with the exact matrices of src/core/math.ts
      const m = rot('y', k);
      const cs: V3[] = [];
      for (let i = 0; i < 8; i++) {
        const c = [i & 1 ? d.max[0] : d.min[0], i & 2 ? d.max[1] : d.min[1], i & 4 ? d.max[2] : d.min[2]];
        const r = apply(m, [c[0] - pivot[0], c[1] - pivot[1], c[2] - pivot[2]]);
        cs.push([pivot[0] + r[0], pivot[1] + r[1], pivot[2] + r[2]]);
      }
      const min = [0, 1, 2].map((a) => Math.min(...cs.map((c) => c[a])));
      const max = [0, 1, 2].map((a) => Math.max(...cs.map((c) => c[a])));
      const got = s.world.boxNow(d.id)!;
      assert.deepEqual([...got.min], min, `${d.id} after ${k} turns`);
      assert.deepEqual([...got.max], max, `${d.id} after ${k} turns`);
    }
  }
  for (const d of defs) {
    const got = s.world.boxNow(d.id)!;
    assert.deepEqual(got.min, d.min, 'after 40 turns (ten full circles) the definition, exactly');
    assert.deepEqual(got.max, d.max);
  }
  assert.equal(s.world.groupIndex('g_turn'), 0);
});

test('the group transform for the renderer: a turn angle that follows the easing, a clock offset', () => {
  const w = new OpenWorld(playground);
  assert.deepEqual(w.groupTransform('g_turn'), { kind: 'turn', group: 'g_turn', pivot: [11, -0.5, 0], axis: 'y', angle: 0, turning: false });
  w.beginTurn(w.planTurn('g_turn', 1)!);
  for (let i = 0; i < 48; i++) w.step(DT);
  const half = w.groupTransform('g_turn') as { angle: number; turning: boolean };
  assert.ok(half.turning && near(half.angle, Math.PI / 4, 1e-6), `half way through the easing: ${half.angle}`);
  for (let i = 0; i < 60; i++) w.step(DT);
  assert.ok(near((w.groupTransform('g_turn') as { angle: number }).angle, Math.PI / 2, 1e-12));
  assert.deepEqual(w.groupTransform('g_lift'), { kind: 'clock', group: 'g_lift', offset: [0, 0, 0] });
  for (let i = 0; i < 360; i++) w.step(DT);
  const top = w.groupTransform('g_lift') as { offset: V3 };
  assert.ok(near(top.offset[1], 12, 1e-9));
});

test('the lift rests 2.5 s, rises over 3.5 s, rests 2.5 s, comes down; phaseMs shifts the timetable', () => {
  const w = new OpenWorld(playground);
  assert.deepEqual(w.clockInfo('g_lift'), { state: 0, next: 1, moving: false, dwellLeftMs: 2500 });
  for (let i = 0; i < 152; i++) w.step(DT);
  assert.equal(w.clockInfo('g_lift').moving, true);
  assert.equal(w.clockInfo('g_lift').state, 0);
  for (let i = 0; i < 208; i++) w.step(DT);
  const top = w.clockInfo('g_lift');
  assert.equal(top.state, 1);
  assert.equal(top.moving, false);
  assert.ok(near(top.dwellLeftMs, 2500, 20));
  for (let i = 0; i < 365; i++) w.step(DT);
  assert.equal(w.clockInfo('g_lift').state, 0);
  const shifted = variant((l) => {
    const g = l.groups[1];
    if (g.kind === 'clock') g.phaseMs = 2500;
  });
  assert.equal(new OpenWorld(shifted).clockInfo('g_lift').moving, true, 'the lift starts as if 2.5 s had passed');
});

test('the lift carries a standing player from y -2 to 10, and the player is never off the ground on the way', () => {
  const s = new Sim(playground, [7.8, -2, -54.5]);
  s.settle();
  assert.equal(s.p.groundBox, 'b_lift');
  let air = 0;
  let lastY = -2;
  for (let i = 0; i < 380; i++) {
    s.step();
    if (!s.p.grounded) air++;
    assert.ok(s.p.feet[1] >= lastY - 1e-9, 'rises monotonically');
    lastY = s.p.feet[1];
  }
  assert.equal(air, 0);
  assert.ok(near(s.p.feet[1], 10, 1e-6), `at the top: ${s.p.feet[1]}`);
  assert.equal(s.p.groundBox, 'b_lift');
  assert.equal(s.count('respawn'), 0);
  // walks off onto p5 (the 0.3 m gap is bridged by the 0.7 m body)
  s.run(40, { move: [1, 0] });
  assert.equal(s.p.groundBox, 'p5');
  assert.equal(s.p.feet[1], 10);
});

test('a lift that descends onto a player pushes them out along the axis that frees them', () => {
  const s = new Sim(playground, [0, 0, 0]);
  for (let i = 0; i < 420; i++) s.world.step(DT); // 7 s: the lift is up and resting
  assert.equal(s.world.clockInfo('g_lift').state, 1);
  s.p.feet = [6.2, -2, -54.5]; // p4's east lip: the body overlaps the lift's footprint by 0.25 m
  s.p.vel = [0, 0, 0];
  let pushed = false;
  for (let i = 0; i < 400; i++) {
    s.step();
    if (s.p.feet[0] < 6.2 - 1e-9) pushed = true;
  }
  assert.ok(pushed, 'pushed sideways by the descending lift');
  assert.ok(near(s.p.feet[0], 5.95, 1e-6), `pushed 0.25 m to x ${s.p.feet[0]}`);
  assert.equal(s.count('respawn'), 0, 'not a crush: there was room');
  assert.equal(s.p.groundBox, 'p4');
});

test('being crushed respawns at the last safe spot', () => {
  const level = mkLevel({
    boxes: [FLOOR, box('press', [-3, 3, -3], [3, 4, 3], { group: 'g' })],
    groups: [{ id: 'g', kind: 'clock', offsets: [[0, 0, 0], [0, -2.5, 0]], initial: 0, periodMs: 4000, dwellMs: 500 }],
  });
  const s = new Sim(level, [0, 0, 0]);
  let crushed = -1;
  for (let i = 0; i < 400 && crushed < 0; i++) {
    s.step();
    if (s.events.some((e) => e.type === 'respawn')) crushed = i;
  }
  assert.ok(crushed > 0, 'the press crushed the player');
  assert.deepEqual(s.events.filter((e) => e.type === 'respawn'), [{ type: 'respawn', reason: 'crush' }]);
  assert.equal(s.p.mode, 'respawn');
  // the spot is under the press: the respawn waits until the press has lifted
  for (let i = 0; i < 900 && s.count('respawned') === 0; i++) s.step();
  assert.equal(s.count('respawned'), 1);
  assert.equal(s.count('respawn'), 1, 'one crush, not a loop');
  assert.ok(s.world.boxNow('press')!.min[1] > 1.8 - 1e-9, 'placed only once the press is clear of the body');
  assert.deepEqual(s.p.feet.map((v) => (Math.abs(v) < 1e-9 ? 0 : v)), [0, 0, 0], 'back at the spawn (the only safe spot so far)');
});

test('a clockwork box that slides into the player pushes them aside; one that leaves no room crushes', () => {
  const level = mkLevel({
    boxes: [FLOOR, box('sled', [-8, 0, -1], [-4, 3, 1], { group: 'g' })],
    groups: [{ id: 'g', kind: 'clock', offsets: [[0, 0, 0], [8, 0, 0]], initial: 0, periodMs: 4000, dwellMs: 500 }],
  });
  const s = new Sim(level, [0, 0, 0]);
  s.run(150);
  assert.equal(s.count('respawn'), 0);
  assert.ok(s.p.feet[0] > 0.3, `shoved along: x ${s.p.feet[0]}`);
  const walled = mkLevel({
    boxes: [FLOOR, box('wall', [1.2, 0, -5], [2, 5, 5]), box('sled', [-8, 0, -1], [-4, 3, 1], { group: 'g' })],
    groups: [{ id: 'g', kind: 'clock', offsets: [[0, 0, 0], [8, 0, 0]], initial: 0, periodMs: 4000, dwellMs: 500 }],
  });
  const t = new Sim(walled, [0, 0, 0]);
  t.run(150);
  assert.ok(t.events.some((e) => e.type === 'respawn' && e.reason === 'crush'), 'pinned against the wall');
});

test('falling below killY respawns at lastSafe, which is never within 0.6 m of an edge', (t) => {
  const s = new Sim(playground);
  s.settle();
  assert.deepEqual(s.p.lastSafe, [0, 0, 2]);
  // walk to the west edge of p0 and off it
  let respawnAt = -1;
  for (let i = 0; i < 600 && respawnAt < 0; i++) {
    s.step({ move: [-1, i > 60 ? -0.3 : 0] });
    if (s.events.some((e) => e.type === 'respawn')) respawnAt = i;
  }
  assert.ok(respawnAt > 0, 'fell into the gap');
  assert.deepEqual(s.events.filter((e) => e.type === 'respawn'), [{ type: 'respawn', reason: 'fall' }]);
  assert.ok(s.p.feet[1] < -20);
  const safe: V3 = [...s.p.lastSafe];
  const p0 = playground.boxes[0];
  assert.ok(safe[0] >= p0.min[0] + 0.6 - 1e-9 && safe[0] <= p0.max[0] - 0.6 + 1e-9, `x ${safe[0]}`);
  assert.ok(safe[2] >= p0.min[2] + 0.6 - 1e-9 && safe[2] <= p0.max[2] - 0.6 + 1e-9, `z ${safe[2]}`);
  assert.equal(safe[1], 0);
  assert.ok(safe[0] < -4.5, `it was updated near the edge: ${safe[0]}`);
  s.run(45);
  assert.equal(s.count('respawned'), 1);
  assert.deepEqual(s.p.feet, safe);
  assert.deepEqual(s.p.vel, [0, 0, 0]);
  s.settle();
  assert.equal(s.p.grounded, true);
  assert.equal(s.p.groundBox, 'p0');
  t.diagnostic(`lastSafe after the fall: (${safe.map((v) => v.toFixed(3)).join(', ')}), 0.6 m inside p0's west edge x = -6`);
});

test('lastSafe is not updated on a box that belongs to a group, and R returns at once', () => {
  const onTurn = new Sim(playground, [9, 0, 0]);
  onTurn.p.lastSafe = [0, 0, 2];
  onTurn.settle();
  onTurn.run(60);
  assert.equal(onTurn.p.groundBox, 'b_turn');
  assert.deepEqual(onTurn.p.lastSafe, [0, 0, 2], 'standing on a group box is never safe');
  const r = new Sim(playground);
  r.settle();
  r.run(30, { move: [-1, 0] });
  assert.ok(r.p.feet[0] < -2);
  const ev = r.step({ returnPressed: true });
  assert.deepEqual(ev.filter((e) => e.type === 'respawn'), [{ type: 'respawn', reason: 'manual' }]);
  assert.equal(r.p.mode, 'respawn');
  r.run(40);
  assert.equal(r.p.mode, 'move');
  assert.ok(r.p.feet[0] < 0 && r.p.feet[0] > -6 + 0.6 - 1e-9, 'placed on the last safe spot');
});

test('objectives are collected within 1.3 m of the centre, the goal needs its keystones', () => {
  const s = new Sim(playground, [15, 10, -48.2]);
  s.settle();
  // the goal first: not before the keystone
  s.p.feet = [16.5, 10, -51];
  s.run(5);
  assert.equal(s.count('goal'), 0, 'no keystone yet');
  s.p.feet = [15, 10, -52.6]; // centre (15, 10.9, -52.6): 1.4 m from k1 at z -54
  s.run(3);
  assert.equal(s.count('collect'), 0);
  s.p.feet = [15, 10, -52.9]; // 1.1 m
  const ev = s.step();
  assert.deepEqual(ev.filter((e) => e.type === 'collect'), [{ type: 'collect', id: 'k1', kind: 'keystone' }]);
  assert.equal(s.world.keystones, 1);
  s.run(3);
  assert.equal(s.count('collect'), 1, 'collected once');
  s.p.feet = [16.5, 10, -51];
  s.run(3);
  assert.equal(s.count('goal'), 1);
  assert.equal(s.world.goalReached, true);
  s.run(10);
  assert.equal(s.count('goal'), 1, 'once');
});

test('the broadphase returns exactly the boxes a brute-force scan finds', () => {
  const w = new OpenWorld(playground);
  let seed = 12345;
  const rnd = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 400; i++) {
    const c: V3 = [-40 + rnd() * 70, -12 + rnd() * 30, -70 + rnd() * 80];
    const h: V3 = [rnd() * 14, rnd() * 8, rnd() * 14];
    const min: V3 = [c[0] - h[0], c[1] - h[1], c[2] - h[2]];
    const max: V3 = [c[0] + h[0], c[1] + h[1], c[2] + h[2]];
    const fast = w.query(min, max).map((b) => b.id).sort();
    const brute = w
      .boxesNow()
      .filter((b) => b.min[0] <= max[0] && b.max[0] >= min[0] && b.min[1] <= max[1] && b.max[1] >= min[1] && b.min[2] <= max[2] && b.max[2] >= min[2])
      .map((b) => b.id)
      .sort();
    assert.deepEqual(fast, brute);
  }
  assert.deepEqual(new Set(w.boxesNow().map((b) => b.id)).size, playground.boxes.length);
});

test('cloning the world: stepping the clone leaves the original unchanged', () => {
  const w = new OpenWorld(playground);
  w.beginTurn(w.planTurn('g_turn', 1)!);
  for (let i = 0; i < 20; i++) w.step(DT);
  const snap = JSON.stringify([w.timeMs, w.groupTransform('g_turn'), w.groupTransform('g_lift'), [...w.collected]]);
  const c = w.clone();
  for (let i = 0; i < 300; i++) c.step(DT);
  c.collect('k1');
  assert.equal(JSON.stringify([w.timeMs, w.groupTransform('g_turn'), w.groupTransform('g_lift'), [...w.collected]]), snap);
  assert.equal(w.isTurning('g_turn'), true);
  assert.equal(c.isTurning('g_turn'), false);
  assert.equal(c.groupIndex('g_turn'), 1);
});

test('a rider is refused when the carried body would pass through a box the platform itself misses; a bystander when the platform sweeps them', () => {
  const level = mkLevel({
    boxes: [box('ground', [-300, -3, -300], [300, -1, 300]), box('plat', [-3, -1, -3], [3, 0, 3], { group: 'g' }), box('beam', [-0.5, 1, -2.5], [0.5, 2, -1.5])],
    groups: [{ id: 'g', kind: 'turn', pivot: [0, -0.5, 0], axis: 'y', states: [0, 1, 2, 3], initial: 0, durationMs: 1000 }],
    handles: [{ id: 'h', at: [1, 1.2, 2.5], controls: 'g' }],
  });
  const rider = new Sim(level, [2, 0, 0]);
  rider.settle();
  assert.equal(rider.p.groundBox, 'plat');
  const ev = refused(rider.step({ turn: 1 }));
  assert.equal(ev.length, 1);
  assert.equal(ev[0].reason, 'player');
  assert.deepEqual(ev[0].blockedBy, ['beam']);
  assert.equal(rider.p.mode, 'move');
  // the other way round, the body swings away from the beam
  const back = new Sim(level, [2, 0, 0]);
  back.settle();
  assert.equal(refused(back.step({ turn: -1 })).length, 0, 'a quarter turn the other way: z grows, the beam is at -2');
  assert.equal(back.p.mode, 'ride');
  // someone standing off the platform, where its corners sweep, is refused too
  const by = new Sim(level, [1, -1, 4.5]);
  by.settle();
  assert.equal(by.p.groundBox, 'ground');
  const rb = refused(by.step({ turn: 1 }));
  assert.equal(rb.length, 1);
  assert.equal(rb[0].reason, 'player');
  assert.deepEqual(rb[0].blockedBy, ['plat']);
});
