// NW, the fold workshop and its tower: every fold is needed. Each gate is proved closed without its fold by a jump sweep with the real controller
// (run-ups, coyote delays, holding into the far face or letting go, three run-up phases) and by a bot that tries to climb the obstacle;
// and proved open with its fold (a control, so a sweep that finds nothing means something). The tower's footprint (20 x 24 m) and the climb inside
// it (jump + mantle columns, a sprint gap on a narrow ledge) are checked at the end.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAP_SPRINT_DIRECT, GAP_WALK_MANTLE } from '../../src/open/envelope.ts';
import { JUMP_SPEED, GRAVITY } from '../../src/open/physics.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';
import { climbAttempt, describe, posedWorld, sweep } from './area3-helpers.ts';

const box = (id: string): BoxDef => {
  const b = area3.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
/** The highest a plain jump takes the feet: v^2 / 2g, 1.62 m. */
const APEX = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);
/** The boxes of the turntable's ring of platforms and everything beyond: reaching any of them means crossing the void. */
const BEYOND_D = (id: string): boolean => id === 'nw_pe' || id === 'nw_t' || id.startsWith('nw_t_s') || id === 'nw_l1' || /^nw_(b[123]|p|l2|base|kw_.*|kp_.*|arm|s)$/.test(id);
const PHASES = [0, 0.04, 0.09];

const yard = box('nw_yard');
const lip = yard.min[0]; // x = -52, where D is hinged

test('D: the gap from the yard to the landing is 12 m and the raised drawbridge is a 12 m wall', () => {
  const gap = yard.min[0] - box('nw_pe').max[0];
  assert.ok(gap >= 9, `a gap that needs a fold is at least 9 m: ${gap}`);
  assert.equal(gap, 12);
  const d = box('nw_d');
  assert.equal(d.max[1] - d.min[1], 12);
  // the lowered deck spans it exactly: pose D and look
  const w = posedWorld(area3, 'g_d', 1);
  const deck = w.boxNow('nw_d')!;
  assert.ok(Math.abs(deck.min[0] - box('nw_pe').max[0]) < 1e-9 && Math.abs(deck.max[0] - lip) < 1e-9, `the lowered deck spans x ${deck.min[0]}..${deck.max[0]}`);
  assert.ok(Math.abs(deck.max[1] - yard.max[1]) < 1e-9, 'flush with the yard');
});

test('D raised: no jump sweep from the yard edge reaches the turntable ring', (t) => {
  const run = 10;
  const starts: V3[] = [-53, -50, -47, -44, -42, -38, -35].map((z) => [lip + run, 6, z] as V3);
  const s = sweep(area3, { starts, dirs: [[-1, 0], [-1, 0.45], [-1, -0.45]], phases: PHASES, seconds: 4 });
  const hit = s.reaching(BEYOND_D);
  assert.equal(hit.length, 0, `a jump reached ${hit.slice(0, 3).map(describe).join('; ')}`);
  assert.ok(s.trials >= 1500, `${s.trials} trials`);
  // the sweep does jump: many trials left the yard and fell (the workshop floor catches them 6 m below, or they respawn)
  const stood = s.stoodOn();
  assert.ok(stood.has('nw_floor'), 'the falls are caught by the workshop floor');
  t.diagnostic(`D raised: ${s.trials} jumps (run-up 10 m, sprint and walk, delays 0-6, hold and let go, 3 phases, 3 directions, 7 start lines): none reaches the far side; they stood on ${[...stood].sort().join(', ')}`);
  // control: with D lowered the same straight run crosses
  const lowered = posedWorld(area3, 'g_d', 1);
  const c = sweep(area3, { starts: [[lip + run, 6, -44]], dirs: [[-1, 0]], sprint: [true], delays: [0], holds: [true], world: lowered });
  assert.ok(c.reaching((id) => id === 'nw_pe').length === 1, 'with D lowered the run reaches the landing');
});

