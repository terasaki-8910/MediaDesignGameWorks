// The movement numbers of the open world (docs/design/area3.md section 2), measured by driving the real controller at 1/60 s.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as P from '../../src/open/physics.ts';
import { rot } from '../../src/core/math.ts';
import { quarterMatrix } from '../../src/open/geom.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { DT, FLOOR, Sim, box, mkLevel, near } from './helpers.ts';

const flat = () => mkLevel({ boxes: [FLOOR] });

test('the constants are the numbers of the design', () => {
  assert.equal(P.PLAYER_W, 0.7);
  assert.equal(P.PLAYER_H, 1.8);
  assert.equal(P.CHEST_HEIGHT, 1.3);
  assert.equal(P.CENTRE_HEIGHT, 0.9);
  assert.equal(P.WALK_SPEED, 5);
  assert.equal(P.SPRINT_MULT, 1.6);
  assert.equal(P.SPRINT_SPEED, 8);
  assert.equal(P.GROUND_ACCEL, 60);
  assert.equal(P.GROUND_DECEL, 50);
  assert.equal(P.AIR_ACCEL, 18);
  assert.equal(P.AIR_DECAY, 2);
  assert.equal(P.JUMP_SPEED, 9);
  assert.equal(P.GRAVITY, 25);
  assert.equal(P.RELEASE_GRAVITY_MULT, 2.2);
  assert.equal(P.FALL_GRAVITY_MULT, 1.35);
  assert.equal(P.TERMINAL_SPEED, 35);
  assert.equal(P.COYOTE_TIME, 0.12);
  assert.equal(P.JUMP_BUFFER_TIME, 0.12);
  assert.equal(P.SUBSTEP_MAX_MOVE, 0.25);
  assert.equal(P.STEP_UP_HEIGHT, 0.5);
  assert.equal(P.MANTLE_MIN, 0.5);
  assert.equal(P.MANTLE_MAX_GROUND, 1.55);
  assert.equal(P.MANTLE_MAX_AIR, 2.0);
  assert.equal(P.MANTLE_TIME, 0.35);
  assert.equal(P.MANTLE_INSET, 0.45);
  assert.equal(P.RESPAWN_TIME, 0.6);
  assert.equal(P.SAFE_INTERVAL, 0.2);
  assert.equal(P.SAFE_INSET, 0.6);
  assert.equal(P.SWING_RANGE, 30);
  assert.equal(P.SWING_MIN_ROPE, 3);
  assert.equal(P.SWING_ROPE_SHRINK, 0.8);
  assert.equal(P.SWING_SHRINK_TIME, 0.3);
  assert.equal(P.SWING_LAUNCH_UP, 4.5);
  assert.equal(P.SWING_LAUNCH_TOWARDS, 3);
  assert.equal(P.SWING_ACCEL, 7);
  assert.equal(P.SWING_MAX_SPEED, 28);
  assert.equal(P.SWING_RELEASE_UP, 2);
  assert.equal(P.SWING_LOS_GRACE, 0.15);
  assert.equal(P.ZIP_BELOW_RING, 1.0);
  assert.equal(P.ZIP_ACCEL, 80);
  assert.equal(P.ZIP_SPEED, 24);
  assert.equal(P.ZIP_ARRIVE, 0.6);
  assert.equal(P.ZIP_PROBE, 0.9);
  assert.equal(P.ZIP_POP_UP, 7);
  assert.equal(P.ZIP_POP_FORWARD, 3);
  assert.equal(P.TURN_REACH, 4);
  assert.equal(P.OBJECTIVE_RADIUS, 1.3);
  // the ones that are details of the rules
  assert.equal(P.STEP_DOWN_HEIGHT, 0.5);
  assert.equal(P.MANTLE_REACH, 0.5);
  assert.equal(P.MANTLE_DOT, 0.6);
  assert.equal(P.MANTLE_RISE_SHARE, 0.6);
  assert.equal(P.CRUSH_PUSH, 1);
  assert.equal(P.RESPAWN_WAIT_MAX, 5);
  assert.equal(P.LAND_EVENT_MIN, 1.5);
  assert.equal(P.ZIP_LEDGE_BELOW, 0.5);
  assert.equal(P.ZIP_LEDGE_ABOVE, 1.6);
  assert.equal(P.RING_EXEMPT, 0.6);
  assert.equal(P.TURN_SAMPLE_DEG, 5);
  assert.equal(P.TURN_SHRINK, 0.05);
  assert.equal(P.PLAYER_HALF, 0.35);
});

