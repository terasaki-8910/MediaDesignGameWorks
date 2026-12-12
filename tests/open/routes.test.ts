// Bots drive the real controller along routes of the playground at 1/60 s with synthetic input.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRoute, type RouteStep } from '../../src/open/bot.ts';
import { playground } from '../../src/open/levels/playground.ts';
import type { OpenWorld } from '../../src/open/world.ts';
import { Sim, near } from './helpers.ts';

const liftDown = (w: OpenWorld): boolean => {
  const c = w.clockInfo('g_lift');
  return c.state === 0 && !c.moving && c.dwellLeftMs > 1500;
};
const liftUp = (w: OpenWorld): boolean => {
  const c = w.clockInfo('g_lift');
  return c.state === 1 && !c.moving;
};

/** From the spawn: sprint jump over 6 m, mantle, jump + mantle, drop, lower the drawbridge, cross, ride the lift, the keystone, the goal. */
function northCourse(withTurn: boolean): RouteStep[] {
  return [
    { kind: 'go', to: [0, 0, -3], sprint: true, tol: 0.4 }, // 0
    { kind: 'jump', toward: [0, 0, -15], sprint: true, coyote: 3 }, // 1: the 6 m gap to p1 needs a sprint, run off the lip
    { kind: 'go', to: [0, 1.4, -19], tol: 0.8, sprint: true }, // 2: w1 is 1.4 m high: mantle from the ground
    { kind: 'go', to: [0, 1.4, -21.5], tol: 0.3 }, // 3
    { kind: 'jump', toward: [0, 4.6, -25] }, // 4: w2 is 3.2 m higher: jump + mantle
    { kind: 'go', to: [0, -2, -33], sprint: true }, // 5: off its north edge, a 6.6 m drop across a 4 m gap to p3
    { kind: 'go', to: [3.2, -2, -35.2], tol: 0.4, stop: true }, // 6: the handle
    ...(withTurn ? ([{ kind: 'turn', dir: 1 }] as RouteStep[]) : []), // lower the drawbridge
    { kind: 'go', to: [0, -2, -37.5], tol: 0.5 }, // 7 (6 without the turn): the crossing begins
    { kind: 'go', to: [0, -2, -44], tol: 0.6 },
    { kind: 'go', to: [0, -2, -54.5] },
    { kind: 'go', to: [4.5, -2, -54.5], tol: 0.5 },
    { kind: 'waitFor', label: 'the lift is down', until: liftDown },
    { kind: 'go', to: [7.8, -2, -54.5], tol: 0.4, stop: true },
    { kind: 'waitFor', label: 'the lift is up', until: liftUp },
    { kind: 'go', to: [12, 10, -54] },
    { kind: 'go', to: [15, 10, -54] },
    { kind: 'expect', objective: 'k1' },
    { kind: 'go', to: [16.5, 10, -51], tol: 0.5 },
  ];
}

const swingAcross: RouteStep[] = [
  { kind: 'go', to: [-5, 0, 0], tol: 0.3, stop: true },
  { kind: 'swing', anchor: 'a_swing', toward: [-26, 0, 0], steer: 0.5, release: (_w, p) => p.feet[0] < -18 },
];

const zipUp: RouteStep[] = [
  { kind: 'go', to: [-24, 0, -2], tol: 0.4, stop: true },
  { kind: 'zip', anchor: 'a_zip' },
  { kind: 'go', to: [-28, 9, -11.5], tol: 0.4 },
  { kind: 'expect', objective: 'c1' },
];