test('D raised: a bot that jumps and mantles at the deck from the yard gets no higher than a jump', (t) => {
  let tries = 0;
  let maxY = -Infinity;
  const stoodAll = new Set<string>();
  for (const z of [-45.5, -44, -42.5])
    for (const sprint of [false, true])
      for (const hold of [0.15, 0.45])
        for (const period of [20, 36, 60])
          for (const firstAt of [0, 8, 16, 24, 40]) {
            const r = climbAttempt(area3, [lip + 6, 6, z], [-1, 0], { sprint, period, hold, firstAt, seconds: 6 });
            tries++;
            maxY = Math.max(maxY, r.maxY);
            for (const b of r.stood) stoodAll.add(b);
            assert.equal(r.mantles, 0, 'no mantle can start on a 12 m wall');
          }
  assert.ok(maxY <= 6 + APEX + 0.05, `the highest the bot got: ${maxY} (a jump: ${6 + APEX})`);
  assert.ok(!stoodAll.has('nw_d'), 'it never stands on the raised deck');
  t.diagnostic(`D climb: ${tries} attempts (walk and sprint, short and long holds, jumps every 0.33-1 s from 0-0.67 s): highest feet y ${maxY.toFixed(2)} (a jump to ${(6 + APEX).toFixed(2)})`);
  // control: the same bot gets onto the 1.2 m wall of the arrival (a jump clears it), and up a 2.5 m wall with a jump and a mantle
  const c = climbAttempt(area3, [-3.5, 8.8, 58.5], [-1, 0], { sprint: false, period: 40, hold: 0.3, firstAt: 0, seconds: 4 });
  assert.ok(c.stood.includes('tw_wall'), `the control gets onto the 1.2 m wall: ${c.stood.join(', ')}`);
  const m = climbAttempt(area3, [48, 10.5, 52], [1, 0], { sprint: false, period: 24, hold: 0.45, firstAt: 20, seconds: 6 });
  assert.ok(m.mantles >= 1 && m.stood.includes('se_r3'), `the control jumps and mantles up the 2.5 m wall of roof 3: ${m.stood.join(', ')} (${m.mantles} mantles)`);
});

// --- T -----------------------------------------------------------------------------------------------------------------------------------

test('T: turned to face the tower the stair top is a walk gap from L1; in its other poses L1 is 9 m or more away', () => {
  const t = area3.groups.find((g) => g.id === 'g_t');
  assert.ok(t && t.kind === 'turn' && t.states.length === 4, 'four states');
  const l1 = box('nw_l1');
  const top = (index: number): BoxDef | null => {
    const w = posedWorld(area3, 'g_t', index);
    const steps = [...w.boxesNow()].filter((b) => b.id.startsWith('nw_t_s'));
    const hi = steps.reduce((a, b) => (b.max[1] > a.max[1] ? b : a));
    return { id: hi.id, min: hi.min, max: hi.max };
  };
  /** The empty distance along x from the stair's top step to L1's east edge. */
  const gap = (b: BoxDef): number => b.min[0] - l1.max[0];
  const faceWest = top(2)!;
  assert.equal(faceWest.max[1], 12, 'the stair rises 6 m');
  assert.ok(gap(faceWest) <= 4.0 && gap(faceWest) >= 3, `the stair top to L1: ${gap(faceWest)} m (a walk gap)`);
  for (const i of [0, 1, 3]) {
    const b = top(i)!;
    assert.ok(gap(b) >= 9, `state ${i}: the stair top is ${gap(b)} m from L1`);
  }
  // the clearance round T: the corner sweep needs about 2.5 m (checkLevel's sweep rule proves it); the landing is 2.5 m from the deck
  assert.ok(Math.abs(box('nw_t').max[0] - box('nw_pe').min[0] + 2.5) < 1e-9, 'T is 2.5 m from the landing P_E');
});