test('the rotations are the right-hand quarter turns of src/core/math.ts', () => {
  for (const axis of ['x', 'y', 'z'] as const) for (let q = -5; q <= 5; q++) assert.deepEqual([...quarterMatrix(axis, q)], [...rot(axis, q)], `${axis} ${q}`);
});

test('walking: 5 m/s, 8 m/s with sprint, acceleration 60 and deceleration 50 m/s^2', (t) => {
  const s = new Sim(flat());
  s.settle();
  s.run(3, { move: [0, -1] });
  near(s.p.vel[2], -3, 1e-9) || assert.fail(`3 frames at 60 m/s^2 give 3 m/s, got ${s.p.vel[2]}`);
  s.run(60, { move: [0, -1] });
  assert.equal(s.p.vel[2], -5);
  s.run(60, { move: [0, -1], sprint: true });
  assert.equal(s.p.vel[2], -8);
  s.run(6, {}); // 6 frames x 50/60 = 5 m/s off
  near(s.p.vel[2], -3, 1e-9) || assert.fail(`deceleration: ${s.p.vel[2]}`);
  s.run(30, {});
  assert.equal(s.p.vel[2], 0);
  assert.equal(s.p.mode, 'move');
  t.diagnostic('walk 5.0, sprint 8.0 m/s measured; yaw faces the way it walks');
  s.run(10, { move: [1, 0] });
  near(s.p.yaw, -Math.PI / 2, 1e-9) || assert.fail(`yaw east = -pi/2, got ${s.p.yaw}`);
});

test('the player box is 0.7 m wide and deep and 1.8 m tall; a wall stops it exactly at its face', () => {
  const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [3, 0, -5], [4, 5, 5])] }), [0, 0, 0]);
  s.settle();
  s.run(120, { move: [1, 0] });
  assert.equal(s.p.feet[0], 3 - 0.35);
  const b = P.playerBox([1, 2, 3]);
  assert.deepEqual(b.min, [0.65, 2, 2.65]);
  assert.deepEqual(b.max, [1.35, 3.8, 3.35]);
});

test('a held jump peaks at 1.62 m, a jump released after 2 frames below 1 m', (t) => {
  const held = new Sim(flat());
  held.settle();
  let apex = 0;
  held.step({ jumpPressed: true, jumpHeld: true });
  for (let i = 0; i < 80; i++) {
    held.step({ jumpHeld: true });
    apex = Math.max(apex, held.p.feet[1]);
  }
  assert.ok(near(apex, 1.62, 0.03), `apex ${apex}`);
  t.diagnostic(`held-jump apex ${apex.toFixed(4)} m (design 1.62 +- 0.03)`);

  const cut = new Sim(flat());
  cut.settle();
  let low = 0;
  cut.step({ jumpPressed: true, jumpHeld: true });
  cut.step({ jumpHeld: true });
  for (let i = 0; i < 80; i++) {
    cut.step({ jumpHeld: false });
    low = Math.max(low, cut.p.feet[1]);
  }
  assert.ok(low < 1.0, `released after 2 frames peaked at ${low}`);
  t.diagnostic(`jump released after 2 frames peaks at ${low.toFixed(4)} m (design: below 1.0)`);
});

test('a sprint jump to the same height covers 5.2-5.6 m, a walking jump 3.2-3.6 m', (t) => {
  const dist = (sprint: boolean) => {
    const s = new Sim(flat());
    s.settle();
    s.run(40, { move: [0, -1], sprint });
    const z0 = s.p.feet[2];
    s.step({ move: [0, -1], sprint, jumpPressed: true, jumpHeld: true });
    for (let i = 0; i < 100; i++) if (s.step({ move: [0, -1], sprint, jumpHeld: true }).some((e) => e.type === 'land')) break;
    return z0 - s.p.feet[2];
  };
  const sprint = dist(true);
  const walk = dist(false);
  assert.ok(sprint >= 5.2 && sprint <= 5.6, `sprint jump ${sprint}`);
  assert.ok(walk >= 3.2 && walk <= 3.6, `walking jump ${walk}`);
  t.diagnostic(`sprint jump ${sprint.toFixed(3)} m (5.2-5.6), walking jump ${walk.toFixed(3)} m (3.2-3.6)`);
});

