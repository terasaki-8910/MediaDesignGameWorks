// NW, the fold workshop: every fold is needed. Each gate is proved closed without its fold by a jump sweep with the real controller
// (run-ups, coyote delays, holding into the far face or letting go, three run-up phases) and by a bot that tries to climb the obstacle;
// and proved open with its fold (a control, so a sweep that finds nothing means something).
import assert from 'node:assert/strict';
import { test } from 'node:test';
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
const BEYOND_D = (id: string): boolean => id === 'nw_pe' || id === 'nw_t' || id.startsWith('nw_t_s') || id === 'nw_l1' || /^nw_(b[123]|p|l2|st_.*|tower|arm)$/.test(id);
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
  const reach = (id: string): boolean => /^nw_(l1|b[123]|p|l2|st_.*|tower)$/.test(id);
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

test('S closed: no jump sweep from L2 reaches the stair or the tower top; a climb attempt at the shutter gets no higher than a jump', (t) => {
  const l2 = box('nw_l2');
  const top = l2.max[1];
  const beyond = (id: string): boolean => id.startsWith('nw_st_') || id === 'nw_tower';
  const z0 = l2.max[2] - 0.6; // the run-up: from L2's south part to its north edge (5 m deep)
  const starts: V3[] = [-95.7, -95, -94, -93.2, -92.4, -91.5, -90.8].map((x) => [x, top, z0] as V3);
  const s = sweep(area3, { starts, dirs: [[0, -1], [-0.4, -1], [0.4, -1], [-1, -1], [1, -1]], phases: [0, 0.05, 0.1], seconds: 4 });
  const hit = s.reaching(beyond);
  assert.equal(hit.length, 0, `a jump reached ${hit.slice(0, 2).map(describe).join('; ')}`);
  assert.ok(s.maxY <= top + APEX + 0.05 || s.maxY < top + 3, `the highest of the sweep: ${s.maxY}`);
  t.diagnostic(`S closed: ${s.trials} jumps from L2 (7 start points, 5 directions incl. diagonals round the slab's free end and the wall): none reaches the stair; the highest feet y ${s.maxY.toFixed(2)}`);
  // climb attempts at the slab (4.5 m) and at the wall beside it
  let maxY = -Infinity;
  let n = 0;
  for (const x of [-95.8, -94.8, -93.8, -92.2, -91.2])
    for (const sprint of [false, true])
      for (const hold of [0.15, 0.45])
        for (const firstAt of [0, 10, 25])
          for (const period of [24, 50]) {
            const r = climbAttempt(area3, [x, top, z0], [x > -93 ? -0.1 : 0, -1], { sprint, period, hold, firstAt, seconds: 5 });
            n++;
            maxY = Math.max(maxY, r.maxY);
            assert.ok(!r.stood.some(beyond), `the climb reached ${r.stood.join(', ')}`);
            assert.equal(r.mantles, 0, 'no mantle on a 4.5 m slab');
          }
  assert.ok(maxY <= top + APEX + 0.05, `the highest the bot got at S: ${maxY}`);
  t.diagnostic(`S climb: ${n} attempts, highest feet y ${maxY.toFixed(2)} (a jump to ${(top + APEX).toFixed(2)})`);
  // control: with S open the straight walk reaches the stair
  const open = posedWorld(area3, 'g_s', 1);
  const c = sweep(area3, { starts: [[-94.2, top, -76]], dirs: [[0, -1]], sprint: [false], delays: [0], holds: [true], world: open, seconds: 6 });
  assert.equal(c.reaching(beyond).length, 1, 'with S open the run reaches the stair');
});

// --- A -----------------------------------------------------------------------------------------------------------------------------------

test('A not ridden: no jump sweep from the pillar or the arm reaches L2', (t) => {
  const p = box('nw_p');
  const top = p.max[1];
  const l2 = box('nw_l2');
  const gap = p.min[2] - l2.max[2];
  assert.ok(gap >= 9, `a gap that needs a fold is at least 9 m: ${gap}`);
  const beyond = (id: string): boolean => id === 'nw_l2' || id.startsWith('nw_st_') || id === 'nw_tower';
  // from the pillar's south part (and along the arm, which lies east-west across its middle at 0.4 m above) to its north lip
  const starts: V3[] = [];
  for (const x of [-95.8, -94.5, -93.3, -92, -90.8]) starts.push([x, top, -59.7], [x, top, -60.1]);
  const s = sweep(area3, { starts, dirs: [[0, -1], [-0.3, -1], [0.3, -1], [-1, -1], [1, -1]], phases: [0, 0.05, 0.1], seconds: 5 });
  assert.equal(s.reaching(beyond).length, 0, `a jump reached ${s.reaching(beyond).slice(0, 2).map(describe).join('; ')}`);
  // from the arm's east end (it points east over the void at the start)
  const arm = box('nw_arm');
  const east = sweep(area3, { starts: [[arm.max[0] - 0.8, arm.max[1], -62], [arm.max[0] - 4, arm.max[1], -62]], dirs: [[1, 0], [0, -1], [-0.3, -1], [1, -1]], phases: [0, 0.05], seconds: 5 });
  assert.equal(east.reaching(beyond).length, 0, 'from the arm tip');
  t.diagnostic(`A not ridden: ${s.trials + east.trials} jumps from the pillar and the arm, 9.6 m from L2: none reaches it`);
  // control: ridden (state 1, the arm points north) the arm leads to L2: a plain walk
  const w = posedWorld(area3, 'g_a', 1);
  const c = sweep(area3, { starts: [[-93.3, arm.max[1], -63]], dirs: [[0, -1]], sprint: [false], delays: [0], holds: [true], world: w, seconds: 8 });
  assert.equal(c.reaching((id) => id === 'nw_l2').length, 1, 'with the arm north the walk reaches L2');
});

test('the arm turned north ends 0.2 m short of L2 and rests on the pillar', () => {
  const w = posedWorld(area3, 'g_a', 1);
  const arm = w.boxNow('nw_arm')!;
  const l2 = box('nw_l2');
  const gap = arm.min[2] - l2.max[2];
  assert.ok(gap > 0 && gap < 0.5, `arm to L2: ${gap} m`);
  assert.ok(Math.abs(arm.max[1] - 24.4) < 1e-9 && Math.abs(arm.min[1] - 24) < 1e-9, 'the arm rests on the pillar');
});

// --- no way round D: the lower levels lead back to the yard, never across ---------------------------------------------------------------

test('no way round D: nothing the yard side can stand on is within 9 m (or a climbable 3.4 m) of the far side', (t) => {
  // the near side: the yard, the bridge to it, the workshop floor and the steps up from it; the far side: P_E, T and L1 and beyond
  const near = ['nw_yard', 'nw_k1', 'nw_k2', 'nw_floor', 'nw_c1', 'nw_c2', 'nw_c3', 'nw_c4'].map(box);
  const far = ['nw_pe', 'nw_l1', 'nw_b1', 'nw_b2', 'nw_b3', 'nw_p', 'nw_l2', 'nw_t'].map(box);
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