test('T unturned (and turned a quarter either way): no jump sweep from the turntable reaches L1', (t) => {
  const l1 = box('nw_l1');
  const reach = (id: string): boolean => /^nw_(l1|b[123]|p|l2|base|kw_.*|kp_.*)$/.test(id);
  let trials = 0;
  const poses: [number, V3[], [number, number][]][] = [
    // state 0 (the start): high end east. The deck's whole width is a run-up along the north and south flanks; the low end of the stair is at the west edge.
    [0, [[-73.5, 6, -48], [-73.5, 6, -40], [-83.8, 6.4, -44], [-75, 6, -48.5], [-75, 6, -39.5]], [[-1, 0], [-1, 0.3], [-1, -0.3]]],
    // state 1 (high end north) and state 3 (high end south): the top step is 9.2 m from L1; run along the stair and off its top, or off the west side
    [1, [[-78.5, 12, -49.6], [-78.5, 10, -47], [-78.5, 7.2, -41], [-73.5, 6, -48], [-83.8, 6, -48.5]], [[-1, 0], [-1, -0.5], [-1, 0.5], [0, -1]]],
    [3, [[-78.5, 12, -38.4], [-78.5, 10, -41], [-78.5, 7.2, -47], [-73.5, 6, -40], [-83.8, 6, -39.5]], [[-1, 0], [-1, -0.5], [-1, 0.5], [0, 1]]],
  ];
  for (const [state, starts, dirs] of poses) {
    const w = posedWorld(area3, 'g_t', state);
    const s = sweep(area3, { starts, dirs, phases: [0, 0.07], world: w, seconds: 4 });
    trials += s.trials;
    const hit = s.reaching(reach);
    assert.equal(hit.length, 0, `T in state ${state}: a jump reached L1: ${hit.slice(0, 2).map(describe).join('; ')}`);
  }
  t.diagnostic(`T not facing the tower (states 0, 1, 3): ${trials} jumps from the deck and the stair, none reaches L1 (top ${l1.max[1]})`);
  // control: facing the tower (state 2), a walking jump from the stair's top crosses to L1 at every delay
  const w2 = posedWorld(area3, 'g_t', 2);
  const c = sweep(area3, { starts: [[-82.2, 11.2, -44]], dirs: [[-1, 0]], sprint: [false], holds: [true], delays: [0, 1, 2, 3, 4, 5, 6], world: w2 });
  assert.equal(c.reaching((id) => id === 'nw_l1').length, c.trials, `facing the tower every walking jump from the stair top reaches L1 (${c.trials} jumps)`);
});

test('T turned to face the tower: getting on and off is a short walking jump, at every delay (landing to T, T to L1, L1 back to the stair)', (t) => {
  const w = posedWorld(area3, 'g_t', 2);
  const onT = (id: string): boolean => id === 'nw_t' || id.startsWith('nw_t_s');
  // the landing P_E (top 6) to T's deck or stair foot across 2.5 m, from a 4-6 m run-up along the stair's line and along its flanks
  const on = sweep(area3, { starts: [[-64.5, 6, -44], [-64.5, 6, -47], [-66, 6, -41]], dirs: [[-1, 0]], sprint: [false], holds: [true], phases: [0, 0.04], world: w });
  const miss = on.results.filter((r) => !r.stood.some(onT));
  assert.equal(miss.length, 0, `${miss.length} of ${on.trials} jumps from the landing missed T: ${miss.slice(0, 2).map(describe).join('; ')}`);
  // T's stair top (12) to L1 (12) across 3.9 m: the stair itself is the run-up
  const off = sweep(area3, { starts: [[-78, 9.6, -44], [-80, 10.4, -44]], dirs: [[-1, 0]], sprint: [false], holds: [true], world: w, seconds: 5 });
  const missOff = off.results.filter((r) => !r.stood.includes('nw_l1'));
  assert.equal(missOff.length, 0, `${missOff.length} of ${off.trials} jumps from the stair missed L1: ${missOff.slice(0, 2).map(describe).join('; ')}`);
  // and back: L1's east edge to the stair top
  const back = sweep(area3, { starts: [[-93, 12, -44], [-91, 12, -44]], dirs: [[1, 0]], sprint: [false], holds: [true], world: w, seconds: 5 });
  const missBack = back.results.filter((r) => !r.stood.some(onT));
  assert.equal(missBack.length, 0, `${missBack.length} of ${back.trials} jumps from L1 missed the stair top: ${missBack.slice(0, 2).map(describe).join('; ')}`);
  t.diagnostic(`T facing the tower: ${on.trials + off.trials + back.trials} walking jumps (landing to T 2.5 m, stair top to L1 3.9 m, L1 to the stair 3.9 m), every coyote delay 0-6: all cross`);
});