test('falling: gravity x1.35 down to a terminal speed of 35 m/s, and a thin floor is never tunnelled', () => {
  const s = new Sim(mkLevel({ boxes: [box('thin', [-5, 0, -5], [5, 0.05, 5])] }), [0, 400, 0]);
  let fastest = 0;
  let landed = -1;
  for (let i = 0; i < 2000; i++) {
    const ev = s.step();
    fastest = Math.max(fastest, -s.p.vel[1]);
    if (ev.some((e) => e.type === 'land')) {
      landed = i;
      break;
    }
  }
  assert.ok(landed > 0, 'landed on the thin floor');
  assert.equal(fastest, 35);
  assert.equal(s.p.feet[1], 0.05);
  assert.ok(s.p.grounded);
});

test('a ceiling stops a jump: upward speed is zeroed', () => {
  const s = new Sim(mkLevel({ boxes: [FLOOR, box('roof', [-3, 2.2, -3], [3, 3, 3])] }));
  s.settle();
  s.step({ jumpPressed: true, jumpHeld: true });
  let hit = false;
  for (let i = 0; i < 20; i++) {
    s.step({ jumpHeld: true });
    if (s.p.feet[1] === 2.2 - 1.8) {
      hit = true;
      assert.equal(s.p.vel[1], 0);
      break;
    }
  }
  assert.ok(hit, 'the head touched the roof');
});

test('air control: 18 m/s^2 towards the move; speed above the maximum is kept and decays at 2 m/s^2', () => {
  const s = new Sim(flat(), [0, 20, 0]);
  s.p.vel = [0, 0, 0];
  s.step({ move: [1, 0] });
  near(s.p.vel[0], 0.3, 1e-9) || assert.fail(`one air frame: ${s.p.vel[0]}`);
  s.p.vel = [20, 0, 0]; // as after a swing
  s.step({ move: [0, 0] });
  near(Math.hypot(s.p.vel[0], s.p.vel[2]), 20 - 2 * DT, 1e-9) || assert.fail(`no input: ${s.p.vel[0]}`);
  s.p.vel = [20, 0, 0];
  s.step({ move: [-1, 0] }); // pushing back is not a brake
  assert.ok(s.p.vel[0] > 19.9, `steering against the swing speed: ${s.p.vel[0]}`);
  s.p.vel = [20, 0, 0];
  s.step({ move: [0, -1] }); // steering sideways turns it without cutting it
  near(Math.hypot(s.p.vel[0], s.p.vel[2]), 20 - 2 * DT, 1e-9) || assert.fail(`sideways: ${s.p.vel}`);
  assert.ok(s.p.vel[2] < 0);
});

test('mantle from the ground: up to 1.55 m; 1.5 m climbs and 1.6 m does not', (t) => {
  const climb = (h: number) => {
    const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, h, -4])] }), [0, 0, -2]);
    s.settle();
    let done = -1;
    for (let i = 0; i < 200; i++) {
      s.step({ move: [0, -1] });
      if (s.count('mantle') > 0 && s.p.mode === 'move' && done < 0) done = i;
    }
    return { s, done };
  };
  const ok = climb(1.5);
  assert.ok(ok.done > 0, 'the 1.5 m wall was climbed');
  const t1 = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, 1.5, -4])] }), [0, 0, -2]);
  t1.settle();
  for (let i = 0; i < 200 && !(t1.count('mantle') > 0 && t1.p.mode === 'move'); i++) t1.step({ move: [0, -1] });
  assert.equal(t1.p.feet[1], 1.5, 'standing on top');
  assert.ok(t1.p.grounded);
  near(t1.p.feet[2], -4.45, 1e-9) || assert.fail(`0.45 m in from the edge: z ${t1.p.feet[2]}`);
  const bad = climb(1.6);
  assert.equal(bad.s.count('mantle'), 0, '1.6 m cannot be climbed from the ground');
  assert.equal(bad.s.count('jump'), 0);
  assert.equal(bad.s.p.feet[1], 0);
  t.diagnostic('ground mantle: 1.5 m yes, 1.55 m yes, 1.6 m no (limit 1.55)');
  assert.equal(climb(1.55).s.count('mantle'), 1);
});

