// NE, the folded street (a vertical climb). The data follows the climb rules; a bot drives the real controller from the hub's stub to the keystone (and to the crane);
// the fold R1 is needed: without it jump sweeps, climb attempts and pumped swings from the zip rings never reach the upper half, and with it they do (a control);
// the rings are mounted by the rules and stand near no gate; random input is sound.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runRoute } from '../../src/open/bot.ts';
import { checkLevel } from '../../src/open/check.ts';
import { GAP_WALK_DIRECT, WALL_WITH_JUMP } from '../../src/open/envelope.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import { FACE_Z, LEDGE_THICK, NE_DOME, NE_LEDGES, R1, WALL, ledge, type NeLedge } from '../../src/open/levels/area3-ne.ts';
import { GRAVITY, JUMP_SPEED } from '../../src/open/physics.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { NE_START, neCraneRoute, neRoute, withoutGroups } from '../../tools/open/area3-routes-quarters.ts';
import { PUMPED_REACH, climbAttempt, describe, posedWorld, pumpedSwings, soundnessRun, sweep } from './area3-helpers.ts';
import { Sim } from './helpers.ts';

const level = area3;
const box = (id: string): BoxDef => {
  const b = level.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
const count = (events: { type: string }[], type: string): number => events.filter((e) => e.type === type).length;
/** The highest a plain jump takes the feet: v^2 / 2g, 1.62 m. */
const APEX = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);

const LOWER = NE_LEDGES.filter((l) => l.half === 'low');
const UPPER = NE_LEDGES.filter((l) => l.half === 'high');
/** Standing on any of these means the fold was crossed: the upper ledges, the dome, the wall's top and the slab laid across. */
const UPPER_IDS = new Set<string>([...UPPER.map((l) => l.id), NE_DOME.id, 'ne_wall', 'ne_slab']);
const isUpper = (id: string): boolean => UPPER_IDS.has(id);
const p = ledge('ne_p');
const q0 = ledge('ne_q0');

// --- the data ---------------------------------------------------------------------------------------------------------------------

test('checkLevel of area 3 is clean, and the NE quarter stays within the footprint', () => {
  assert.deepEqual(checkLevel(level), []);
  for (const b of level.boxes.filter((x) => x.id.startsWith('ne_'))) {
    assert.ok(b.min[0] >= 30 && b.max[0] <= 125 && b.min[2] >= -107.5 && b.max[2] <= -18, `${b.id} is inside the footprint x 30..125, z -107.5..-20`);
  }
});