// --- S -----------------------------------------------------------------------------------------------------------------------------------

/** Everything the door of S leads to: the keep's base, its walls (the wall-walk) and the columns of its courtyard. */
const BEYOND_S = (id: string): boolean => /^nw_(base|kw_.*|kp_.*)$/.test(id);

test('S closed: no jump sweep from L2 reaches the keep; a climb attempt at the shutter or the wall gets no higher than a jump', (t) => {
  const l2 = box('nw_l2');
  const top = l2.max[1];
  // L2 is 6 m wide (x) and 8.4 m deep (z); the keep's west wall (x -102.4) is on its east side, the door at z -59.6..-56.6, the arm lands at its south edge
  const starts: V3[] = [];
  for (const x of [-107.9, -106.5, -105, -103.6]) for (const z of [-64.2, -62, -60.4, -58.1, -57.2]) starts.push([x, top, z]);
  const s = sweep(area3, { starts, dirs: [[1, 0], [1, 0.35], [1, -0.35], [0.5, 1], [0.5, -1], [1, 1], [1, -1]], phases: [0, 0.05, 0.1], seconds: 4 });
  const hit = s.reaching(BEYOND_S);
  assert.equal(hit.length, 0, `a jump reached ${hit.slice(0, 2).map(describe).join('; ')}`);
  assert.ok(s.maxY <= top + APEX + 0.05 || s.maxY < top + 3, `the highest of the sweep: ${s.maxY}`);
  t.diagnostic(`S closed: ${s.trials} jumps from L2 (20 start points, 7 directions incl. diagonals along the door and the wall): none reaches the keep; the highest feet y ${s.maxY.toFixed(2)}`);
  // climb attempts at the slab (4.5 m, flush with the wall) and at the wall beside it, from the whole width of the terrace
  let maxY = -Infinity;
  let n = 0;
  for (const z of [-64.5, -62.5, -60.5, -59, -57.8, -57])
    for (const x of [-107.5, -105.5, -103.2])
      for (const sprint of [false, true])
        for (const hold of [0.15, 0.45])
          for (const firstAt of [0, 10, 25])
            for (const period of [24, 50]) {
              const r = climbAttempt(area3, [x, top, z], [1, 0], { sprint, period, hold, firstAt, seconds: 5 });
              n++;
              maxY = Math.max(maxY, r.maxY);
              assert.ok(!r.stood.some(BEYOND_S), `the climb reached ${r.stood.join(', ')}`);
              assert.equal(r.mantles, 0, 'no mantle on a 4.5 m slab or a 24 m wall');
            }
  assert.ok(maxY <= top + APEX + 0.05, `the highest the bot got at S: ${maxY}`);
  t.diagnostic(`S climb: ${n} attempts, highest feet y ${maxY.toFixed(2)} (a jump to ${(top + APEX).toFixed(2)})`);
  // control: with S open the straight walk through the door reaches the keep's base
  const open = posedWorld(area3, 'g_s', 1);
  const c = sweep(area3, { starts: [[-106, top, -57.5]], dirs: [[1, 0]], sprint: [false], delays: [0], holds: [true], world: open, seconds: 6 });
  assert.equal(c.reaching((id) => id === 'nw_base').length, 1, 'with S open the run reaches the courtyard');
});

