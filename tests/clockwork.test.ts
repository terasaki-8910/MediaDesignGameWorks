// The clockwork's time on the prototype stage (src/stages/proto.json, section p_clock): the clock's schedule, the groups that turn
// together at one tick (and what that does to a player at each cell), the return from a fall, and the words of a hint.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { CompiledStage } from '../src/core/compile.ts';
import { nextMove, remainingActions, solveSection } from '../src/core/solver.ts';
import type { PuzzleState, StageFile, WaitAction } from '../src/core/types.ts';
import { CUE_LEAD, Clockwork, MIN_MOVE, clockSpec, motionEase, respawnCell, returnFade, returnTimes, standingPlace } from '../src/game/clockwork.ts';
import { railsWhileMoving, walkWhileMoving } from '../src/game/movement.ts';

const stage = JSON.parse(readFileSync('src/stages/proto.json', 'utf8')) as StageFile;
const cs = new CompiledStage(stage);
const s0 = cs.initialState();
const wait: WaitAction = { kind: 'wait', section: 'p_clock' };
const spec = clockSpec(cs, 'p_clock')!;
const ringFaces = (state: PuzzleState): PuzzleState => ({ ...state, g_kring: 3 }); // the ring on the starting platform faces the gap

// --- the schedule ----------------------------------------------------------------------------------------------------------------

test('a section\'s clock is its auto groups: one period, a rest and a motion, and no clock where there is no auto group', () => {
  assert.deepEqual(spec.groups, ['g_kferry', 'g_kplank']);
  assert.deepEqual([spec.period, spec.dwell, spec.move], [4, 2, 2], 'periodMs 4000, dwellMs 2000: it rests for 2 s and turns for 2 s');
  assert.equal(clockSpec(cs, 'p_threads'), null);
  assert.equal(clockSpec(cs, 'p_ferry'), null);
  // groups that rest for different times: the clock rests for the shortest; a rest as long as the period still turns
  const s = structuredClone(stage);
  const g = s.groups.find((x) => x.id === 'g_kplank')!;
  if (g.kind === 'states') g.auto = { periodMs: 4000, dwellMs: 1500 };
  assert.equal(clockSpec(new CompiledStage(s), 'p_clock')!.dwell, 1.5);
  if (g.kind === 'states') g.auto = { periodMs: 4000, dwellMs: 4000 };
  assert.equal(clockSpec(new CompiledStage(s), 'p_clock')!.dwell, 2, "a group that rests as long as the period leaves the other group's 2 s the shortest");
  const solo = structuredClone(stage);
  for (const x of solo.groups) if (x.kind === 'states' && x.id === 'g_kferry') x.auto = { periodMs: 3000, dwellMs: 3000 };
  for (const x of solo.groups) if (x.kind === 'states' && x.id === 'g_kplank') delete x.auto;
  assert.equal(clockSpec(new CompiledStage(solo), 'p_clock')!.move, MIN_MOVE, 'a stage that rests for its whole period still turns, for the least time');
});

const run = (clock: Clockwork, seconds: number, hold = false, dt = 1 / 60) => {
  const events = { begun: [] as number[], ended: [] as number[], cue: [] as number[] };
  let t = 0;
  for (let i = 0; t < seconds - 1e-9; i++) {
    const step = Math.min(dt, seconds - t);
    const ev = clock.step(step, hold);
    t += step;
    if (ev.begun) events.begun.push(t);
    if (ev.ended) events.ended.push(t);
    if (ev.cue) events.cue.push(t);
  }
  return events;
};