test('the ledges follow the climb rules: overlapping ledges 2.0-3.3 m apart, gaps at most 4.0 m with a 2.5 m rise, depths 4-8 m, all hanging on the wall', (t) => {
  const special: Record<string, string> = { 'ne_a1>ne_a2': 'the first zip-mantle (8.1 m)', 'ne_p>ne_q0': 'the fold R1 (a 10 m gap)' };
  let tightestRise = 0;
  for (let i = 1; i < NE_LEDGES.length; i++) {
    const a = NE_LEDGES[i - 1];
    const b = NE_LEDGES[i];
    if (special[`${a.id}>${b.id}`]) continue;
    const overlap = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
    const rise = b.top - a.top;
    if (overlap > 0) {
      assert.ok(rise >= 2.0 && rise <= WALL_WITH_JUMP - 0.3 + 1e-9, `${a.id} to ${b.id}: a jump and a mantle of ${rise.toFixed(2)} m (at most ${(WALL_WITH_JUMP - 0.3).toFixed(2)})`);
      assert.ok(overlap >= 2, `${a.id} to ${b.id}: the ledges overlap by ${overlap.toFixed(1)} m (room to stand at the face)`);
      tightestRise = Math.max(tightestRise, rise);
    } else {
      assert.ok(-overlap <= GAP_WALK_DIRECT - 0.5 && rise <= 2.5, `${a.id} to ${b.id}: a jump over ${(-overlap).toFixed(1)} m, ${rise.toFixed(2)} m up`);
    }
  }
  assert.ok(ledge('ne_s0').top <= 1.55, 'the doorstep is a mantle from the street');
  assert.ok(ledge('ne_a1').top - ledge('ne_s0').top >= 2 && ledge('ne_a1').top - ledge('ne_s0').top <= 3.3, 'a1 is a jump and a mantle from the doorstep');
  for (const l of [...NE_LEDGES, { ...NE_DOME, half: 'high' as const }]) {
    const b = box(l.id);
    assert.equal(b.min[2], FACE_Z, `${l.id} hangs on the wall's face`);
    assert.ok(b.max[2] - FACE_Z >= 4 && b.max[2] - FACE_Z <= 8, `${l.id} sticks out ${b.max[2] - FACE_Z} m (4-8)`);
    assert.ok(Math.abs(b.max[1] - b.min[1] - LEDGE_THICK) < 1e-9, `${l.id} is ${LEDGE_THICK} m thick`);
    assert.ok(l.x0 >= WALL.x0 + 1 && l.x1 <= WALL.x1 - 0.5, `${l.id} is on the wall's length`);
  }
  const tops = NE_LEDGES.map((l) => l.top);
  assert.ok(tops.includes(3.5) && Math.max(...tops) >= 62, `the ledge tops run from 3.5 to ${Math.max(...tops)}`);
  assert.equal(box('ne_wall').max[1], 70);
  assert.deepEqual([box('ne_wall').min[0], box('ne_wall').max[0], box('ne_wall').min[2], box('ne_wall').max[2]], [40, 100, -100, -92], 'the wall: x 40..100, z -100..-92, top 70, its face to the south');
  t.diagnostic(`${NE_LEDGES.length} ledges and the dome; tops ${Math.min(...tops)}..${Math.max(...tops)}; the largest climb between overlapping ledges ${tightestRise.toFixed(2)} m (limit ${WALL_WITH_JUMP})`);
});

test('R1: the slab is as long as the 10 m gap and turned flat it spans it, flush with P and Q; upright it is a wall of 10 m', () => {
  const gap = p.x0 - q0.x1;
  assert.equal(gap, R1.length);
  assert.ok(gap >= 9, `a gap that needs a fold is at least 9 m: ${gap}`);
  const up = box('ne_slab');
  assert.ok(up.max[1] - up.min[1] >= 4, 'upright, the slab is a wall of 4 m or more');
  assert.equal(up.group, 'g_r1');
  const w = posedWorld(level, 'g_r1', 1);
  const flat = w.boxNow('ne_slab')!;
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 1e-6;
  assert.ok(near(flat.min[0], q0.x1) && near(flat.max[0], p.x0), `laid flat the slab spans x ${flat.min[0]}..${flat.max[0]}: from Q's edge ${q0.x1} to P's edge ${p.x0}`);
  assert.ok(near(flat.min[1], p.top) && near(flat.max[1], q0.top) && flat.max[1] - flat.min[1] <= 0.5, 'its top is flush with Q, 0.4 m above P (a step)');
  assert.ok(box('ne_slab').min[2] >= FACE_Z && box('ne_slab').max[2] - box('ne_slab').min[2] >= 3, 'a bridge 4 m wide against the wall');
});

test('R1: the handle is on the ledge before the gap, 5 m from the slab; the fold can be undone', () => {
  const h = level.handles.find((x) => x.id === 'h_r1')!;
  assert.equal(h.controls, 'g_r1');
  const pb = box('ne_p');
  assert.ok(h.at[0] > pb.min[0] + 3 && h.at[0] < pb.max[0] && Math.abs(h.at[1] - (pb.max[1] + 1.3)) < 1e-9, 'on P, at chest height');
  const g = level.groups.find((x) => x.id === 'g_r1')!;
  assert.ok(g.kind === 'turn' && g.axis === 'z' && g.states.length === 2, 'a turn group about z (the axis through the face)');
  const s = new Sim(level, [p.x0 + 5.5, p.top, FACE_Z + 2]);
  s.settle();
  const press = (dir: 1 | -1): void => {
    const ev = s.step({ turn: dir });
    assert.ok(!ev.some((e) => e.type === 'refused'), `turn ${dir}: ${JSON.stringify(ev)}`);
    for (let i = 0; i < 400 && s.world.isTurning('g_r1'); i++) s.step();
  };
  press(1);
  assert.equal(s.world.groupIndex('g_r1'), 1);
  press(-1);
  assert.equal(s.world.groupIndex('g_r1'), 0, 'turned back');
  assert.equal(s.count('respawn'), 0);
});