test('a ledge further up the same face does not hide one within reach; a covered top is still not climbed into', () => {
  // a 1.4 m ledge sticking out 3 m from a face, with a second ledge 5.8 m higher on the same face (out of reach)
  const ledges = (upperBottom: number) => [
    FLOOR,
    box('face', [-3, 0, -12], [3, 20, -9]),
    box('low', [-3, 0, -9], [3, 1.4, -6]),
    box('high', [-3, upperBottom, -9], [3, upperBottom + 1, -6]),
  ];
  const run = (upperBottom: number) => {
    const s = new Sim(mkLevel({ boxes: ledges(upperBottom) }), [0, 0, -3]);
    s.settle();
    for (let i = 0; i < 200 && !(s.count('mantle') > 0 && s.p.mode === 'move'); i++) s.step({ move: [0, -1] });
    return s;
  };
  const free = run(6.2);
  assert.equal(free.count('mantle'), 1, 'the 1.4 m ledge is climbed although a higher one is within 8 m above');
  assert.equal(free.p.feet[1], 1.4);
  // the upper ledge so low that the body cannot stand on the lower one: no mantle into it
  const covered = run(2.6);
  assert.equal(covered.count('mantle'), 0, 'no room above the lower ledge, no mantle');
  assert.equal(covered.p.feet[1], 0);
});

test('the mantle takes 0.35 s, ignores the input meanwhile, and rises before it moves in', () => {
  const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, 1.2, -4])] }), [0, 0, -2]);
  s.settle();
  let started = -1;
  for (let i = 0; i < 100 && started < 0; i++) {
    s.step({ move: [0, -1] });
    if (s.p.mode === 'mantle') started = i;
  }
  assert.ok(started >= 0);
  const x0 = s.p.feet[0];
  const z0 = s.p.feet[2];
  let frames = 0;
  while (s.p.mode === 'mantle' && frames < 100) {
    s.step({ move: [1, 0], jumpPressed: true }); // input is ignored
    frames++;
    if (frames === 3) {
      assert.equal(s.p.feet[2], z0, 'rising first: no horizontal movement yet');
      assert.ok(s.p.feet[1] > 0);
    }
  }
  assert.ok(frames >= 20 && frames <= 22, `0.35 s = 21 frames, took ${frames}`);
  assert.equal(s.p.feet[0], x0);
  assert.equal(s.count('jump'), 0);
});

test('jump + mantle: up to 3.6 m; 3.5 m climbs and 3.8 m does not', (t) => {
  const go = (h: number) => {
    const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, h, -4])] }), [0, 0, -2]);
    s.settle();
    s.run(30, { move: [0, -1] });
    s.step({ move: [0, -1], jumpPressed: true, jumpHeld: true });
    let done = false;
    for (let i = 0; i < 80; i++) {
      s.step({ move: [0, -1], jumpHeld: true });
      if (s.count('mantle') > 0 && s.p.mode === 'move') {
        done = true;
        break;
      }
    }
    return { done, y: s.p.feet[1], grounded: s.p.grounded };
  };
  const ok = go(3.5);
  assert.ok(ok.done && ok.y === 3.5 && ok.grounded, `3.5 m: ${JSON.stringify(ok)}`);
  assert.equal(go(3.8).done, false);
  t.diagnostic(`jump + mantle: 3.5 ${go(3.5).done}, 3.6 ${go(3.6).done}, 3.7 ${go(3.7).done}, 3.8 ${go(3.8).done} (limit about 1.62 + 2.0)`);
});