test('the clock rests for dwellMs, turns for the rest of the period, and ticks every periodMs of game time', () => {
  const clock = new Clockwork(spec);
  const ev = run(clock, 12.0001);
  const near = (xs: number[], want: number[]) => {
    assert.equal(xs.length, want.length, `${xs.length} events (${xs.map((x) => x.toFixed(3)).join(', ')})`);
    xs.forEach((x, i) => assert.ok(Math.abs(x - want[i]) < 0.02, `${x} is ${want[i]}`));
  };
  near(ev.begun, [2, 6, 10]);
  near(ev.ended, [4, 8, 12]);
  assert.equal(clock.cycles, 3);
  assert.equal(clock.phase, 'dwell');
  // the same whatever the frame rate: one long frame, or many short ones
  const coarse = new Clockwork(spec);
  const big = run(coarse, 12.0001, false, 0.25);
  assert.equal(big.ended.length, 3);
  assert.equal(coarse.cycles, 3);
  // a step longer than a whole cycle goes through all of it (a rest, a motion, the next rest begun)
  const jump = new Clockwork(spec);
  const ev2 = jump.step(5, false);
  assert.deepEqual([ev2.begun, ev2.ended], [true, true]);
  assert.equal(jump.cycles, 1);
  assert.ok(Math.abs(jump.t - 1) < 1e-9, 'one second into the next rest');
});

test('the arc drains over the rest and is empty through the motion; progress runs 0 to 1 over the motion', () => {
  const clock = new Clockwork(spec);
  assert.deepEqual([clock.fill, clock.dwellLeft, clock.progress], [1, 2, 0], 'full when a rest begins');
  clock.step(0.5, false);
  assert.ok(Math.abs(clock.fill - 0.75) < 1e-9 && Math.abs(clock.dwellLeft - 1.5) < 1e-9);
  clock.step(1.5, false); // (a hair short of the end of the rest: the motion has not begun)
  assert.ok(clock.fill <= 1e-9);
  clock.step(0.0001, false);
  assert.equal(clock.moving, true);
  assert.equal(clock.fill, 0);
  clock.step(1, false);
  assert.ok(Math.abs(clock.progress - 0.5) < 0.01, `half way (${clock.progress})`);
  assert.equal(clock.dwellLeft, 0);
  clock.step(1.01, false);
  assert.equal(clock.moving, false);
  assert.equal(clock.progress, 0);
  assert.ok(clock.fill > 0.9, 'and the arc is full again');
});

test('the cue sounds once a cycle, a short beat before the motion', () => {
  const clock = new Clockwork(spec);
  const ev = run(clock, 8.0001);
  assert.equal(ev.cue.length, 2);
  assert.ok(Math.abs(ev.cue[0] - (2 - CUE_LEAD)) < 0.03, `the first cue at ${ev.cue[0]}`);
  assert.ok(Math.abs(ev.cue[1] - (6 - CUE_LEAD)) < 0.03, `the second at ${ev.cue[1]}`);
  // a clock that is put 1.8 s into its rest gives its cue at once, and not again before the next rest
  const late = new Clockwork(spec);
  late.setRest(0.1);
  assert.equal(late.step(0.01, false).cue, false);
  const set = new Clockwork(spec);
  set.setRest(1.8);
  assert.equal(set.step(0.01, false).cue, false, 'it was cued when it was set');
  // a rest shorter than the lead cues straight away
  const quick = new Clockwork({ ...spec, dwell: 0.2, move: 1, period: 1.2 });
  assert.equal(quick.step(0.001, false).cue, true);
});

test('a motion that is due waits while the player is part of an action, with the arc empty, and goes the moment it may', () => {
  const clock = new Clockwork(spec);
  run(clock, 2.5, true);
  assert.equal(clock.moving, false, 'held: no motion under a swing, a turn or a return');
  assert.equal(clock.phase, 'held');
  assert.equal(clock.fill, 0);
  assert.equal(clock.t, 2, 'the time spent waiting is not owed');
  const ev = clock.step(1 / 60, false);
  assert.equal(ev.begun, true, 'it turns on the first step it is allowed');
  assert.equal(clock.phase, 'move');
  // holding during a motion changes nothing: only a motion that is due is put off
  const going = new Clockwork(spec);
  going.step(2.5, false);
  going.step(1, true);
  assert.ok(Math.abs(going.t - 3.5) < 1e-9);
  // and it holds again at the next rest
  run(going, 3, true);
  assert.equal(going.phase, 'held');
  assert.equal(going.cycles, 1);
});

test('a reset starts a fresh rest, and setRest puts the clock inside one (and no further)', () => {
  const clock = new Clockwork(spec);
  run(clock, 3);
  assert.equal(clock.moving, true);
  clock.reset();
  assert.deepEqual([clock.t, clock.moving, clock.held], [0, false, false]);
  clock.setRest(1.2);
  assert.ok(Math.abs(clock.dwellLeft - 0.8) < 1e-9);
  clock.setRest(99);
  assert.equal(clock.t, 2, 'clamped to the end of the rest');
  assert.equal(clock.moving, false);
});