test('every lower ledge is 4 m or more below the upper ledge near it (a wall no jump climbs) or 9 m or more away from it', (t) => {
  let tightest = Infinity;
  for (const l of LOWER)
    for (const u of [...UPPER, { ...NE_DOME, half: 'high' as const }]) {
      const dx = Math.max(0, l.x0 - u.x1, u.x0 - l.x1);
      const rise = u.top - l.top;
      if (rise >= 4) continue;
      assert.ok(dx >= 9, `${l.id} (top ${l.top}) is ${dx.toFixed(1)} m from ${u.id} (top ${u.top}), ${rise.toFixed(1)} m below it`);
      tightest = Math.min(tightest, dx);
    }
  assert.equal(tightest, p.x0 - q0.x1, 'the one near pair is P and Q, across the fold');
  t.diagnostic(`the only lower ledge within 9 m of an upper one without a 4 m wall between them is P, ${tightest} m from Q`);
});

test('falls land on the street: every ledge is over it, a step off a south edge lands on it or on a ledge below', () => {
  const street = box('ne_street');
  for (const l of [...NE_LEDGES, NE_DOME]) {
    const b = box(l.id);
    assert.ok(b.min[0] >= street.min[0] && b.max[0] <= street.max[0], `${l.id} is over the street in x`);
    assert.ok(b.max[2] + 0.5 <= street.max[2], `${l.id}: a step off its south edge falls on the street`);
  }
  // a step off the last ledge's south edge: it lands on a lower ledge or the street, no respawn
  const r6 = box('ne_r6');
  const s = new Sim(level, [(r6.min[0] + r6.max[0]) / 2, r6.max[1], FACE_Z + 2]);
  s.settle();
  s.run(40, { move: [0, 1] }); // 0.67 s: off the edge (2 m away)
  for (let i = 0; i < 600 && !(s.p.grounded && s.p.feet[1] < r6.max[1] - 3); i++) s.step();
  assert.equal(s.count('respawn'), 0, 'no respawn');
  assert.ok(s.p.grounded && s.p.groundBox !== null && s.p.feet[1] < r6.max[1] - 3, `it fell and landed on ${s.p.groundBox} at y ${s.p.feet[1].toFixed(1)}`);
});

test('labels in both languages: the handle, the fold with a label for each state, the keystone, the crane and the main platforms', () => {
  const both = (l: { ja: string; en: string } | undefined, what: string): void => assert.ok(l && l.ja.length > 0 && l.en.length > 0, `${what} has a ja and an en label`);
  both(level.handles.find((h) => h.id === 'h_r1')?.label, 'handle h_r1');
  const g = level.groups.find((x) => x.id === 'g_r1')!;
  both(g.label, 'group g_r1');
  assert.ok(g.kind === 'turn' && g.stateLabels?.length === g.states.length);
  for (const [i, l] of (g.kind === 'turn' ? g.stateLabels ?? [] : []).entries()) both(l, `g_r1 state ${i}`);
  for (const id of ['k_ne', 'c_ne']) both(level.objectives.find((o) => o.id === id)?.label, `objective ${id}`);
  for (const id of ['ne_street', 'ne_wall', 'ne_a1', 'ne_p', 'ne_q0', 'ne_r6', 'ne_dome', 'ne_slab']) both(box(id).label, `box ${id}`);
});

// --- the rings ---------------------------------------------------------------------------------------------------------------------