test('S is a slab of 4.5 m across a 3 m door, with 0.3 m to swing in, and the wall above it is whole', () => {
  const s = box('nw_s');
  const lin = box('nw_kw_w_lin');
  assert.equal(s.max[1] - s.min[1], 4.5, 'a wall of 4 m or more');
  assert.equal(lin.min[1], s.max[1], 'the lintel sits on the slab');
  const wn = box('nw_kw_w_n');
  const ws = box('nw_kw_w_s');
  assert.equal(ws.min[2] - wn.max[2], 3, 'the door is 3 m wide');
  assert.ok(Math.abs(s.max[2] - s.min[2] - 2.7) < 1e-9, 'the slab is 2.7 m');
  assert.equal(s.min[0], wn.min[0], 'flush with the wall');
  // opened it lies over L2, along the wall, clear of the arm's landing (the arm lands at z -56.4, x -106.9..-103.9)
  const w = posedWorld(area3, 'g_s', 1);
  const o = w.boxNow('nw_s')!;
  assert.ok(o.min[2] >= wn.max[2] - 1e-9 && o.max[2] <= wn.max[2] + 0.7, `the open slab at z ${o.min[2]}..${o.max[2]}`);
  assert.ok(o.min[0] < s.min[0] - 2.6 && o.max[0] <= s.min[0] + 1e-9, `and reaches out over L2: x ${o.min[0]}..${o.max[0]}`);
});

// --- A -----------------------------------------------------------------------------------------------------------------------------------

test('A not ridden: no jump sweep from the pillar, the arm or the south band reaches L2 or the keep', (t) => {
  const p = box('nw_p');
  const top = p.max[1];
  const l2 = box('nw_l2');
  const gap = p.min[2] - l2.max[2];
  assert.ok(gap >= 9, `a gap that needs a fold is at least 9 m: ${gap}`);
  const beyond = (id: string): boolean => id === 'nw_l2' || BEYOND_S(id);
  // from the pillar's whole top (6 x 6 m) and along the arm, which lies east-west across it at 0.4 m above, to its north lip
  const starts: V3[] = [];
  for (const x of [-107.9, -106.5, -105.4, -104, -102.8]) starts.push([x, top, -46.4], [x, top, -45.6], [x, top, -41.8]);
  const s = sweep(area3, { starts, dirs: [[0, -1], [-0.3, -1], [0.3, -1], [-1, -1], [1, -1], [-1, -0.3]], phases: [0, 0.05, 0.1], seconds: 5 });
  assert.equal(s.reaching(beyond).length, 0, `a jump reached ${s.reaching(beyond).slice(0, 2).map(describe).join('; ')}`);
  // from along the arm, which points west over the void at the start
  const arm = box('nw_arm');
  const west = sweep(area3, {
    starts: [[arm.min[0] + 0.8, arm.max[1], -44], [arm.min[0] + 4, arm.max[1], -44], [arm.min[0] + 8, arm.max[1], -44], [-104.5, arm.max[1], -44]],
    dirs: [[-1, 0], [0, -1], [-0.3, -1], [1, -1], [0.3, -1]],
    phases: [0, 0.05],
    seconds: 5,
  });
  assert.equal(west.reaching(beyond).length, 0, 'from the arm');
  // the blocks, the south band and L1 cannot reach the keep's walls (24 m of wall above the band)
  const band: V3[] = [];
  for (const x of [-102, -101]) band.push([x, 21, -46.6]);
  for (const x of [-99, -97.5]) band.push([x, 18, -46.6], [x, 15, -46.6]);
  for (const x of [-95, -91, -89]) band.push([x, 12, -46.6]);
  const b = sweep(area3, { starts: band, dirs: [[0, -1], [0.3, -1], [-0.3, -1], [1, -1], [-1, -1]], phases: [0, 0.05], seconds: 4 });
  assert.equal(b.reaching(beyond).length, 0, 'the south band reaches nothing beyond');
  t.diagnostic(`A not ridden: ${s.trials + west.trials + b.trials} jumps from the pillar, the arm and the south band, 9.6 m from L2: none reaches it or the keep`);
  // control: ridden (state 1, the arm points north) the arm leads to L2: a plain walk
  const w = posedWorld(area3, 'g_a', 1);
  const c = sweep(area3, { starts: [[-105.4, arm.max[1], -44]], dirs: [[0, -1]], sprint: [false], delays: [0], holds: [true], world: w, seconds: 8 });
  assert.equal(c.reaching((id) => id === 'nw_l2').length, 1, 'with the arm north the walk reaches L2');
});

