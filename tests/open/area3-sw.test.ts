// SW, the canal and the lock (a timing quarter). The data follows the rules; a bot drives the real controller from the hub's stub to the keystone (and the crane),
// waiting for the clockwork; each gate is closed without its clockwork by jump sweeps, climb attempts and pumped swings, and open with it (controls); the optional
// ring over the canal crosses the canal and reaches nothing beyond the island; the pusher throws a player standing in its way onto the island; random input is sound.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runRoute } from '../../src/open/bot.ts';
import { checkLevel } from '../../src/open/check.ts';
import { GAP_WALK_DIRECT } from '../../src/open/envelope.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import { CANAL_RING, SW } from '../../src/open/levels/area3-sw.ts';
import { GRAVITY, JUMP_SPEED } from '../../src/open/physics.ts';
import type { BoxDef, GroupDef, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { SW_START, composeQuarters, swCraneRoute, swRoute, withoutGroups } from '../../tools/open/area3-routes-quarters.ts';
import { climbAttempt, describe, hop, pumpedSwings, soundnessRun, sweep, worldAt } from './area3-helpers.ts';
import { Sim } from './helpers.ts';

const level = composeQuarters(area3);
const box = (id: string): BoxDef => {
  const b = level.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
const count = (events: { type: string }[], type: string): number => events.filter((e) => e.type === type).length;
/** The highest a plain jump takes the feet: v^2 / 2g, 1.62 m. */
const APEX = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);
const clock = (id: string): Extract<GroupDef, { kind: 'clock' }> => {
  const g = level.groups.find((x) => x.id === id);
  assert.ok(g && g.kind === 'clock', `clock ${id}`);
  return g;
};
const { lower, upper, l1, l2, pusher } = SW;

/** The island, the lock tower and what is on it: standing on any of these means the canal was crossed. */
const ISLAND = new Set(['sw_isl_n', 'sw_isl_s', 'sw_isl_w', 'sw_isl_e', 'sw_well']);
/** The tower and its terrace, the lifts and the top: beyond the island. */
const TOWER = new Set(['sw_lock', 'sw_up', 'sw_up_n', 'sw_up_s', 'sw_up_lintel', 'sw_pusher', 'sw_l1', 'sw_l2', 'sw_l2_pa', 'sw_l2_pb']);
/** The top of the upper block (30 m). */
const TOP = new Set(['sw_up', 'sw_up_n', 'sw_up_s', 'sw_up_lintel']);
const crossed = (id: string): boolean => ISLAND.has(id) || TOWER.has(id);

// --- the data ---------------------------------------------------------------------------------------------------------------------

test('checkLevel of area 3 with the SW quarter is clean, and the quarter stays within the footprint', () => {
  assert.deepEqual(checkLevel(level, { keystones: 4 }), []);
  for (const b of level.boxes.filter((x) => x.id.startsWith('sw_'))) {
    assert.ok(b.min[0] >= -125 && b.max[0] <= -30 && b.min[2] >= 19 && b.max[2] <= 92.5, `${b.id} is inside the footprint x -125..-30, z 20..92.5`);
  }
  for (const a of level.anchors.filter((x) => x.id.startsWith('a_canal'))) assert.ok(a.at[0] >= -125 && a.at[2] >= 20);
});

test('at most 250 boxes for the SW and NE quarters together', (t) => {
  const n = level.boxes.filter((b) => /^(sw|ne)_/.test(b.id)).length;
  t.diagnostic(`${n} boxes in the two quarters (${level.boxes.filter((b) => b.id.startsWith('sw_')).length} SW, ${level.boxes.filter((b) => b.id.startsWith('ne_')).length} NE), ${level.boxes.length} in the level`);
  assert.ok(n <= 250, `${n} boxes`);
});

test('the numbers: a 28 m canal, a stair of 0.4 m risers, sliders that meet 2 m apart, every rest 2.0-2.5 s, a terrace 2 m wide round the upper block', (t) => {
  // the stair from hb_sw (top 6) to the bank (top 2)
  const steps = level.boxes.filter((b) => b.id.startsWith('sw_st_')).sort((a, b) => a.id.localeCompare(b.id));
  assert.equal(steps.length, 9);
  let prev = box('hb_sw').max[1];
  for (const s of steps) {
    assert.ok(prev - s.max[1] <= 0.45 + 1e-9 && prev - s.max[1] > 0, `${s.id}: a riser of ${prev - s.max[1]}`);
    prev = s.max[1];
  }
  assert.ok(prev - box('sw_bank').max[1] <= 0.45 + 1e-9, 'the last step to the bank');
  assert.equal(box('sw_bank').max[1], 2);
  assert.equal(steps[0].max[0], box('hb_sw').min[0], 'the stair starts at the stub\'s west end');
  // the canal and the island
  const canal = box('sw_bank').min[0] - box('sw_isl_n').max[0];
  assert.ok(canal >= 20, `the canal is ${canal} m wide (at least 20)`);
  assert.equal(box('sw_isl_n').max[1], 2);
  // the sliders: A and B move along x in opposite directions and meet 2 m apart
  const a = clock('g_sa');
  const b = clock('g_sb');
  assert.ok(a.offsets[1][0] < 0 && b.offsets[1][0] > 0 && a.offsets[1][1] === 0 && b.offsets[1][2] === 0, 'translating along x in opposite directions');
  assert.equal(a.periodMs, b.periodMs);
  assert.equal(a.dwellMs, b.dwellMs);
  const sa = box('sw_sa');
  const sb = box('sw_sb');
  assert.equal(sa.max[0], box('sw_bank').min[0], 'A rests against the bank');
  assert.equal(sb.min[0], box('sw_isl_n').max[0], 'B rests against the island');
  const middleGap = sa.min[0] + a.offsets[1][0] - (sb.max[0] + b.offsets[1][0]);
  assert.equal(middleGap, 2, 'they meet 2 m apart at the middle');
  assert.ok(middleGap <= GAP_WALK_DIRECT - 0.5, 'a walking jump');
  assert.equal(sa.max[1], 2);
  assert.equal(sb.max[1], 2);
  // every clock rests 2.0-2.5 s at each end
  for (const g of level.groups.filter((x) => x.kind === 'clock')) {
    if (g.kind !== 'clock' || !g.id.startsWith('g_s') && !['g_l1', 'g_l2', 'g_pusher'].includes(g.id)) continue;
    assert.ok(g.dwellMs >= 2000 && g.dwellMs <= 2500, `${g.id}: a rest of ${g.dwellMs} ms`);
    assert.ok(g.periodMs - g.dwellMs >= 1500, `${g.id}: it takes ${(g.periodMs - g.dwellMs) / 1000} s to move`);
  }
  // the tower
  assert.equal(box('sw_lock').max[1], 14);
  assert.equal(box('sw_up').max[1], 30);
  assert.equal(upper.x0 - lower.x0, 2);
  assert.equal(lower.x1 - upper.x1, 2);
  assert.equal(upper.z0 - lower.z0, 2);
  assert.equal(lower.z1 - upper.z1, 2);
  // L1 rises from the island (2) to the terrace (14); L2 from the terrace (14) to 30, and its upper rest is 2 m from the upper block
  assert.equal(box('sw_l1').max[1], 2);
  assert.equal(box('sw_l1').max[1] + clock('g_l1').offsets[1][1], 14);
  assert.equal(box('sw_l2').max[1], 14);
  assert.equal(box('sw_l2').max[1] + clock('g_l2').offsets[1][1], 30);
  assert.equal(lower.z1 - upper.z1, 2, 'the upper rest of L2 is 2 m from the upper block (a walk jump)');
  assert.equal(box('sw_l2').min[2], lower.z1, 'L2 hangs on the tower\'s south face');
  // the pusher: a wall of 4 m or more that covers the east strip when it is out
  const pu = box('sw_pusher');
  assert.ok(pu.max[1] - pu.min[1] >= 4, 'a wall the player cannot climb');
  assert.equal(pu.max[0] + clock('g_pusher').offsets[1][0], lower.x1 + 0.5, 'out, it hangs 0.5 m over the terrace\'s edge: a player in its way is pushed clear of the edge and falls');
  assert.equal(pu.min[0] + clock('g_pusher').offsets[1][0], upper.x1, 'and it starts at the upper block\'s face: the whole 2 m strip is covered');
  assert.equal(pu.max[0], upper.x1, 'retracted, it is in a slot of the upper block');
  t.diagnostic(`canal ${canal} m, sliders meet ${middleGap} m apart, ${steps.length} stair steps; rests ${clock('g_sa').dwellMs} ms; the terrace is 2 m wide; L1 rises ${clock('g_l1').offsets[1][1]} m, L2 ${clock('g_l2').offsets[1][1]} m`);
});

test('everything stands on something: statics reach the city, are thin decks or touch a box; each clock box touches a static box in its lowest pose', () => {
  const touches = (a: { min: V3; max: V3 }, b: { min: V3; max: V3 }): boolean => a.min[0] <= b.max[0] + 1e-6 && a.max[0] >= b.min[0] - 1e-6 && a.min[1] <= b.max[1] + 1e-6 && a.max[1] >= b.min[1] - 1e-6 && a.min[2] <= b.max[2] + 1e-6 && a.max[2] >= b.min[2] - 1e-6;
  const statics = level.boxes.filter((b) => b.group === undefined);
  for (const b of statics.filter((x) => x.id.startsWith('sw_'))) {
    const thin = b.max[1] - b.min[1] <= 2;
    assert.ok(b.min[1] === -40 || thin || statics.some((o) => o !== b && touches(b, o)), `${b.id} (y ${b.min[1]}..${b.max[1]}) floats`);
  }
  for (const b of level.boxes.filter((x) => x.group !== undefined && x.id.startsWith('sw_'))) {
    assert.ok(statics.some((o) => touches(b, o)), `${b.id} touches nothing in its lowest pose`);
  }
});

test('labels in both languages: the clock groups, the keystone, the crane and the main platforms', () => {
  const both = (l: { ja: string; en: string } | undefined, what: string): void => assert.ok(l && l.ja.length > 0 && l.en.length > 0, `${what} has a ja and an en label`);
  for (const id of ['g_sa', 'g_sb', 'g_l1', 'g_l2', 'g_pusher']) both(level.groups.find((g) => g.id === id)?.label, `group ${id}`);
  for (const id of ['k_sw', 'c_sw']) both(level.objectives.find((o) => o.id === id)?.label, `objective ${id}`);
  for (const id of ['sw_bank', 'sw_sa', 'sw_sb', 'sw_isl_n', 'sw_well', 'sw_lock', 'sw_up', 'sw_l1', 'sw_l2', 'sw_pusher']) both(box(id).label, `box ${id}`);
});

// --- the ring -------------------------------------------------------------------------------------------------------------------------

test('the canal ring has a one-line comment that says it is the intended alternative to the sliders', () => {
  const src = readFileSync(new URL('../../src/open/levels/area3-sw.ts', import.meta.url), 'utf8').split('\n');
  const a = level.anchors.find((x) => x.id === 'a_canal')!;
  assert.deepEqual(a.at, [CANAL_RING.x, CANAL_RING.y, CANAL_RING.z]);
  assert.equal(a.range, undefined, 'the default range of 30 m');
  const at = src.findIndex((l) => l.includes("id: 'a_canal'"));
  assert.ok(at > 0);
  assert.match(src[at - 1].trim(), /^\/\/ .{20,}/, 'a comment on the line above it');
  assert.match(src[at - 1], /intended alternative to the sliders/, 'the comment says what the ring is for');
  assert.deepEqual(level.anchors.filter((x) => x.id.startsWith('a_canal')).map((x) => x.id), ['a_canal'], 'the one ring of the quarter');
  // a swing ring: no face, no ledge within the zip-mantle window in front of it
  assert.equal(a.face, undefined);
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

test('ring audit: a_canal can be taken from the bank, the stair and the gantry only: never from the island, the tower or its terrace', (t) => {
  const takers = new Set(takersOf(new OpenWorld(level), 'a_canal').map((x) => x.id));
  t.diagnostic(`a_canal is taken from ${[...takers].sort().join(' ')}`);
  assert.ok(takers.has('sw_bank'));
  for (const id of takers) assert.ok(id.startsWith('sw_st_') || ['sw_bank', 'sw_gantry', 'sw_gantry_arm', 'hb_sw', 'plaza'].includes(id), `a_canal can be taken from ${id}`);
});

test('ring proximity: no ring within 30 m of the near side of a gate, except the whitelisted (each with its reason)', (t) => {
  const gates: { name: string; near: V3[]; whitelist: Record<string, string> }[] = [
    // the bank's west edge, where the player stands before the canal
    { name: 'the canal', near: [22, 28, 34, 38].map((z) => [SW.bankW + 0.5, 2, z] as V3), whitelist: { a_canal: 'the intended alternative to the sliders: a pumped swing from it reaches the island and nothing beyond (the sweeps below)' } },
    // the island's plaza by the well, where the player stands before L1
    { name: 'L1', near: [[-93, 2, 55], [-95, 2, 55], [-93, 2, 60]] as V3[], whitelist: {} },
    // the terrace's south strip, where the player stands before L2
    { name: 'L2', near: [l2.x0, (l2.x0 + l2.x1) / 2, l2.x1].map((x) => [x, 14, (upper.z1 + lower.z1) / 2] as V3), whitelist: {} },
    // the east strip of the terrace, where the player stands before the pusher
    { name: 'the pusher', near: [[(lower.x1 + upper.x1) / 2, 14, 58]] as V3[], whitelist: {} },
  ];
  for (const g of gates) {
    let nearest = Infinity;
    let nearestRing = '';
    for (const a of level.anchors)
      for (const pt of g.near) {
        const d = Math.hypot(a.at[0] - pt[0], a.at[1] - pt[1], a.at[2] - pt[2]);
        if (d <= 30) assert.ok(g.whitelist[a.id], `ring ${a.id} is ${d.toFixed(1)} m from the near side of ${g.name}`);
        else if (!g.whitelist[a.id] && d < nearest) {
          nearest = d;
          nearestRing = a.id;
        }
      }
    t.diagnostic(`${g.name}: ${Object.keys(g.whitelist).join(', ') || 'no ring'} within 30 m; the nearest other ring is ${nearestRing} at ${nearest.toFixed(1)} m`);
  }
});

// --- the route ---------------------------------------------------------------------------------------------------------------------

test('route: from the hub stub to k_sw, riding A and B, L1 and L2 and passing the pusher; it reports its heights and its time', (t) => {
  const r = runRoute(level, swRoute(), { maxSeconds: 240, start: SW_START });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('k_sw'));
  assert.equal(count(r.events, 'respawn'), 0);
  assert.ok(r.maxY >= 30 - 1e-9, `maxY ${r.maxY}`);
  assert.ok(r.minY >= 1.9, `minY ${r.minY}: never below the slider decks`);
  assert.equal(r.events.filter((e) => e.type === 'turnStart').length, 0, 'a timing quarter: no fold');
  assert.equal(count(r.events, 'swingStart'), 0, 'the route does not need the ring');
  t.diagnostic(`SW: ${r.seconds.toFixed(1)} s, minY ${r.minY.toFixed(2)}, maxY ${r.maxY.toFixed(2)}, ${count(r.events, 'jump')} jumps`);
});

test('route: the crane behind the lock tower is collected', (t) => {
  const r = runRoute(level, swCraneRoute(), { maxSeconds: 240, start: SW_START });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('c_sw'));
  assert.equal(count(r.events, 'respawn'), 0);
  assert.equal(r.player.groundBox, 'sw_isl_s', 'behind the tower, on the island');
  t.diagnostic(`SW crane: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(1)} to ${r.maxY.toFixed(1)}`);
});

test('landmark: the keystone on the lock tower is in sight from the spawn', () => {
  const w = new OpenWorld(level);
  const eye: V3 = [level.spawn.at[0], level.spawn.at[1] + 1.7, level.spawn.at[2]];
  assert.equal(w.segmentBlocked(eye, w.objectivePos('k_sw'), 0.6), false, 'k_sw is hidden from the spawn');
});

// --- the canal ------------------------------------------------------------------------------------------------------------------------

/** Feet on the bank: `runs` m behind the west edge, at several z. */
const bankStarts = (runs: number[], zs: number[]): V3[] => runs.flatMap((run) => zs.map((z) => [SW.bankW + run, 2, z] as V3));

test('the canal, without the sliders: no jump sweep from the bank reaches the island (28 m); with them, none crosses at any phase of the clockwork', (t) => {
  const bare = withoutGroups(level, ['g_sa', 'g_sb']);
  const starts = bankStarts([2.5, 5, 8, 12], [22, 28, 32, 38]);
  const dirs: [number, number][] = [[-1, 0], [-1, 0.3], [-1, -0.3]];
  const s = sweep(bare, { starts, dirs, sprint: [true, false], delays: [0, 3, 6], holds: [true, false], phases: [0, 0.06], seconds: 4 });
  assert.equal(s.reaching(crossed).length, 0, `a jump crossed: ${s.reaching(crossed).slice(0, 2).map(describe).join('; ')}`);
  assert.ok(s.falls > s.trials * 0.5, 'the jumps leave the bank and fall into the canal');
  // the real level, at twelve phases of the 12 s cycle: a jump from the bank may land on a slider, but never crosses to the island or beyond
  let trials = 0;
  const landedOnA = new Set<number>();
  for (let k = 0; k < 12; k++) {
    const w = worldAt(level, k * 1000 + 100);
    const r = sweep(level, { starts: bankStarts([2.5, 6, 10], [28, 31]), dirs, sprint: [true, false], delays: [0, 4], holds: [true, false], phases: [0], seconds: 4, world: w });
    trials += r.trials;
    assert.equal(r.reaching(crossed).length, 0, `phase ${k}: a jump crossed: ${r.reaching(crossed).slice(0, 2).map(describe).join('; ')}`);
    if (r.reaching((id) => id === 'sw_sa').length > 0) landedOnA.add(k);
  }
  assert.ok(landedOnA.size >= 1, 'the sweeps do land on slider A at some phases: they test something');
  t.diagnostic(`canal: ${s.trials} jumps without the sliders and ${trials} jumps at 12 phases with them: none crosses; ${landedOnA.size} of 12 phases let a jump land on slider A`);
  // control 1: the sweep sees a crossing when there is one: with the island 22 m nearer (a 6 m canal) a sprint jump from the bank lands on it
  const narrow = { ...bare, boxes: bare.boxes.map((b) => (b.id === 'sw_isl_n' ? { ...b, max: [SW.bankW - 6, b.max[1], b.max[2]] as V3 } : b)) };
  const nr = sweep(narrow, { starts: bankStarts([2.5, 5, 8], [28, 31]), dirs: [[-1, 0]], sprint: [true], delays: [0, 2, 4, 6], holds: [true], phases: [0, 0.06, 0.12], seconds: 4 });
  assert.ok(nr.reaching((id) => id === 'sw_isl_n').length > 0, 'a 6 m canal is crossed by a sprint jump (the sweep finds crossings)');
  // control 2: the bot's ride (A, a 2 m jump, B) crosses (see the route above); and a walk from the bank onto A at rest is made
  const control = sweep(level, { starts: [[SW.bankW + 2.5, 2, 30]], dirs: [[-1, 0]], sprint: [false], delays: [0], holds: [true], seconds: 3 });
  assert.equal(control.reaching((id) => id === 'sw_sa').length, 1, 'a walk onto A at rest');
});

test('slider timing: from A\'s west rest, the 2 m jump to B succeeds at every delay while both rest, and fails once they have drawn apart', () => {
  // A and B rest together at the middle for 2.2 s from t = 6000 ms (period 6000, state 1 at the second period)
  const mid = SW.sliderPeriodMs; // the second period begins: both at rest at the middle
  const from: V3 = [SW.bankW - SW.travel - 1, 2, 30]; // 1 m inside A's west end when A is at its west rest: x -71
  const jump = (at: number, delay: number): string[] => hop(level, { start: from, dir: [-1, 0], sprint: false, delay, hold: true }, { world: worldAt(level, at), seconds: 2 }).stood;
  for (const delay of [0, 1, 2, 3, 4, 5, 6]) assert.ok(jump(mid + 100, delay).includes('sw_sb'), `at the start of the rest, delay ${delay}`);
  // 2.5 s into the cycle's moving part the sliders are 5 m apart: the same jump does not reach
  assert.ok(!jump(mid + SW.dwellMs + 2500, 2).includes('sw_sb'), 'late: B is far');
});

test('pumped swings (reeling taps, pumping to 28 m/s) from the canal ring, from everywhere it can be taken, reach the island and nothing beyond it', (t) => {
  const w = new OpenWorld(level);
  const takers = takersOf(w, 'a_canal').filter((x) => x.id === 'sw_bank');
  const starts: V3[] = [];
  for (const z of [22, 24, 27, 30, 34, 38]) for (const x of [SW.bankW + 0.35, SW.bankW + 4]) if (w.anchorReach([x, 3.3, z], 'a_canal').ok) starts.push([x, 2, z]);
  assert.ok(takers.length > 0 && starts.length >= 8, `${starts.length} starts on the bank`);
  const targets: V3[] = [[-100, 2, 28], [-104, 14, 56], [-109, 30, 63], [-100, 2, 70]];
  const r = pumpedSwings(level, 'a_canal', starts, targets);
  const beyond = [...r.stood].filter(([id]) => TOWER.has(id));
  assert.deepEqual(beyond, [], `a pumped swing from the canal ring reached ${beyond.map(([id, how]) => id + ' ' + how).join('; ')}`);
  const island = [...r.stood].filter(([id]) => ISLAND.has(id));
  assert.ok(island.length > 0, 'it does cross the canal: it lands on the island');
  t.diagnostic(`canal ring: ${r.trials} pumped swings from ${starts.length} starts on the bank: stood on ${[...r.stood.keys()].sort().join(', ')}; the island is reached ("${island[0][1]}"), the tower never`);
});

// --- L1 -------------------------------------------------------------------------------------------------------------------------------

test('L1 gone: no jump sweep from the island reaches the terrace, and a climb attempt at the tower gets no higher than a jump; with L1 at its upper rest the terrace is a walk', (t) => {
  const bare = withoutGroups(level, ['g_l1']);
  const plazaX = [-92, -95, -98]; // the island's plaza east of the tower's face (x -101)
  const starts: V3[] = [];
  for (const x of plazaX) for (const z of [55, 60, 66, 72]) starts.push([x, 2, z]);
  const s = sweep(bare, { starts, dirs: [[-1, 0], [-1, 0.3], [-1, -0.3]], sprint: [true, false], delays: [0, 3, 6], holds: [true, false], phases: [0, 0.06], seconds: 4 });
  assert.equal(s.reaching((id) => TOWER.has(id)).length, 0, `a jump reached the tower: ${s.reaching((id) => TOWER.has(id)).slice(0, 2).map(describe).join('; ')}`);
  // all sides of the tower from the island
  const sides: [V3, [number, number]][] = [
    [[(lower.x0 + lower.x1) / 2, 2, lower.z0 - 6], [0, 1]],
    [[(lower.x0 + lower.x1) / 2, 2, lower.z1 + 8], [0, -1]],
    [[lower.x0 - 6, 2, 63], [1, 0]],
    [[lower.x1 + 6, 2, 66], [-1, 0]],
  ];
  let maxY = -Infinity;
  let tries = 0;
  for (const [at, dir] of sides)
    for (const sprint of [false, true])
      for (const hold of [0.15, 0.45])
        for (const period of [24, 50])
          for (const firstAt of [0, 20]) {
            const r = climbAttempt(bare, at, dir, { sprint, period, hold, firstAt, seconds: 5 });
            tries++;
            maxY = Math.max(maxY, r.maxY);
            assert.ok(!r.stood.some((id) => TOWER.has(id)), `the climb reached ${r.stood.join(', ')}`);
            assert.equal(r.mantles, 0, 'no mantle on a 12 m wall');
          }
  assert.ok(maxY <= 2 + APEX + 0.05, `the highest the bot got at the tower: ${maxY}`);
  t.diagnostic(`L1 gone: ${s.trials} jumps and ${tries} climb attempts: none reaches the terrace; the highest feet y ${maxY.toFixed(2)} (a jump to ${(2 + APEX).toFixed(2)})`);
  // control 1: the bot finds a climb when there is one: with the lower block 2 m high (a jump and a mantle from the island) it stands on it
  const low = { ...bare, boxes: bare.boxes.map((b) => (b.id === 'sw_lock' ? { ...b, max: [b.max[0], 4, b.max[2]] as V3 } : b)) };
  const lc = climbAttempt(low, [lower.x1 + 6, 2, 66], [-1, 0], { sprint: false, period: 24, hold: 0.45, firstAt: 8, seconds: 6 });
  assert.ok(lc.stood.includes('sw_lock'), `the control climbs onto a 2 m block: ${lc.stood.join(', ')}`);
  // control 2: with L1 resting at its upper rest, a walk west off the platform stands on the terrace
  const topRest = SW.l1PeriodMs + 200; // the second period: at the top, resting
  const c = sweep(level, { starts: [[(l1.x0 + l1.x1) / 2 + 1, 14, 55]], dirs: [[-1, 0]], sprint: [false], delays: [0], holds: [true], world: worldAt(level, topRest), seconds: 1.2 });
  assert.equal(c.reaching((id) => id === 'sw_lock').length, 1, 'from the platform at its upper rest the terrace is a step');
});

// --- L2 -------------------------------------------------------------------------------------------------------------------------------

test('L2 gone: no jump sweep from the terrace reaches the top, a climb attempt at the upper block gets no higher than a jump, and no ring can be taken on the terrace', (t) => {
  const bare = withoutGroups(level, ['g_l2']);
  const sx = (lower.x1 + upper.x1) / 2;
  const sz = (upper.z1 + lower.z1) / 2;
  // runs along each strip of the terrace, towards the block (a jump at the edge or at the face) and off its edge
  const starts: V3[] = [];
  for (const x of [-114, -111, -108, -105]) starts.push([x, 14, sz]);
  for (const z of [54, 58, 68, 72]) starts.push([sx, 14, z]);
  for (const z of [54, 63, 72]) starts.push([(lower.x0 + upper.x0) / 2, 14, z]);
  for (const x of [-113, -108, -104]) starts.push([x, 14, (lower.z0 + upper.z0) / 2]);
  const dirs: [number, number][] = [[0, -1], [-1, 0], [1, 0], [0, 1], [-1, -1], [1, -1]];
  const s = sweep(bare, { starts, dirs, sprint: [true, false], delays: [0, 3, 6], holds: [true, false], phases: [0], seconds: 4 });
  assert.equal(s.reaching((id) => TOP.has(id)).length, 0, `a jump reached the top: ${s.reaching((id) => TOP.has(id)).slice(0, 2).map(describe).join('; ')}`);
  let maxY = -Infinity;
  let tries = 0;
  const faces: [V3, [number, number]][] = [
    [[-108, 14, sz], [0, -1]],
    [[sx, 14, 62], [-1, 0]],
    [[-109, 14, (lower.z0 + upper.z0) / 2], [0, 1]],
    [[(lower.x0 + upper.x0) / 2, 14, 62], [1, 0]],
  ];
  for (const [at, dir] of faces)
    for (const sprint of [false, true])
      for (const hold of [0.15, 0.45])
        for (const period of [24, 50])
          for (const firstAt of [0, 20]) {
            const r = climbAttempt(bare, at, dir, { sprint, period, hold, firstAt, seconds: 5 });
            tries++;
            maxY = Math.max(maxY, r.maxY);
            assert.ok(!r.stood.some((id) => TOP.has(id)), `the climb reached ${r.stood.join(', ')}`);
            assert.equal(r.mantles, 0, 'no mantle on a 16 m wall');
          }
  assert.ok(maxY <= 14 + APEX + 0.05, `the highest the bot got on the terrace: ${maxY}`);
  // pumped swings from every ring in reach: none is in reach of the terrace or of the top
  const w = new OpenWorld(level);
  let inReach = 0;
  for (const a of level.anchors)
    for (const b of level.boxes.filter((x) => TOWER.has(x.id) && x.group === undefined)) {
      for (let x = b.min[0] + 0.5; x <= b.max[0] - 0.5; x += 2) for (let z = b.min[2] + 0.5; z <= b.max[2] - 0.5; z += 2) if (b.max[1] >= 14 && w.anchorReach([x, b.max[1] + 1.3, z], a.id).ok) inReach++;
    }
  assert.equal(inReach, 0, 'no ring can be taken from the terrace, the tower or the top');
  // control: with the upper block only 3 m above the terrace the same bot climbs onto it
  const squat = { ...bare, boxes: bare.boxes.filter((b) => b.id !== 'sw_up_lintel').map((b) => (b.id.startsWith('sw_up') ? { ...b, max: [b.max[0], 17, b.max[2]] as V3 } : b)) };
  const sc = climbAttempt(squat, [-108, 14, sz], [0, -1], { sprint: false, period: 24, hold: 0.45, firstAt: 8, seconds: 6 });
  assert.ok(sc.stood.includes('sw_up'), `the control climbs onto a 3 m block: ${sc.stood.join(', ')}`);
  t.diagnostic(`L2 gone: ${s.trials} jumps from the terrace and ${tries} climb attempts: none reaches the top; the highest feet y ${maxY.toFixed(2)} (a jump to ${(14 + APEX).toFixed(2)}); no ring can be taken from the terrace or the top`);
});

test('with L2 the top is a walk jump from the platform near its upper rest and only then: it works only while the platform is in the top third of its rise, and fails at any other time', (t) => {
  const x = (l2.x0 + l2.x1) / 2;
  const phases = [];
  for (let at = 0; at < 2 * SW.l2PeriodMs; at += 250) phases.push(at);
  const results: { at: number; y: number; ok: boolean }[] = [];
  for (const at of phases) {
    const w = worldAt(level, at);
    const y = w.boxNow('sw_l2')!.max[1];
    let ok = false;
    for (const delay of [0, 2, 4]) {
      const r = hop(level, { start: [x, y + 0.3, l2.z0 + 2.5], dir: [0, -1], sprint: false, delay, hold: true }, { world: w, seconds: 2.5 });
      if (r.stood.some((id) => TOP.has(id))) ok = true;
    }
    results.push({ at, y, ok });
  }
  const good = results.filter((r) => r.ok);
  assert.ok(good.length > 0, 'a jump from the platform reaches the top at some times');
  // every success happens with the platform high (within 2 m of the top: a mantle or a jump over the 2 m gap); every time it is low fails
  for (const r of good) assert.ok(r.y >= 22, `a jump at ${r.at} ms, from y ${r.y.toFixed(1)}, reached the top`);
  const share = good.length / results.length;
  assert.ok(share > 0.1 && share < 0.5, `the window is ${(share * 100).toFixed(0)}% of the cycle`);
  for (const r of results.filter((q) => q.y < 21)) assert.ok(!r.ok, `a jump at ${r.at} ms, from y ${r.y.toFixed(1)}`);
  // the window, in seconds, and the rest at the top
  const windowS = (good.length * 0.25).toFixed(2);
  t.diagnostic(`L2: from ${results.length} phases of the 18 s cycle, a walk jump from the platform reaches the top at ${good.length} (${windowS} s of the cycle, the platform y ${Math.min(...good.map((r) => r.y)).toFixed(1)}..${Math.max(...good.map((r) => r.y)).toFixed(1)}; the rest at the top is ${SW.dwellMs / 1000} s)`);
});

// --- the pusher ---------------------------------------------------------------------------------------------------------------------------

test('the pusher: a player standing in its way is pushed over the terrace\'s edge and lands on the island 12 m below; with it retracted the strip is clear', (t) => {
  const sx = (lower.x1 + upper.x1) / 2;
  const s = new Sim(level, [sx, 14, (pusher.z0 + pusher.z1) / 2]);
  s.settle();
  assert.equal(s.p.groundBox, 'sw_lock');
  // the pusher is retracted for 2.2 s, then it moves out over 3.3 s: stand still
  let outAt = -1;
  for (let i = 0; i < 60 * 12; i++) {
    s.step();
    if (outAt < 0 && s.p.feet[0] > lower.x1) outAt = i;
    if (outAt >= 0 && s.p.grounded && s.p.feet[1] < 13) break;
  }
  assert.ok(outAt > 0, 'it was pushed off the edge');
  assert.equal(s.count('respawn'), 0, 'no crush: it is pushed, not crushed');
  assert.equal(s.p.groundBox, 'sw_isl_s', 'it lands on the island');
  assert.equal(s.p.feet[1], 2);
  t.diagnostic(`pusher: a player standing still at the strip's middle is pushed off after ${(outAt / 60).toFixed(1)} s and falls 12 m onto the island, no respawn`);
  // retracted: the strip is free (a sweep along it at time 0 finds the wall's slot closed)
  const w = new OpenWorld(level);
  const pu = w.boxNow('sw_pusher')!;
  assert.equal(pu.max[0], upper.x1, 'retracted, it is inside the slot');
});

test('falls from the terrace land on the island: every point 1 m outside the lower block\'s edge has the island below it', () => {
  const w = new OpenWorld(level);
  const ring: V3[] = [];
  for (let x = lower.x0; x <= lower.x1; x += 2) ring.push([x, 14, lower.z0 - 1], [x, 14, lower.z1 + 1]);
  for (let z = lower.z0; z <= lower.z1; z += 2) ring.push([lower.x0 - 1, 14, z], [lower.x1 + 1, 14, z]);
  for (const p of ring) {
    const hits = w.query([p[0], -10, p[2]], [p[0], 13, p[2]]).filter((b) => b.group === null);
    const top = Math.max(...hits.map((b) => b.max[1]), -Infinity);
    assert.ok(top === 2 || top === 1, `below (${p[0]}, ${p[2]}) the highest box top is ${top}`);
  }
});

// --- random input ---------------------------------------------------------------------------------------------------------------------

const starts: [string, V3][] = [
  ['the bank', [-50, 2, 28]],
  ['the terrace', [-102, 14, 56]],
];
const total = { respawns: 0, probes: 0, runs: 0, events: {} as Record<string, number> };
for (const [name, at] of starts)
  for (const seed of [1, 2])
    test(`soundness: seed ${seed}, 60 s of random input from ${name}`, (t) => {
      const r = soundnessRun(level, seed * 1000 + 20 + starts.findIndex((s) => s[0] === name), at, 60, `SW ${name} seed ${seed}`);
      t.diagnostic(`${name} seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} not-stuck probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}`);
      assert.ok(r.probes >= 1, 'at least one stuck probe ran');
      total.respawns += r.respawns;
      total.probes += r.probes;
      total.runs++;
      for (const [k, v] of Object.entries(r.events)) total.events[k] = (total.events[k] ?? 0) + v;
    });

test('soundness: the random input in SW exercised jumps, swings and falls', (t) => {
  t.diagnostic(`${total.runs} runs of 60 s: ${total.respawns} respawns, ${total.probes} probes, events ${JSON.stringify(total.events)}`);
  assert.equal(total.runs, starts.length * 2, 'the runs above ran first');
  assert.ok((total.events.jump ?? 0) > 0 && (total.events.swingStart ?? 0) > 0, `the random input exercised jumps and swings: ${JSON.stringify(total.events)}`);
});