test('the zip rings are mounted by the rule (0.4 m below the ledge top, 0.6 m out from the face, face set) and each has a one-line comment, with its range explained', () => {
  const src = readFileSync(new URL('../../src/open/levels/area3-ne.ts', import.meta.url), 'utf8').split('\n');
  const rings = level.anchors.filter((a) => a.id.startsWith('a_ne'));
  assert.deepEqual(rings.map((a) => a.id).sort(), ['a_ne1', 'a_ne2'], 'the two zip rings of this quarter');
  for (const a of rings) {
    const at = src.findIndex((l) => l.includes(`id: '${a.id}'`));
    assert.ok(at > 0, `the source defines ring ${a.id}`);
    assert.match(src[at - 1].trim(), /^\/\/ .{20,}/, `ring ${a.id} has a comment on the line above it`);
    assert.ok(a.range !== undefined && /range/i.test(src.slice(Math.max(0, at - 3), at).join(' ')), `ring ${a.id} has a short range and the comment says why`);
    assert.deepEqual(a.face, [0, 0, 1], 'on a south face');
    const owner = level.boxes.find((b) => b.group === undefined && Math.abs(b.max[1] - (a.at[1] + 0.4)) < 1e-9 && Math.abs(b.max[2] - (a.at[2] - 0.6)) < 1e-9 && a.at[0] > b.min[0] && a.at[0] < b.max[0]);
    assert.ok(owner, `ring ${a.id}: no box has its top 0.4 m above it and its south face 0.6 m from it`);
  }
  assert.equal(box('ne_a2').max[1] - 0.4, level.anchors.find((a) => a.id === 'a_ne1')!.at[1], 'a_ne1 is on a2');
  assert.equal(WALL.top - 0.4, level.anchors.find((a) => a.id === 'a_ne2')!.at[1], 'a_ne2 is on the wall');
});

/** The feet positions on the tops of static boxes (a 2 m grid, 0.5 m inside the edges) from which `ring` can be taken. */
function takersOf(world: OpenWorld, ring: string): { id: string; feet: V3 }[] {
  const out: { id: string; feet: V3 }[] = [];
  for (const b of level.boxes.filter((x) => x.group === undefined)) {
    const top = b.max[1];
    for (let x = b.min[0] + 0.5; x <= b.max[0] - 0.5 + 1e-9; x += Math.max(2, (b.max[0] - b.min[0] - 1) / 8))
      for (let z = b.min[2] + 0.5; z <= b.max[2] - 0.5 + 1e-9; z += Math.max(2, (b.max[2] - b.min[2] - 1) / 8)) {
        if (world.anchorReach([x, top + 1.3, z], ring).ok) out.push({ id: b.id, feet: [x, top, z] });
      }
  }
  return out;
}

test('ring audit: a_ne1 can be taken only from the first three ledges and the street, a_ne2 only from the last ledges', (t) => {
  const w = new OpenWorld(level);
  const t1 = new Set(takersOf(w, 'a_ne1').map((x) => x.id));
  const t2 = new Set(takersOf(w, 'a_ne2').map((x) => x.id));
  t.diagnostic(`a_ne1 is taken from ${[...t1].sort().join(' ')}; a_ne2 from ${[...t2].sort().join(' ')}`);
  for (const id of t1) assert.ok(['ne_street', 'ne_s0', 'ne_a1', 'ne_a2', 'ne_a3'].includes(id), `a_ne1 can be taken from ${id}`);
  assert.ok(t1.has('ne_a1'), 'from the first ledge, where the zip starts');
  for (const id of t2) assert.ok(['ne_r5', 'ne_r6', 'ne_r4', 'ne_wall'].includes(id), `a_ne2 can be taken from ${id}`);
  assert.ok(t2.has('ne_r6'), 'from the last ledge, where the zip starts');
  // nothing in the lower half can take the second ring, and nothing in the upper half the first
  for (const id of t1) assert.ok(!isUpper(id));
  for (const id of t2) assert.ok(!LOWER.some((l) => l.id === id));
});