// --- the tick: every auto group of the section turns together --------------------------------------------------------------------

test('one tick turns every auto group of the section at once, a quarter of a turn about its own axis', () => {
  const motions = cs.motionsOf(s0, wait);
  assert.deepEqual(motions.map((m) => [m.group, m.axis, m.quarters]), [['g_kferry', 'y', 1], ['g_kplank', 'x', 2]]);
  const next = cs.apply(s0, wait);
  assert.deepEqual([next.g_kferry, next.g_kplank], [1, 1]);
  assert.equal(next.g_kring, 0, 'a group on no clock stays');
  const back = cs.motionsOf(next, wait);
  assert.deepEqual(back.map((m) => [m.group, m.quarters]), [['g_kferry', -1], ['g_kplank', 2]], 'and the same groups turn back at the tick after');
  assert.deepEqual(cs.apply(next, wait), s0);
  assert.deepEqual(cs.motionsOf(s0, { kind: 'wait', section: 'p_ferry' }), [], 'a section without a clock has no tick to turn');
});

test('the groups of a tick follow one ease, each through its own angle, and it starts and stops softly', () => {
  assert.deepEqual([motionEase(0), motionEase(1), motionEase(0.5)], [0, 1, 0.5]);
  assert.deepEqual([motionEase(-1), motionEase(2)], [0, 1], 'clamped');
  let last = 0;
  for (let k = 0.01; k <= 1; k += 0.01) {
    const e = motionEase(k);
    assert.ok(e >= last, 'it never runs back');
    last = e;
  }
  assert.ok(motionEase(0.05) < 0.01 && motionEase(0.95) > 0.99, 'slow at the ends');
  // the angle each group of the tick has turned at a moment: the ferry a quarter, the plank half a turn, both at the same fraction
  const quarters = cs.motionsOf(s0, wait).map((m) => m.quarters);
  assert.deepEqual(quarters, [1, 2]);
  const at = (k: number) => quarters.map((q) => (q * 90 * motionEase(k)).toFixed(1));
  assert.deepEqual(at(0.5), ['45.0', '90.0'], 'half way: the ferry has turned 45 degrees and the plank 90, at once');
  assert.deepEqual(at(1), ['90.0', '180.0']);
});

test('the thread to the ferry holds in the rest of the state where the ring faces the gap, and in no other', () => {
  const link = (state: PuzzleState) => cs.walkMap(state).links.filter((l) => l.a === 'k_t1' || l.b === 'k_t1' || l.a === 'k_t2' || l.b === 'k_t2');
  assert.equal(link(s0).length, 0, 'the ring on the starting platform faces north: no thread yet');
  const open = ringFaces(s0);
  assert.deepEqual(link(open).map((l) => [l.from, l.to]), [['15,3,0', '21,3,0']]);
  assert.equal(link(cs.apply(open, wait)).length, 0, 'with the ferry across, its ring has turned away');
  assert.equal(link(cs.apply(cs.apply(open, wait), wait)).length, 1, 'and it is back at the tick after');
});

test('what a tick does to a player: carried on the ferry, left on the banks, tipped off the plank', () => {
  const at = (state: PuzzleState, cell: string) => cs.waitOutcome(state, cell, 'p_clock');
  // the ferry's south end is where the thread lands: the tick carries them to the far side
  assert.deepEqual(at(s0, '21,3,0'), { ok: true, cell: '22,3,-1', ride: true });
  // the platforms stay
  assert.deepEqual(at(s0, '15,3,0'), { ok: true, cell: '15,3,0', ride: false });
  assert.deepEqual(at(s0, '25,3,-1'), { ok: true, cell: '25,3,-1', ride: false });
  // the plank turns over: whoever is on it has no floor (validator rule C3, on purpose)
  const o = at(s0, '26,3,-1');
  assert.equal(o.ok, false);
  assert.ok(!o.ok && o.blockedBy.includes('player') && o.blockedBy.length === 1, 'blocked for the player alone: nothing else is in the way');
  assert.equal(cs.sweepBlockers(s0, wait).length, 0, 'the clock never jams on this stage');
  // and the ferry carries them back at the next tick
  assert.deepEqual(at(cs.apply(s0, wait), '22,3,-1'), { ok: true, cell: '21,3,0', ride: true });
});

