// A swing on a thread (src/game/swing.ts): a pendulum under gravity, a free flight and a skid that always end exactly on the
// middle of the far cell, and the chain that hands one swing over to the next at its touchdown.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { Vec3 } from '../src/core/math.ts';
import { Flight, SWING, chainOpen, pathAt, planSwing, type SwingPath } from '../src/game/swing.ts';

const near = (a: number, b: number, eps: number, what: string) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not within ${eps} of ${b}`);

/** Cell middles 4 cells apart (16 m) on level floors at y 12, and one 8 m (two levels) up, one 4 m down. */
const A: Vec3 = [2, 12, 26];
const LEVEL: Vec3 = [18, 12, 26];
const UP: Vec3 = [18, 20, 26];
const DOWN: Vec3 = [18, 8, 26];
const ENDS: readonly Vec3[] = [LEVEL, UP, DOWN, [10, 12, 26], [10, 20, 26], [34, 12, 26], [18, 16, 26], [2, 12, 42]];

const lowest = (p: SwingPath) => Math.min(...p.samples.map((s) => s.y));

test('a swing starts on the feet and ends exactly on the middle of the far cell, whatever the heights, the speed and reduceMotion', () => {
  for (const b of ENDS)
    for (const opts of [{}, { reduce: true }, { speed: 12 }, { speed: 12, reduce: true }, { leave: 3 }, { leave: 0.3, speed: 20 }]) {
      const f = new Flight(A, b, opts);
      assert.deepEqual(f.point(), [...A], `the start (${JSON.stringify(b)} ${JSON.stringify(opts)})`);
      f.advance(f.seconds + 1);
      assert.equal(f.done, true);
      assert.deepEqual(f.point(), [...b], `the end (${JSON.stringify(b)} ${JSON.stringify(opts)})`);
      const last = f.path.samples[f.path.samples.length - 1];
      assert.equal(last.v, 0, 'at rest');
    }
});

test('it is a pendulum: it falls below the floor over the gap, fastest at its low point, and the energy of the swing is kept', () => {
  for (const b of [LEVEL, DOWN, UP, [10, 12, 26] as Vec3, [34, 12, 26] as Vec3]) {
    const p = planSwing(A, b);
    assert.equal(p.pendulum, true, `a pendulum fits ${JSON.stringify(b)}`);
    const cells = p.run / 4;
    assert.ok(lowest(p) < A[1] - (cells >= 4 ? 1.5 : 0.4), `it dips under the floor it leaves (${lowest(p).toFixed(2)}, ${JSON.stringify(b)})`);
    const swing = p.samples.filter((s) => s.phase === 'swing');
    assert.ok(swing.length > 20, 'the pendulum takes a while');
    const e = swing.map((s) => s.v * s.v + 2 * SWING.gravity * s.y);
    for (const x of e) near(x, e[0], e[0] * 1e-3, 'v^2 + 2 g y along the pendulum');
    const low = swing.reduce((m, s) => (s.y < m.y ? s : m));
    const fast = swing.reduce((m, s) => (s.v > m.v ? s : m));
    near(fast.y, low.y, 0.05, 'the fastest point is the lowest');
    assert.ok(fast.v > swing[0].v * 1.08, `it speeds up on the way down (${swing[0].v.toFixed(1)} -> ${fast.v.toFixed(1)} m/s)`);
    const after = swing.slice(swing.indexOf(low));
    for (let i = 1; i < after.length; i++) assert.ok(after[i].v <= after[i - 1].v + 1e-9, 'and slows on the way up out of it');
  }
});

test('the thread lets go over the gap and the body flies free, a parabola under the same gravity, onto the far cell past its edge', () => {
  for (const b of [LEVEL, UP, DOWN]) {
    const p = planSwing(A, b);
    const fly = p.samples.filter((s) => s.phase === 'fly');
    assert.ok(fly.length > 10, 'a flight');
    assert.ok(p.releaseAt < p.touchAt && p.touchAt < p.seconds, 'released, touched down, then stopped');
    // the height over the flight's time: constant second difference, -g
    for (let i = 2; i < fly.length - 1; i++) {
      const dt = fly[i].t - fly[i - 1].t;
      const acc = (fly[i].y - 2 * fly[i - 1].y + fly[i - 2].y) / (dt * dt);
      near(acc, -SWING.gravity, 0.5, `gravity in the flight at ${i}`);
    }
    for (let i = 1; i < fly.length; i++) near(fly[i].vs, fly[0].vs, 1e-9, 'no pull along the ground in the air');
    const touch = fly[fly.length - 1];
    const run = p.run;
    assert.ok(touch.s > run - SWING.cellHalf && touch.s < run, `it touches down inside the far cell (${touch.s.toFixed(2)} of ${run})`);
    near(touch.y, b[1], 1e-9, 'on its floor');
  }
});

test('it never goes below the floor inside the cell it leaves or the cell it lands on', () => {
  for (const b of ENDS)
    for (const opts of [{}, { reduce: true }, { speed: 15 }]) {
      const p = planSwing(A, b, opts);
      const edge0 = SWING.cellHalf;
      const edge1 = p.run - SWING.cellHalf;
      for (const s of p.samples) {
        if (s.s <= edge0 - 1e-6) assert.ok(s.y >= A[1] - 1e-6, `in the first cell at ${s.s.toFixed(2)}: y ${s.y.toFixed(3)}`);
        if (s.s >= edge1 + 1e-6) assert.ok(s.y >= b[1] - 1e-6, `in the last cell at ${s.s.toFixed(2)}: y ${s.y.toFixed(3)} (${JSON.stringify(b)})`);
      }
    }
});

test('the path is continuous in time: no jump in where the body is from one sample to the next', () => {
  for (const b of ENDS) {
    const p = planSwing(A, b);
    for (let i = 1; i < p.samples.length; i++) {
      const a = p.samples[i - 1];
      const c = p.samples[i];
      assert.ok(c.t >= a.t, 'time runs on');
      const d = Math.hypot(c.s - a.s, c.y - a.y);
      assert.ok(d <= Math.max(a.v, c.v, 1) * (c.t - a.t) * 1.6 + 0.02, `a step of ${d.toFixed(3)} m in ${(c.t - a.t).toFixed(4)} s at ${i} (${JSON.stringify(b)})`);
    }
  }
});

test('a swing takes longer the further it goes, and reduceMotion makes it flatter and no slower', () => {
  const t = (b: Vec3, reduce = false) => planSwing(A, b, { reduce }).seconds;
  const t2 = t([10, 12, 26]);
  const t4 = t(LEVEL);
  const t8 = t([34, 12, 26]);
  assert.ok(t2 < t4 && t4 < t8, `${t2.toFixed(2)} < ${t4.toFixed(2)} < ${t8.toFixed(2)}`);
  assert.ok(t4 > 1 && t4 < 2, `four cells take a second or two (${t4.toFixed(2)} s): weight, not a snap`);
  for (const b of [LEVEL, DOWN, UP, [10, 12, 26] as Vec3]) {
    assert.ok(t(b, true) < t(b) * 1.1, `no slower with reduceMotion (${JSON.stringify(b)}: ${t(b, true).toFixed(2)} against ${t(b).toFixed(2)})`);
    assert.ok(lowest(planSwing(A, b, { reduce: true })) >= lowest(planSwing(A, b)) - 1e-9, 'and no deeper');
  }
  assert.ok(lowest(planSwing(A, LEVEL, { reduce: true })) > lowest(planSwing(A, LEVEL)) + 1, 'a level swing is much flatter');
});

test('Space chains only in the window; a chained swing hands over at its touchdown, and the next one leaves at that speed', () => {
  assert.equal(chainOpen(0.59), false);
  assert.equal(chainOpen(0.6), true);
  const f = new Flight(A, LEVEL);
  f.advance(f.seconds * 0.5);
  assert.equal(f.chain(), false, 'Space before the window does nothing');
  f.advance(f.seconds * 0.15);
  assert.equal(f.open, true);
  const where = f.point();
  assert.equal(f.chain(), true, 'Space in the window chains it');
  assert.deepEqual(f.point(), where, 'without moving the player');
  assert.equal(f.chain(), false, 'once');
  f.advance(10);
  assert.equal(f.done, true);
  near(f.t, f.path.touchAt, 1e-9, 'it hands over at the touchdown, not at the stop');
  assert.ok(f.carry > 4, `it goes on at speed (${f.carry.toFixed(1)} m/s)`);
  const at = f.point();
  near(at[1], LEVEL[1], 1e-9, 'on the far floor');
  const next = new Flight(at, [34, 12, 26], { speed: f.carry, leave: SWING.cellHalf + (LEVEL[0] - at[0]) });
  assert.ok(next.path.push >= f.carry - 1e-9, 'the next swing leaves at least as fast as the last one arrived');
  next.advance(100);
  assert.deepEqual(next.point(), [34, 12, 26], 'and still ends on its cell');
  // chained late in the skid, it hands over at once
  const late = new Flight(A, LEVEL);
  late.advance(late.path.touchAt + 0.05);
  assert.equal(late.chain(), true);
  assert.equal(late.done, true);
  // a swing that was not chained comes to rest on the middle
  const plain = new Flight(A, LEVEL);
  plain.advance(plain.path.touchAt + 1e-3);
  assert.equal(plain.done, false, 'still skidding after the touchdown');
  plain.advance(10);
  assert.deepEqual(plain.point(), [...LEVEL]);
});

test('any swing the rules allow (2 to 8 cells, up to 2 levels up or down, from anywhere in the cell, at any speed) lands exactly, with finite numbers', () => {
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  for (let i = 0; i < 300; i++) {
    const cells = 2 + Math.floor(rand() * 7);
    const rise = (Math.floor(rand() * 5) - 2) * 4;
    const dir = rand() < 0.5 ? [1, 0] : [0, 1];
    const b: Vec3 = [A[0] + dir[0] * cells * 4, A[1] + rise, A[2] + dir[1] * cells * 4];
    const leave = 0.1 + rand() * 3.9;
    const speed = rand() < 0.5 ? 0 : rand() * 30;
    const reduce = rand() < 0.2;
    const p = planSwing(A, b, { leave, speed, reduce });
    for (const s of p.samples) assert.ok(Number.isFinite(s.s) && Number.isFinite(s.y) && Number.isFinite(s.v), 'finite');
    const end = pathAt(p, p.seconds + 1);
    near(end.s, p.run, 1e-9, `${cells} cells, rise ${rise}: along`);
    near(end.y, b[1], 1e-9, 'up');
    assert.ok(p.seconds < 4, `not too long (${p.seconds.toFixed(2)} s for ${cells} cells, rise ${rise})`);
  }
});