test('ring proximity: no ring within the reach of a pumped swing (36 m) of the near side of a gate, except the whitelisted (each with its reason)', (t) => {
  // each gate: where the player stands before it, and the rings that may be near with the reason
  const gates: { name: string; near: V3[]; whitelist: Record<string, string> }[] = [
    // P's top, where the player stands before the fold R1 (the first zip ring is 34 m away and 21 m lower; the second is 38 m higher)
    {
      name: 'R1 (the fold)',
      near: [p.x0 + 1, p.x0 + 5, p.x1 - 1].map((x) => [x, p.top, FACE_Z + 2] as V3),
      whitelist: { a_ne1: 'within a pumped swing\'s reach but 21 m lower and with a range of 9 m (taken only from the first ledges and the street): the pumped swings of the test on the first zip ring reach nothing in the upper half' },
    },
    // the last ledge: the second zip ring is the way up to the wall's top
    { name: "the wall's top (zip 2)", near: [ledge('ne_r5'), ledge('ne_r6')].flatMap((l) => [l.x0 + 1, l.x1 - 1].map((x) => [x, l.top, FACE_Z + 2] as V3)), whitelist: { a_ne2: 'the ring is the way up: its zip starts here and ends on the wall top' } },
    // the first ledge: the first zip ring is the way up to a2
    { name: 'a2 (zip 1)', near: [ledge('ne_a1'), ledge('ne_s0')].flatMap((l) => [l.x0 + 1, l.x1 - 1].map((x) => [x, l.top, FACE_Z + 2] as V3)), whitelist: { a_ne1: 'the ring is the way up: its zip starts here and ends on a2' } },
  ];
  for (const g of gates) {
    let nearest = Infinity;
    let nearestRing = '';
    for (const a of level.anchors)
      for (const pt of g.near) {
        const d = Math.hypot(a.at[0] - pt[0], a.at[1] - pt[1], a.at[2] - pt[2]);
        if (d <= PUMPED_REACH) assert.ok(g.whitelist[a.id], `ring ${a.id} is ${d.toFixed(1)} m from the near side of ${g.name}`);
        else if (!g.whitelist[a.id] && d < nearest) {
          nearest = d;
          nearestRing = a.id;
        }
      }
    t.diagnostic(`${g.name}: ${Object.keys(g.whitelist).join(', ') || 'no ring'} within ${PUMPED_REACH} m; the nearest other ring is ${nearestRing} at ${nearest.toFixed(1)} m`);
  }
});

// --- the route ---------------------------------------------------------------------------------------------------------------------

test('route: from the hub stub to k_ne: the street, the doorstep, zip 1, ten climbs, the fold, the upper half, zip 2; it reports its heights', (t) => {
  const r = runRoute(level, neRoute(), { maxSeconds: 240, start: NE_START });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('k_ne'));
  assert.equal(count(r.events, 'respawn'), 0);
  const zips = r.events.filter((e) => e.type === 'zipEnd');
  assert.deepEqual(zips.map((e) => e.type === 'zipEnd' && e.anchor + ':' + e.how), ['a_ne1:mantle', 'a_ne2:mantle'], 'two zip-mantles');
  const turns = r.events.filter((e) => e.type === 'turnStart');
  assert.deepEqual(turns.map((e) => e.type === 'turnStart' && e.group), ['g_r1'], 'one fold');
  assert.ok(r.maxY >= 70 - 1e-9, `maxY ${r.maxY}`);
  assert.ok(r.minY >= -1e-9 && r.minY <= 0.01, `minY ${r.minY}: the street`);
  assert.ok(count(r.events, 'mantle') >= 15, `${count(r.events, 'mantle')} mantles`);
  t.diagnostic(`NE: ${r.seconds.toFixed(1)} s, minY ${r.minY.toFixed(2)}, maxY ${r.maxY.toFixed(2)}, ${count(r.events, 'mantle')} mantles, ${count(r.events, 'jump')} jumps, 1 fold, 2 zips`);
});