test('walking while the clock turns: the ferry and the plank are not ground, the platforms are, and the thread to the ferry is not there', () => {
  const state = ringFaces(s0);
  const before = cs.walkMap(state);
  const region = [...before.tiles.keys()].filter((k) => before.region.get(k) === before.region.get('15,3,0'));
  const wm = walkWhileMoving(cs, state, wait, region);
  assert.ok(region.includes('21,3,0'), 'the ferry is in the player\'s region through the thread');
  for (const k of ['21,3,0', '21,3,-1', '21,3,-2']) assert.equal(wm.tiles.has(k), false, `${k}, a tile of the ferry, is not walkable while it turns`);
  for (const k of ['13,3,0', '14,3,0', '15,3,0']) assert.ok(wm.tiles.has(k), `${k}, the starting platform, is`);
  assert.equal(wm.links.length, 0, 'a thread that ends on a turning group is not there to swing along');
  // the platform beyond, in its own region, is walked on all the same where the plank is in the way (it is the player's region that counts)
  const far = walkWhileMoving(cs, state, wait, [...before.tiles.keys()].filter((k) => before.region.get(k) === before.region.get('24,3,-1')));
  assert.ok(far.tiles.has('23,3,-1') && far.tiles.has('25,3,-1'), 'the far platform');
  assert.equal(far.tiles.has('26,3,-1'), false, 'but not the plank that is turning over');
  const rails = railsWhileMoving(cs, state, wait);
  for (const k of ['13,3,0', '23,3,-1', '27,3,-1']) assert.ok(rails.tiles.has(k), `${k} keeps its walls`);
  assert.equal(rails.tiles.has('26,3,-1'), false);
  assert.equal(rails.tiles.get('15,3,0')!.open.E, false, 'and the edge toward the turning ferry has one');
});

test('the prototype\'s clockwork section: one action, waits, one thread, one ride, and no dead end', () => {
  const r = solveSection(cs, 'p_clock', { withFirstMoves: true });
  assert.equal(r.optimal, 1);
  assert.deepEqual([r.waits, r.links, r.rides, r.deadEnds], [2, 1, 1, 0]);
  assert.deepEqual(r.moves.map((m) => m.key), ['h_kring:step-1', 'wait', 'wait']);
  assert.ok(r.moves[1].ride, 'the first wait is spent on the ferry');
  assert.deepEqual(r.firstMoves.map((f) => [f.key, f.penalty]).sort(), [['h_kring:step+1', 2], ['h_kring:step-1', 0], ['wait', 0]]);
  // after the swing, from the ferry's end, the rest is two waits and no action
  assert.equal(remainingActions(cs, 'p_clock', ringFaces(s0), '21,3,0'), 0);
});

// --- the return -------------------------------------------------------------------------------------------------------------------

test('a player tipped off comes back to the last cell they stood on that no group moves', () => {
  assert.equal(respawnCell(cs, s0, '25,3,-1', '15,3,0'), '25,3,-1', 'the far platform, where they waited for the plank');
  assert.equal(respawnCell(cs, s0, '15,3,0', '15,3,0'), '15,3,0');
  // the puzzle is not touched: the cell is looked for in the state as it is (the plank is over by now)
  const over = cs.apply(s0, wait);
  assert.equal(respawnCell(cs, over, '25,3,-1', '15,3,0'), '25,3,-1');
});

test('with no last solid cell, or one that is no longer ground, they come back to the start; failing that, the nearest ground that stays', () => {
  assert.equal(respawnCell(cs, s0, '', '15,3,0'), '15,3,0', 'nothing stood on yet');
  assert.equal(respawnCell(cs, s0, '21,3,0', '15,3,0'), '15,3,0', 'a cell of a group is no place to come back to');
  assert.equal(respawnCell(cs, s0, '99,3,99', '15,3,0'), '15,3,0', 'a cell that is not ground');
  // a start that is not ground either: the nearest cell of a module that never moves
  assert.equal(respawnCell(cs, s0, '99,3,99', '99,3,98'), '29,3,-1', 'the nearest cell that stays, to a far corner of the map');
  // a state with no static ground at all has no place
  const bare = structuredClone(stage);
  for (const m of bare.modules) if (m.type === 'tile' || m.type === 'deco') m.group = 'g_kplank';
  assert.equal(respawnCell(new CompiledStage(bare), s0, '15,3,0', '15,3,0'), null);
});