test('A turned north ends 0.2 m short of L2 and rests on the pillar; at rest it points west, outside the tower', () => {
  const w = posedWorld(area3, 'g_a', 1);
  const arm = w.boxNow('nw_arm')!;
  const l2 = box('nw_l2');
  const gap = arm.min[2] - l2.max[2];
  assert.ok(gap > 0 && gap < 0.5, `arm to L2: ${gap} m`);
  assert.ok(Math.abs(arm.max[1] - 24.4) < 1e-9 && Math.abs(arm.min[1] - 24) < 1e-9, 'the arm rests on the pillar');
  const rest = box('nw_arm');
  assert.ok(rest.min[0] < -108.4 && rest.max[0] <= box('nw_p').max[0], 'at rest it sticks out west over the void');
});

// --- no way round D: the lower levels lead back to the yard, never across ---------------------------------------------------------------

test('no way round D: nothing the yard side can stand on is within 9 m (or a climbable 3.4 m) of the far side', (t) => {
  // the near side: the yard, the bridge to it, the workshop floor and the steps up from it; the far side: P_E, T and L1 and beyond
  const near = ['nw_yard', 'nw_k1', 'nw_k2', 'nw_floor', 'nw_c1', 'nw_c2', 'nw_c3', 'nw_c4'].map(box);
  const far = ['nw_pe', 'nw_l1', 'nw_b1', 'nw_b2', 'nw_b3', 'nw_p', 'nw_l2', 'nw_t', 'nw_base'].map(box);
  /** The empty distance between two boxes' footprints on the ground plane. */
  const gap = (a: BoxDef, b: BoxDef): number => {
    const dx = Math.max(0, a.min[0] - b.max[0], b.min[0] - a.max[0]);
    const dz = Math.max(0, a.min[2] - b.max[2], b.min[2] - a.max[2]);
    return Math.hypot(dx, dz);
  };
  let tightest = Infinity;
  for (const a of near)
    for (const b of far) {
      const rise = b.max[1] - a.max[1];
      if (rise > 3.4) continue; // a wall the player cannot climb, even with a jump
      const g = gap(a, b);
      tightest = Math.min(tightest, g);
      assert.ok(g >= 9, `${a.id} (top ${a.max[1]}) is ${g.toFixed(1)} m from ${b.id} (top ${b.max[1]}), ${rise.toFixed(1)} m ${rise >= 0 ? 'above' : 'below'} it`);
    }
  t.diagnostic(`the tightest near-to-far gap among boxes within a climb of each other: ${tightest.toFixed(1)} m`);
  // and by jump sweeps from the steps and the workshop floor towards the landing and T
  const starts: V3[] = [[-50.5, 6, -37], [-49, 4.8, -32.5], [-49, 3.6, -29.5], [-49, 2.4, -26.5], [-49, 1.2, -23.5], [-58, 0, -40], [-62, 0, -36]];
  const s = sweep(area3, { starts, dirs: [[-1, 0], [-1, -0.4], [-1, 0.4]], phases: [0, 0.06], seconds: 4 });
  assert.equal(s.reaching(BEYOND_D).length, 0, `a jump reached ${s.reaching(BEYOND_D).slice(0, 2).map(describe).join('; ')}`);
});

// --- the tower: its footprint, and the climb inside the keep -------------------------------------------------------------------------------