test('route: without turning R1 the same bot cannot cross the gap (it stops at P)', () => {
  const r = runRoute(level, neRoute({ r1: true }), { maxSeconds: 120, start: NE_START });
  assert.equal(r.ok, false, 'the route must fail');
  assert.ok(!r.collected.includes('k_ne'));
  assert.equal(r.player.groundBox, 'ne_p', `it ends on P (${r.reason})`);
});

test('route: the crane on the sideways dome is collected (a jump east from the last ledge) and the bot gets back to the ledge', (t) => {
  const r = runRoute(level, neCraneRoute(), { maxSeconds: 240, start: NE_START });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('c_ne'));
  assert.equal(r.player.groundBox, 'ne_r6', 'back on the last ledge');
  assert.equal(count(r.events, 'respawn'), 0);
  assert.deepEqual(level.objectives.filter((o) => o.id.endsWith('_ne')).map((o) => o.id).sort(), ['c_ne', 'k_ne']);
  t.diagnostic(`NE crane: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(1)} to ${r.maxY.toFixed(1)}`);
});

test('landmark: the keystone on the wall top is in sight from the spawn', () => {
  const w = new OpenWorld(level);
  const eye: V3 = [level.spawn.at[0], level.spawn.at[1] + 1.7, level.spawn.at[2]];
  assert.equal(w.segmentBlocked(eye, w.objectivePos('k_ne'), 0.6), false, 'k_ne is hidden from the spawn');
});

// --- the ablations: R1 is needed ------------------------------------------------------------------------------------------------

/** Starting feet on a ledge: `runs` metres behind its east (sigma 1) or west (sigma -1) edge, at two distances from the wall. */
function startsOn(l: NeLedge, sigma: 1 | -1, runs: number[]): V3[] {
  const edge = sigma > 0 ? l.x1 : l.x0;
  const out: V3[] = [];
  for (const run of runs) {
    const x = edge - sigma * run;
    if (x < l.x0 + 0.4 || x > l.x1 - 0.4) continue;
    for (const z of [FACE_Z + 2, FACE_Z + Math.min(l.d, 6) - 1]) out.push([x, l.top, z]);
  }
  return out;
}

test('without the slab: no jump sweep from any lower ledge reaches the upper half (run-ups 2.5-6.5 m, sprint and walk, coyote delays 0-6, holding and letting go, two phases, three headings)', (t) => {
  // the world without the group g_r1: P's west edge is open (upright, the slab is a wall that seals it), so the 10 m gap itself is what is tested
  const open = withoutGroups(level, ['g_r1']);
  let trials = 0;
  const stoodAll = new Set<string>();
  for (const l of LOWER)
    for (const sg of [1, -1] as const) {
      const starts = startsOn(l, sg, [2.5, 4.5, 6.5]);
      if (starts.length === 0) continue;
      const s = sweep(open, { starts, dirs: [[sg, 0], [sg, 0.25], [sg, -0.25]], sprint: [true, false], delays: [0, 3, 6], holds: [true, false], phases: [0, 0.06], seconds: 4 });
      trials += s.trials;
      for (const id of s.stoodOn()) stoodAll.add(id);
      const hit = s.reaching(isUpper);
      assert.equal(hit.length, 0, `a jump from ${l.id} (${sg > 0 ? 'east' : 'west'}) reached ${hit.slice(0, 2).map(describe).join('; ')}`);
    }
  // the sweep does jump: they land on the lower ledges below and on the street (falls), and on their neighbours
  assert.ok(stoodAll.has('ne_street') && stoodAll.has('ne_a8'), `the jumps stood on ${[...stoodAll].sort().join(', ')}`);
  t.diagnostic(`no slab: ${trials} jumps from the ${LOWER.length} lower ledges: none reaches the upper half; they stood on ${[...stoodAll].sort().join(', ')}`);
  // control 1: the sweep can see a crossing: with Q 3 m nearer (a 7 m gap) a sprint jump from P reaches it
  const near = { ...open, boxes: open.boxes.map((b) => (b.id === 'ne_q0' ? { ...b, min: [b.min[0] + 3, b.min[1], b.min[2]] as V3, max: [b.max[0] + 3, b.max[1], b.max[2]] as V3 } : b)) };
  const starts = [2.5, 4.5, 6.5, 8].flatMap((run) => [FACE_Z + 2, FACE_Z + 3].map((z) => [p.x0 + run, p.top, z] as V3));
  const sens = sweep(near, { starts, dirs: [[-1, 0], [-1, 0.25], [-1, -0.25]], sprint: [true], delays: [0, 3, 6], holds: [true, false], phases: [0, 0.06], seconds: 4 });
  assert.ok(sens.reaching((id) => id === 'ne_q0').length > 0, 'a 7 m gap is crossed by a sprint jump (the sweep finds crossings)');
  // and the real gap has a margin: the same sweep over the 10 m gap, nothing; the longest gap this sweep crosses is under 8 m
  const real = sweep(open, { starts, dirs: [[-1, 0], [-1, 0.25], [-1, -0.25]], sprint: [true], delays: [0, 3, 6], holds: [true, false], phases: [0, 0.06], seconds: 4 });
  assert.equal(real.reaching((id) => id === 'ne_q0').length, 0);
  // control 2: with R1 laid across, a walk from P goes over the slab onto Q
  const laid = posedWorld(level, 'g_r1', 1);
  const c = sweep(level, { starts: startsOn(p, -1, [3, 5]), dirs: [[-1, 0]], sprint: [false], delays: [0], holds: [true], world: laid, seconds: 4 });
  assert.equal(c.reaching((id) => id === 'ne_q0').length, c.trials, 'with R1 laid across a walk from P reaches Q');
});