test('step-up: a 0.5 m step is walked up, a 0.6 m one is not (input 70 degrees off the face, so no mantle)', () => {
  const walk = (h: number, ceiling = false) => {
    const boxes = [FLOOR, box('wall', [-30, 0, -6], [30, h, -4])];
    if (ceiling) boxes.push(box('roof', [-30, h + 0.9, -9], [30, h + 1.5, 0]));
    const s = new Sim(mkLevel({ boxes }), [0, 0, -2]);
    s.settle();
    s.run(100, { move: [0.94, -0.342] });
    return s;
  };
  const a = walk(0.5);
  assert.equal(a.p.feet[1], 0.5);
  assert.ok(a.p.grounded);
  const b = walk(0.6);
  assert.equal(b.p.feet[1], 0);
  assert.equal(b.count('mantle'), 0);
  // straight into a 0.6 m step the mantle takes over; into a 0.5 m step it is just walked up
  const straight = (h: number) => {
    const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, h, -4])] }), [0, 0, -2]);
    s.settle();
    s.run(40, { move: [0, -1] });
    return s;
  };
  assert.equal(straight(0.5).count('mantle'), 0);
  assert.equal(straight(0.6).count('mantle'), 1);
  // a step with no room above it is not stepped onto, mantle or not
  const c = walk(0.4, true);
  assert.equal(c.p.feet[1], 0, 'a low ceiling over the step blocks the step-up');
});

test('coyote time: a jump 0.1 s after walking off an edge works, 0.15 s does not', () => {
  const level = mkLevel({ boxes: [box('ledge', [-5, -1, -10], [5, 0, 10])] });
  const walkOff = () => {
    const s = new Sim(level, [0, 0, 5]);
    s.settle();
    let off = -1;
    for (let i = 0; i < 400 && off < 0; i++) {
      s.step({ move: [0, -1] });
      if (!s.p.grounded) off = s.frame;
    }
    return { s, off };
  };
  const probe = walkOff();
  assert.ok(probe.off > 0, 'walked off the ledge');
  const jumpAfter = (n: number) => {
    const { s } = walkOff();
    for (let i = 1; i < n; i++) s.step({ move: [0, -1] });
    return s.step({ move: [0, -1], jumpPressed: true, jumpHeld: true }).some((e) => e.type === 'jump');
  };
  assert.equal(jumpAfter(6), true, '0.1 s');
  assert.equal(jumpAfter(9), false, '0.15 s');
  assert.equal(jumpAfter(7), true, '7 frames = 0.117 s is still inside 0.12 s');
  assert.equal(jumpAfter(8), false, '8 frames = 0.133 s is past 0.12 s');
});

test('a jump pressed 0.1 s before landing jumps on landing, 0.15 s before does not', () => {
  const fall = () => new Sim(flat(), [0, 3, 0]);
  const dry = fall();
  let land = -1;
  for (let i = 0; i < 200 && land < 0; i++) if (dry.step().some((e) => e.type === 'land')) land = i;
  assert.ok(land > 12, `lands at frame ${land}`);
  const pressedBefore = (n: number) => {
    const s = fall();
    for (let i = 0; i < land - n; i++) s.step();
    s.step({ jumpPressed: true, jumpHeld: true });
    for (let i = land - n + 1; i <= land + 1; i++) s.step({ jumpHeld: true });
    return s.count('jump');
  };
  assert.equal(pressedBefore(6), 1, '0.1 s');
  assert.equal(pressedBefore(9), 0, '0.15 s');
});

test('stairs down keep the player grounded (walking and sprinting)', () => {
  const boxes = [box('top', [-2, -8, 0], [2, 0, 6])];
  for (let k = 1; k <= 10; k++) boxes.push(box('t' + k, [-2, -8, -k], [2, -0.4 * k, -(k - 1)]));
  for (const sprint of [false, true]) {
    const s = new Sim(mkLevel({ boxes }), [0, 0, 3]);
    s.settle();
    let air = 0;
    let low = 0;
    for (let i = 0; i < 200; i++) {
      s.step({ move: [0, -1], sprint });
      if (s.p.feet[2] < -0.4 && s.p.feet[2] > -9.5) {
        low = Math.min(low, s.p.feet[1]);
        if (!s.p.grounded) air++;
      }
    }
    assert.equal(air, 0, `sprint ${sprint}: ungrounded frames on the stairs`);
    assert.ok(low <= -3.6, `went down the stairs: ${low}`);
  }
});