test('the tower stands in a footprint of at most 20 x 24 m, and is a tower: 48 m high, not a wall', (t) => {
  // every box from L1 up (the arm at rest is the one thing that sticks out: a boom over the void)
  const ids = area3.boxes.filter((b) => /^nw_(l1|b[123]|p|l2|base|kw_.*|kp_.*|s)$/.test(b.id));
  assert.ok(ids.length >= 20, `${ids.length} boxes`);
  const x0 = Math.min(...ids.map((b) => b.min[0]));
  const x1 = Math.max(...ids.map((b) => b.max[0]));
  const z0 = Math.min(...ids.map((b) => b.min[2]));
  const z1 = Math.max(...ids.map((b) => b.max[2]));
  assert.ok(x1 - x0 <= 20 + 1e-9, `${x1 - x0} m in x`);
  assert.ok(z1 - z0 <= 24 + 1e-9, `${z1 - z0} m in z`);
  const top = Math.max(...ids.map((b) => b.max[1]));
  assert.equal(top, 48, 'the keep rises to 48');
  // the arm turned north and S open stay inside it too
  const wa = posedWorld(area3, 'g_a', 1).boxNow('nw_arm')!;
  assert.ok(wa.min[0] >= x0 && wa.max[0] <= x1 && wa.min[2] >= z0 && wa.max[2] <= z1, 'the arm turned north lies inside the footprint');
  const ws = posedWorld(area3, 'g_s', 1).boxNow('nw_s')!;
  assert.ok(ws.min[0] >= x0 && ws.max[2] <= z1, 'S open lies inside the footprint');
  t.diagnostic(`the tower: x ${x0}..${x1} (${(x1 - x0).toFixed(1)} m), z ${z0}..${z1} (${(z1 - z0).toFixed(1)} m), top ${top}; ${ids.length} boxes`);
});

/** The courtyard's chain of standable levels, from the floor to the wall-walk; each group is one level (kp_6 and the narrow ledge are flush). */
const KEEP_CHAIN: string[][] = [
  ['nw_base'], ['nw_kp_1'], ['nw_kp_2'], ['nw_kp_3'], ['nw_kp_4'], ['nw_kp_5'], ['nw_kp_6', 'nw_kp_n1'], ['nw_kp_n2'], ['nw_kp_8'],
  ['nw_kw_n', 'nw_kw_e', 'nw_kw_s', 'nw_kw_w_n', 'nw_kw_w_s', 'nw_kw_w_lin'],
];

test('the courtyard is a staircase of 3 m rises with no skip: from each level the first level a jump + mantle bot gets up to is the next one', (t) => {
  const open = posedWorld(area3, 'g_s', 1);
  const level = (id: string): number => KEEP_CHAIN.findIndex((g) => g.includes(id));
  let attempts = 0;
  let reachedNext = 0;
  for (let i = 0; i < KEEP_CHAIN.length - 1; i++) {
    // the rise to the next level is a jump + mantle of 3 m (the gap in between is a sprint jump at the same height)
    const here = box(KEEP_CHAIN[i][0]);
    const next = box(KEEP_CHAIN[i + 1][0]);
    const rise = next.max[1] - (i === 0 ? 24 : here.max[1]);
    assert.ok(Math.abs(rise - (KEEP_CHAIN[i][0] === 'nw_kp_6' ? 0 : 3)) < 1e-9, `${KEEP_CHAIN[i][0]} to ${KEEP_CHAIN[i + 1][0]}: ${rise}`);
    // starts on the tops of this level's boxes, a 3 x 3 grid in each (the floor: a grid over the courtyard)
    const starts: V3[] = [];
    for (const id of KEEP_CHAIN[i].filter((x) => /^nw_(base|kp_)/.test(x))) {
      const b = box(id);
      for (const fx of [0.2, 0.5, 0.8]) for (const fz of [0.2, 0.5, 0.8]) starts.push([b.min[0] + (b.max[0] - b.min[0]) * fx, b.max[1], b.min[2] + (b.max[2] - b.min[2]) * fz]);
    }
    if (i === 0) starts.splice(0, starts.length, ...[-99.5, -96, -93, -91.4].flatMap((x) => [-62, -58, -54, -50.2].map((z) => [x, 24, z] as V3)));
    for (const dir of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1]] as [number, number][])
      for (const st of starts)
        for (const sprint of [false, true])
          for (const hold of [0.15, 0.45])
            for (const firstAt of [0, 12]) {
              const r = climbAttempt(area3, st, dir, { sprint, period: 30, hold, firstAt, seconds: 4, world: open, until: (id) => level(id) > i });
              attempts++;
              for (const id of r.stood) assert.ok(level(id) <= i + 1, `from ${KEEP_CHAIN[i][0]} a climb reached ${id} (level ${level(id)}, two up) at (${st.map((v) => v.toFixed(1)).join(', ')}) dir ${dir}`);
              if (i + 1 < KEEP_CHAIN.length - 1) reachedNext += r.stood.some((id) => level(id) === i + 1) ? 1 : 0;
            }
  }
  assert.ok(reachedNext > 100, `many attempts do get up one level (${reachedNext}): the test is not vacuous`);
  t.diagnostic(`keep: ${attempts} climb attempts from each of the ${KEEP_CHAIN.length} levels (walk and sprint, short and long holds): none gets two levels up; ${reachedNext} get up one`);
});