test('route (a): the north course from the spawn reaches the keystone and the goal', (t) => {
  const r = runRoute(playground, northCourse(true), { maxSeconds: 120 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.failedAt, null);
  assert.ok(r.seconds <= 120);
  assert.ok(r.minY <= -2, `minY ${r.minY}`);
  assert.ok(r.maxY >= 10, `maxY ${r.maxY}`);
  assert.ok(r.collected.includes('k1'));
  assert.ok(r.events.some((e) => e.type === 'goal'));
  assert.equal(r.events.filter((e) => e.type === 'respawn').length, 0);
  assert.equal(r.events.filter((e) => e.type === 'mantle').length, 2, 'w1 from the ground, w2 from the air');
  assert.equal(r.events.filter((e) => e.type === 'turnStart').length, 1);
  assert.equal(r.events.filter((e) => e.type === 'turnEnd').length, 1);
  t.diagnostic(`north course: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(2)} to ${r.maxY.toFixed(2)}`);
});

test('route (b): the same route without the turn step does not collect the keystone within 120 s', () => {
  const steps = northCourse(false);
  const r = runRoute(playground, steps, { maxSeconds: 120 });
  assert.equal(r.ok, false);
  assert.ok(!r.collected.includes('k1'));
  // it must fail at the crossing, not for an unrelated early reason: the step that walks into the raised drawbridge
  assert.equal(r.failedAt, steps.findIndex((x) => x.kind === 'go' && x.to[2] === -44), r.reason);
  assert.match(r.reason, /timed out/, 'the raised bridge is a wall: the bot stands against it');
  assert.ok(r.seconds < 120);
  assert.equal(r.events.filter((e) => e.type === 'turnStart').length, 0);
});

test('route (c): a swing from p0 over the 14 m gap lands on s1', (t) => {
  const r = runRoute(playground, swingAcross, { maxSeconds: 30 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.player.groundBox, 's1');
  assert.ok(r.player.feet[0] <= -20.3 && r.player.feet[0] >= -26, `landed at x ${r.player.feet[0]}`);
  assert.equal(r.events.filter((e) => e.type === 'swingStart').length, 1);
  assert.equal(r.events.filter((e) => e.type === 'swingEnd').length, 1);
  t.diagnostic(`swing: landed at x ${r.player.feet[0].toFixed(2)} on s1 after ${r.seconds.toFixed(1)} s`);
  // the gap cannot be walked or jumped: the same route without the thread falls
  const jump = runRoute(playground, [{ kind: 'go', to: [-5.4, 0, 0], tol: 0.3 }, { kind: 'jump', toward: [-23, 0, 0], sprint: true }], { maxSeconds: 10 });
  assert.equal(jump.ok, false);
});

test('route (d): a zip from s1 to a_zip stands on the pillar and collects the crane', () => {
  const r = runRoute(playground, [...swingAcross, ...zipUp], { maxSeconds: 60 });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('c1'));
  assert.equal(r.player.groundBox, 'z1');
  assert.equal(r.player.feet[1], 9);
  assert.equal(r.maxY, 9);
  const zip = r.events.find((e) => e.type === 'zipEnd');
  assert.deepEqual(zip, { type: 'zipEnd', anchor: 'a_zip', how: 'mantle' });
});

test('a route that cannot work fails with the step and a reason instead of hanging', () => {
  const r = runRoute(playground, [{ kind: 'go', to: [100, 0, 0], timeout: 2 }], { maxSeconds: 30 });
  assert.equal(r.ok, false);
  assert.equal(r.failedAt, 0);
  assert.match(r.reason, /respawned|timed out/);
  const e = runRoute(playground, [{ kind: 'expect', objective: 'k1' }], { maxSeconds: 5 });
  assert.equal(e.ok, false);
  assert.match(e.reason, /k1 is not collected/);
  const slow = runRoute(playground, [{ kind: 'wait', seconds: 10 }], { maxSeconds: 3 });
  assert.equal(slow.ok, false);
  assert.match(slow.reason, /ran out of time/);
  const late = runRoute(playground, [{ kind: 'swing', anchor: 'a_zip', toward: [-26, 0, 0], release: () => true }], { maxSeconds: 5 });
  assert.equal(late.ok, false);
  assert.match(late.reason, /did not attach/);
});

test('the bot is deterministic: the same route gives the same frame count and path', () => {
  const a = runRoute(playground, northCourse(true), { maxSeconds: 120 });
  const b = runRoute(playground, northCourse(true), { maxSeconds: 120 });
  assert.equal(a.seconds, b.seconds);
  assert.deepEqual(a.events, b.events);
  assert.deepEqual(a.player.feet, b.player.feet);
});

// --- the gates of the north course ----------------------------------------------------------------------------------

interface Hop {
  /** The box the player stood on when the jump ended, or null. */
  box: string | null;
  fell: boolean;
  /** The ids of boxes stood on after the start, in order. */
  stood: string[];
  z: number;
}

/** Run straight north from `start`, press jump `delay` frames after the ground is lost, and follow the jump for `seconds`. */
function hop(start: [number, number, number], o: { sprint: boolean; delay: number; hold: boolean; seconds?: number }): Hop {
  const s = new Sim(playground, start);
  s.settle();
  let off = -1;
  let jumped = false;
  const stood: string[] = [];
  const frames = Math.round((o.seconds ?? 5) * 60);
  for (let i = 0; i < frames; i++) {
    const press = !jumped && off >= 0 && s.frame - off >= o.delay;
    // `hold`: keep pushing into the far face; otherwise let go of the stick once airborne (no mantle can start)
    s.step({ move: jumped && !o.hold ? [0, 0] : [0, -1], sprint: o.sprint, jumpPressed: press, jumpHeld: jumped || press });
    if (press) jumped = true;
    if (off < 0 && !s.p.grounded) off = s.frame;
    if (s.p.grounded && s.p.groundBox !== null && stood[stood.length - 1] !== s.p.groundBox) stood.push(s.p.groundBox);
    if (s.events.some((e) => e.type === 'respawn')) break;
  }
  return { box: s.p.groundBox, fell: s.events.some((e) => e.type === 'respawn'), stood, z: s.p.feet[2] };
}

test('the first gap is 6 m: a walking jump never reaches p1 (delays 0-6, straight, holding into the far face), a sprint jump does', (t) => {
  const p0 = playground.boxes.find((b) => b.id === 'p0')!;
  const p1 = playground.boxes.find((b) => b.id === 'p1')!;
  assert.ok(near(p0.min[2] - p1.max[2], 6, 1e-9), 'the gap between p0 and p1 is 6 m');
  const north = ['p1', 'w1', 'w2', 'p3'];
  const holding: string[] = [];
  const letGo: string[] = [];
  for (let delay = 0; delay <= 6; delay++)
    for (const hold of [true, false]) {
      // a run-up of 6 m: from z = 0 to p0's lip at z = -6
      const w = hop([0, 0, 0], { sprint: false, delay, hold });
      assert.equal(w.stood.some((b) => north.includes(b)), false, `walking, delay ${delay}, hold ${hold}: stood on ${w.stood.join(', ')}`);
      const r = hop([0, 0, 0], { sprint: true, delay, hold });
      if (r.stood.includes('p1')) (hold ? holding : letGo).push(String(delay));
    }
  assert.equal(holding.length, 7, `a sprint jump holding into the far face reaches p1 at every delay 0-6 (got ${holding.join(',')})`);
  t.diagnostic(`walking: never reaches p1 (0 of 14 trials); sprint reaches it for delays ${holding.join(',')} holding into the far face and ${letGo.join(',')} letting go of the stick`);
});

const NORTH_OF_P3 = ['b_bridge', 'p4', 'b_lift', 'p5'];

test("with the drawbridge raised, no jump from p3's north lip gets past the gap: the player falls and respawns, or stops at the wall", (t) => {
  let trials = 0;
  let falls = 0;
  let walls = 0;
  for (const sprint of [true, false])
    for (let delay = 0; delay <= 6; delay++)
      for (const hold of [true, false]) {
        // beside the raised deck the lip is open: the jump leaves p3 and falls (run-up 6 m: from z = -32 to the lip at -38)
        for (const x of [3.5, -3.5, 5.5]) {
          const r = hop([x, -2, -32], { sprint, delay, hold, seconds: 6 });
          trials++;
          assert.equal(r.stood.some((b) => NORTH_OF_P3.includes(b)), false, `x ${x} sprint ${sprint} delay ${delay} hold ${hold}: stood on ${r.stood.join(', ')}`);
          assert.equal(r.fell, true, `x ${x} sprint ${sprint} delay ${delay} hold ${hold}: the player falls and respawns`);
          falls++;
        }
        // straight into the raised deck: a wall 12 m high and 3 m wide right at the lip
        const w = hop([0, -2, -32], { sprint, delay, hold, seconds: 6 });
        trials++;
        assert.equal(w.stood.every((b) => b === 'p3'), true, `the wall: stood on ${w.stood.join(', ')}`);
        assert.equal(w.fell, false);
        assert.ok(w.z >= -38 + 0.35 - 1e-6, `stopped by the wall at z ${w.z}`);
        walls++;
      }
  t.diagnostic(`drawbridge raised: ${trials} trials (run-up 6 m, delays 0-6, with and without holding into the far face); ${falls} fell and respawned, ${walls} stopped at the wall, none got north`);
});

test('with the drawbridge lowered the deck carries the player across to p4', () => {
  const s = new Sim(playground, [3.2, -2, -35.2]);
  s.settle();
  s.step({ turn: 1 });
  s.run(115);
  assert.equal(s.world.groupIndex('g_bridge'), 1);
  const deck = s.world.boxNow('b_bridge')!;
  assert.ok(near(deck.min[2], -50, 1e-9) && near(deck.max[2], -38, 1e-9) && near(deck.max[1], -2, 1e-9), `the lowered deck: ${deck.min} ${deck.max}`);
  s.p.feet = [0, -2, -36];
  s.run(240, { move: [0, -1] });
  assert.equal(s.p.groundBox, 'p4');
  assert.equal(s.count('respawn'), 0);
});

test("a player standing on the lowered bridge who turns it back up is refused: the rider's end pose is invalid", () => {
  const s = new Sim(playground, [3.2, -2, -35.2]);
  s.settle();
  s.step({ turn: 1 });
  s.run(115);
  assert.equal(s.world.isTurning('g_bridge'), false);
  s.p.feet = [1, -2, -39];
  s.p.vel = [0, 0, 0];
  s.run(3);
  assert.equal(s.p.groundBox, 'b_bridge');
  const ev = s.step({ turn: -1 });
  const refused = ev.flatMap((e) => (e.type === 'refused' ? [e] : []));
  assert.equal(refused.length, 1);
  assert.equal(refused[0].reason, 'player');
  assert.ok(refused[0].blockedBy.includes('b_bridge'), 'the raised deck would be where the rider stands');
  assert.equal(s.p.mode, 'move');
  assert.equal(s.world.groupIndex('g_bridge'), 1, 'it stays down');
  // from p3 the same turn up is fine
  const p3 = new Sim(playground, [3.2, -2, -35.2]);
  p3.settle();
  p3.step({ turn: 1 });
  p3.run(115);
  p3.step({ turn: -1 });
  assert.equal(p3.p.mode, 'hold');
  p3.run(115);
  assert.equal(p3.world.groupIndex('g_bridge'), 0);
  assert.ok(near(p3.world.boxNow('b_bridge')!.max[1], 10, 1e-9), 'raised again');
});