test('the return: about 0.4 s of fall, a fade to dark, a moment of dark, and the screen coming back; reduceMotion has no fall', () => {
  const t = returnTimes(false);
  assert.equal(t.fall, 0.4);
  assert.deepEqual(returnFade(t, 0), { dark: 0, part: 'fall' });
  assert.equal(returnFade(t, 0.39).dark, 0);
  assert.equal(returnFade(t, 0.4 + t.out / 2).part, 'out');
  assert.ok(Math.abs(returnFade(t, 0.4 + t.out / 2).dark - 0.5) < 1e-9, 'half way through the fade out');
  assert.deepEqual(returnFade(t, 0.4 + t.out + 0.01), { dark: 1, part: 'hold' });
  const back = returnFade(t, 0.4 + t.out + t.hold + t.back / 2);
  assert.equal(back.part, 'back');
  assert.ok(Math.abs(back.dark - 0.5) < 1e-9);
  assert.deepEqual(returnFade(t, 5), { dark: 0, part: 'done' });
  const calm = returnTimes(true);
  assert.equal(calm.fall, 0);
  assert.equal(returnFade(calm, 0.001).part, 'out', 'the screen darkens where they stand');
  // the dark never leaves 0..1 and rises, holds, falls
  let last = 0;
  let peak = 0;
  for (let x = 0; x < 2; x += 0.01) {
    const { dark } = returnFade(t, x);
    assert.ok(dark >= 0 && dark <= 1);
    peak = Math.max(peak, dark);
    last = dark;
  }
  assert.equal(peak, 1);
  assert.equal(last, 0);
});

// --- hints ------------------------------------------------------------------------------------------------------------------------

test('a hint says where to stand when the player is not within reach of the handle, and not when they are', () => {
  const m1 = nextMove(cs, 'p_threads', s0, '-17,3,6')!; // from the starting platform, the ring's handle is out of reach
  assert.equal(m1.key, 'h_ring:step-1');
  assert.equal(standingPlace(cs, s0, m1, '-17,3,6'), '中ほどの足場の上');
  assert.equal(standingPlace(cs, s0, m1, '-10,3,6'), '', 'standing in reach: nothing to add');
  assert.equal(standingPlace(cs, s0, m1, m1.at), '');
  // the bridge's handle is used from a stepping stone: 浮き石の上
  const m2 = nextMove(cs, 'p_threads', { ...s0, g_ring: 3 }, '-9,3,6')!;
  assert.equal(m2.key, 'h_bridge:step+1');
  assert.equal(standingPlace(cs, { ...s0, g_ring: 3 }, m2, '-9,3,6'), '浮き石の上');
  // a plan whose first move is a wait on the ferry says so (the group's label names the place)
  const w = nextMove(cs, 'p_clock', ringFaces(s0), '15,3,0')!;
  assert.equal(w.key, 'wait');
  assert.equal(standingPlace(cs, ringFaces(s0), w, '15,3,0'), '時計仕掛けの渡し板の上');
  assert.equal(standingPlace(cs, ringFaces(s0), w, '21,3,0'), '', 'already on it');
});

test('a cell with no name to give gets no words', () => {
  const m = nextMove(cs, 'p_clock', s0, '15,3,0')!; // the first step of the section: the handle is in reach where the player starts
  assert.equal(standingPlace(cs, s0, m, '15,3,0'), '');
  const far = structuredClone(stage);
  for (const x of far.modules) delete x.label;
  const bare = new CompiledStage(far);
  const m1 = nextMove(bare, 'p_threads', s0, '-17,3,6')!;
  assert.equal(standingPlace(bare, s0, m1, '-17,3,6'), '', 'no label on the module, none on a group');
});