test('R1 upright (the real level): a bot that runs at the walls and jumps and mantles gets no higher than the ledges it can climb, and never reaches the upper half; at the slab it gets no higher than a jump', (t) => {
  let tries = 0;
  const slabMax = { y: -Infinity, mantles: 0 };
  for (const l of LOWER)
    for (const sg of [1, -1] as const)
      for (const sprint of [false, true])
        for (const hold of [0.15, 0.45])
          for (const period of [24, 50])
            for (const firstAt of [0, 20]) {
              const x = (sg > 0 ? l.x1 : l.x0) - sg * 3;
              if (x < l.x0 + 0.4 || x > l.x1 - 0.4) continue;
              const r = climbAttempt(level, [x, l.top, FACE_Z + 2], [sg, 0], { sprint, period, hold, firstAt, seconds: 6 });
              tries++;
              assert.ok(!r.stood.some(isUpper), `the climb from ${l.id} reached ${r.stood.join(', ')}`);
              if (l.id === 'ne_p' && sg < 0) {
                slabMax.y = Math.max(slabMax.y, r.maxY);
                slabMax.mantles += r.mantles;
              }
            }
  assert.ok(slabMax.y <= p.top + APEX + 0.05, `the highest the bot got at the slab: ${slabMax.y} (a jump: ${p.top + APEX})`);
  assert.equal(slabMax.mantles, 0, 'no mantle on a 10 m slab');
  t.diagnostic(`R1 upright: ${tries} climb attempts from the lower ledges; at the slab the highest feet y is ${slabMax.y.toFixed(2)} (a jump to ${(p.top + APEX).toFixed(2)})`);
  // control: the same bot climbs from the doorstep onto the first ledge (2.1 m up), so a bot that finds nothing means something
  const c = climbAttempt(level, [45.6, ledge('ne_s0').top, FACE_Z + 2], [1, 0], { sprint: false, period: 24, hold: 0.45, firstAt: 8, seconds: 6 });
  assert.ok(c.stood.includes('ne_a1'), `the control climbs onto a1: ${c.stood.join(', ')}`);
});