test('the sprint gap on the narrow ledge: a sprinting jump holding into the far end crosses it at every delay; a walking one never does', (t) => {
  const open = posedWorld(area3, 'g_s', 1);
  const n1 = box('nw_kp_n1');
  const n2 = box('nw_kp_n2');
  const gap = n1.min[2] - n2.max[2];
  assert.equal(gap, 6, 'a 6 m gap at the same height');
  assert.ok(gap > GAP_WALK_MANTLE + 0.3 && gap < GAP_SPRINT_DIRECT - 0.3, `between the walk (${GAP_WALK_MANTLE}) and the sprint (${GAP_SPRINT_DIRECT}) reach, 0.3 m of margin each way`);
  assert.equal(n1.max[1], n2.max[1], 'level');
  assert.ok(n1.max[0] - n1.min[0] <= 1.8 + 1e-9, 'a narrow ledge: 1.8 m');
  // the run-up: from the column behind the ledge and along the ledge (up to 5.5 m)
  const starts: V3[] = [[-99.5, 42, -51.5], [-99.5, 42, -50.6], [-99.5, 42, -49.8]];
  const dirs: [number, number][] = [[0, -1]];
  const walk = sweep(area3, { starts, dirs, sprint: [false], phases: [0, 0.03, 0.06, 0.1], world: open, seconds: 4 });
  assert.equal(walk.reaching((id) => id === 'nw_kp_n2').length, 0, `a walking jump reached the far ledge: ${walk.reaching((id) => id === 'nw_kp_n2').slice(0, 2).map(describe).join('; ')}`);
  const run = sweep(area3, { starts, dirs, sprint: [true], holds: [true], phases: [0, 0.03, 0.06, 0.1], world: open, seconds: 4 });
  const miss = run.results.filter((r) => !r.stood.includes('nw_kp_n2'));
  assert.equal(miss.length, 0, `${miss.length} of ${run.trials} sprint jumps missed: ${miss.slice(0, 2).map(describe).join('; ')}`);
  // a miss falls into the courtyard: the floor, 18 m below, and the way up is the columns again
  assert.ok(walk.results.every((r) => r.stood.includes('nw_base') || r.stood.some((id) => id.startsWith('nw_kp_'))), 'a failed jump lands on the courtyard floor or a column');
  t.diagnostic(`narrow ledge: gap ${gap} m; walking reaches 0 of ${walk.trials}; sprinting and holding reaches ${run.trials} of ${run.trials}`);
});

test('the wall-walk: 3 m above the last column and 6 m or more above everything else in the courtyard; the keystone is at its east end', () => {
  const k = area3.objectives.find((o) => o.id === 'k_nw')!;
  const walk = box('nw_kw_n');
  assert.equal(walk.max[1], 48);
  assert.ok(k.at[1] - walk.max[1] === 2 && k.at[0] > -90 && k.at[0] < -88.4, `the keystone ${JSON.stringify(k.at)} stands 2 m above the wall-walk's east end`);
  assert.equal(box('nw_kp_8').max[1], 45);
  for (const id of ['nw_kp_6', 'nw_kp_n1', 'nw_kp_n2', 'nw_kp_5']) assert.ok(walk.max[1] - box(id).max[1] >= 6, `${id} is 6 m or more below the wall tops`);
});