test('a drop of more than 0.5 m is a fall', () => {
  const s = new Sim(mkLevel({ boxes: [box('up', [-5, -1, -10], [5, 0, 10]), box('down', [-5, -2, -40], [5, -0.7, -10.5])] }), [0, 0, 5]);
  s.settle();
  let air = 0;
  for (let i = 0; i < 240; i++) {
    s.step({ move: [0, -1] });
    if (!s.p.grounded) air++;
  }
  assert.ok(air > 0, 'a 0.7 m drop is not snapped down');
});

test('cloning: stepping a clone leaves the original untouched', () => {
  const s = new Sim(mkLevel({ boxes: [FLOOR], groups: [{ id: 'c', kind: 'clock', offsets: [[0, 0, 0], [0, 5, 0]], initial: 0, periodMs: 2000, dwellMs: 500 }] }));
  s.settle();
  s.run(10, { move: [1, 0] });
  const before = JSON.stringify({ p: s.p, t: s.world.timeMs });
  const w2: OpenWorld = s.world.clone();
  const p2 = s.p.clone();
  for (let i = 0; i < 90; i++) P.stepPlayer(w2, p2, { ...P.idleInput(), move: [1, 0], jumpPressed: i % 20 === 0, jumpHeld: true }, DT);
  assert.equal(JSON.stringify({ p: s.p, t: s.world.timeMs }), before);
  assert.ok(p2.feet[0] > s.p.feet[0]);
  assert.ok(w2.timeMs > s.world.timeMs);
});

test('smoke: the numbers hold at other step sizes (1/90, 1/120, 1/144 s)', (t) => {
  for (const hz of [90, 120, 144]) {
    const dt = 1 / hz;
    const frames = (sec: number): number => Math.round(sec / dt);
    const make = (level = flat(), at?: [number, number, number]): Sim => {
      const s = new Sim(level, at);
      s.dt = dt;
      return s;
    };
    // apex
    const a = make();
    a.settle();
    a.step({ jumpPressed: true, jumpHeld: true });
    let apex = 0;
    for (let i = 0; i < frames(1.5); i++) {
      a.step({ jumpHeld: true });
      apex = Math.max(apex, a.p.feet[1]);
    }
    assert.ok(near(apex, 1.62, 0.04), `${hz} Hz: apex ${apex}`);
    // jump distances
    const dist = (sprint: boolean): number => {
      const s = make();
      s.settle();
      s.run(frames(0.7), { move: [0, -1], sprint });
      const z0 = s.p.feet[2];
      s.step({ move: [0, -1], sprint, jumpPressed: true, jumpHeld: true });
      for (let i = 0; i < frames(2); i++) if (s.step({ move: [0, -1], sprint, jumpHeld: true }).some((e) => e.type === 'land')) break;
      return z0 - s.p.feet[2];
    };
    const sp = dist(true);
    const wk = dist(false);
    assert.ok(sp > 5.1 && sp < 5.7, `${hz} Hz: sprint jump ${sp}`);
    assert.ok(wk > 3.1 && wk < 3.7, `${hz} Hz: walking jump ${wk}`);
    // mantles
    const climbs = (h: number, jump: boolean): boolean => {
      const s = make(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, h, -4])] }), [0, 0, -2]);
      s.settle();
      if (jump) {
        s.run(frames(0.5), { move: [0, -1] });
        s.step({ move: [0, -1], jumpPressed: true, jumpHeld: true });
      }
      for (let i = 0; i < frames(2); i++) {
        s.step({ move: [0, -1], jumpHeld: jump });
        if (s.count('mantle') > 0 && s.p.mode === 'move') return s.p.feet[1] === h;
      }
      return false;
    };
    assert.equal(climbs(1.5, false), true, `${hz} Hz: 1.5 m`);
    assert.equal(climbs(1.6, false), false, `${hz} Hz: 1.6 m`);
    assert.equal(climbs(3.5, true), true, `${hz} Hz: 3.5 m with a jump`);
    assert.equal(climbs(3.8, true), false, `${hz} Hz: 3.8 m with a jump`);
    t.diagnostic(`${hz} Hz: apex ${apex.toFixed(3)} m, sprint jump ${sp.toFixed(2)} m, walking jump ${wk.toFixed(2)} m, mantles 1.5 / 3.5 yes and 1.6 / 3.8 no`);
  }
});