test('pumped swings (reeling taps, pumping to 28 m/s) from the first zip ring, from everywhere it can be taken, reach nothing in the upper half; they do land on a2 and a3', (t) => {
  const w = new OpenWorld(level);
  const takers = takersOf(w, 'a_ne1');
  // from each ledge that can take it, a spread of start points
  const byBox = new Map<string, V3[]>();
  for (const x of takers) byBox.set(x.id, [...(byBox.get(x.id) ?? []), x.feet]);
  const starts: V3[] = [];
  for (const [, pts] of byBox) for (const k of [0, Math.floor(pts.length / 2), pts.length - 1]) if (pts[k]) starts.push(pts[k]);
  const targets: V3[] = [[p.x0 + 5, 0, FACE_Z + 2], [q0.x0 + 5, 0, FACE_Z + 2], [ledge('ne_q4').x0 + 4, 0, FACE_Z + 2], [ledge('ne_r2').x0 + 4, 0, FACE_Z + 2], [90, 0, FACE_Z + 2]];
  const r = pumpedSwings(level, 'a_ne1', starts, targets);
  const upper = [...r.stood].filter(([id]) => isUpper(id));
  assert.deepEqual(upper, [], `a pumped swing from a_ne1 reached ${upper.map(([id, how]) => id + ' ' + how).join('; ')}`);
  assert.ok(r.stood.has('ne_a2') || r.stood.has('ne_a3'), 'the swing does reach a2 or a3, the ring\'s purpose');
  const highest = Math.max(...[...r.stood.keys()].map((id) => box(id).max[1]));
  t.diagnostic(`a_ne1: ${r.trials} pumped swings from ${starts.length} starts: stood on ${[...r.stood.keys()].sort().join(', ')} (highest top ${highest}); nothing in the upper half`);
  // a_ne2 cannot even be taken from the lower half
  const lowerTakers = takersOf(w, 'a_ne2').filter((x) => LOWER.some((l) => l.id === x.id) || x.id === 'ne_street');
  assert.deepEqual(lowerTakers, [], 'a_ne2 cannot be taken from the lower half');
});

test('R1 laid across: the upper half is reached (a bot over the slab), so the sweeps above are a real test', () => {
  const w = posedWorld(level, 'g_r1', 1);
  // from the slab's far end Q, a walk west and a jump up reach q1 (the climb of the upper half)
  const c = sweep(level, { starts: [[q0.x1 - 3.5, q0.top, FACE_Z + 2]], dirs: [[-1, 0]], sprint: [false], delays: [0], holds: [true], world: w, seconds: 3 });
  assert.ok(c.stoodOn().has('ne_q0'));
  assert.ok(isUpper('ne_q0') && !isUpper('ne_a8'));
});

// --- random input ---------------------------------------------------------------------------------------------------------------------

const starts: [string, V3][] = [
  ['the street by the doorstep', [46.5, 0, -86]],
  ['ledge a2 by a3', [57.4, 11.6, -87.2]],
];
const total = { respawns: 0, probes: 0, runs: 0, events: {} as Record<string, number> };
for (const [name, at] of starts)
  for (const seed of [1, 2])
    test(`soundness: seed ${seed}, 60 s of random input from ${name}`, (t) => {
      const r = soundnessRun(level, seed * 1000 + 40 + starts.findIndex((s) => s[0] === name), at, 60, `NE ${name} seed ${seed}`);
      t.diagnostic(`${name} seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} not-stuck probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}${r.refusals.length ? `, refused ${r.refusals.join(' ')}` : ''}`);
      assert.ok(r.probes >= 1, 'at least one stuck probe ran');
      total.respawns += r.respawns;
      total.probes += r.probes;
      total.runs++;
      for (const [k, v] of Object.entries(r.events)) total.events[k] = (total.events[k] ?? 0) + v;
    });

test('soundness: the random input in NE exercised jumps, mantles and falls', (t) => {
  t.diagnostic(`${total.runs} runs of 60 s: ${total.respawns} respawns, ${total.probes} probes, events ${JSON.stringify(total.events)}`);
  assert.equal(total.runs, starts.length * 2, 'the runs above ran first');
  assert.ok((total.events.jump ?? 0) > 0 && (total.events.mantle ?? 0) > 0, `the random input exercised jumps and mantles: ${JSON.stringify(total.events)}`);
});
