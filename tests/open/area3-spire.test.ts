// The spire's ascent (the finale): a square helix of stair flights round the shaft, from the plaza to the crown.
// - the data: 20 sides, risers of 0.45 m, the sizes of the gaps, the first flight folded up and its handle needing four keystones;
// - the bot: from the plaza to the goal with the four keystones given, and the crane on the outrigger;
// - the ablation: with the base handle not turned (four keystones in hand, or fewer and the handle refused as 'locked'), nothing reaches
//   any landing above the first flight: jump sweeps from the plaza, climb attempts at the folded flight and the shaft, pumped swings from every ring;
// - the sections: each gap is the size it should be, a fall from it lands on the loop below, each swing ring skips only its own section;
// - soundness: random input from two points on the helix.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { giveKeystones, runRoute } from '../../src/open/bot.ts';
import { GAP_SPRINT_DIRECT, GAP_WALK_MANTLE, WALL_WITH_JUMP } from '../../src/open/envelope.ts';
import { SPIRE, SPIRE_SIDES, area3, spireHeights } from '../../src/open/levels/area3.ts';
import { GRAVITY, JUMP_SPEED, PlayerState, idleInput, stepPlayer } from '../../src/open/physics.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { climbAttempt, describe, posedWorld, pumpedSwings, soundnessRun, sweep } from './area3-helpers.ts';
import { craneSpire, spirePoint, spireRoute, SPIRE_HANDLE_AT, SPIRE_SWING_RELEASE } from '../../tools/open/area3-routes.ts';

const DT = 1 / 60;
const APEX = (JUMP_SPEED * JUMP_SPEED) / (2 * GRAVITY);
/** The level (it has its four keystones), and a world that has n of them in hand. */
const lv4 = area3;
const fresh = (n: number): OpenWorld => {
  const w = new OpenWorld(lv4);
  giveKeystones(w, n);
  return w;
};
const box = (id: string): BoxDef => {
  const b = area3.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
const id2 = (n: number): string => String(n).padStart(2, '0');
const hs = spireHeights();
/** A narrower grid of pumped swings than the default (taps 0-5, pumping up to 5 s, six release times): the reach is the same, the test is four times quicker. */
const QUICK = { taps: [0, 1, 3, 5], pump: [0, 3, 5], releases: [0, 2, 4, 6, 8, 10] };
/** Everything on the spire: its helix, the shaft and the crown: standing on any of them is being on the spire. */
const ON_SPIRE = (id: string): boolean => /^sp_|^spire$|^crown$/.test(id);
/** The side of a helix box (`sp_07_f03` is on side 7), or -1. */
const sideOf = (id: string): number => (/^sp_(\d\d)_/.exec(id) ? Number(/^sp_(\d\d)_/.exec(id)![1]) : -1);
/** The extent of a box along the way up of side `side` (t): -8 at the start corner's far edge, 8 at the end corner's. */
function along(side: number, b: BoxDef): [number, number] {
  switch (side % 4) {
    case 0:
      return [b.min[0], b.max[0]];
    case 1:
      return [-b.max[2], -b.min[2]];
    case 2:
      return [-b.max[0], -b.min[0]];
    default:
      return [b.min[2], b.max[2]];
  }
}

// --- the data ---------------------------------------------------------------------------------------------------------------------------

test('the helix: five loops of four sides, stairs of 0.45 m risers, 4.5 m a flight, up to 78 under the crown at 85', (t) => {
  assert.equal(SPIRE_SIDES.length, 20);
  const flights = SPIRE_SIDES.map((_, s) => area3.boxes.filter((b) => new RegExp(`^sp_${id2(s)}_f\\d\\d$`).test(b.id)));
  // sides with a flight: plain, walk gap, clock (the shuttle lifts), and the first flight; none on a sprint side or a swing side
  const rising = SPIRE_SIDES.map((sec) => sec === 'p' || sec === 'W');
  flights.forEach((f, s) => assert.equal(f.length, rising[s] ? SPIRE.steps : 0, `side ${s} (${SPIRE_SIDES[s]}) has ${f.length} steps`));
  for (const f of flights.filter((x) => x.length > 0)) {
    f.sort((a, b) => a.id.localeCompare(b.id));
    for (let i = 1; i < f.length; i++) assert.ok(Math.abs(f[i].max[1] - f[i - 1].max[1] - 0.45) < 1e-6, `${f[i].id}: riser ${f[i].max[1] - f[i - 1].max[1]}`);
    assert.ok(Math.abs(f[f.length - 1].max[1] - f[0].max[1] - 9 * 0.45) < 1e-6);
  }
  assert.equal(flights.filter((f) => f.length > 0).length, 15, 'fifteen stair flights (the sixteenth rise is the sliding block)');
  // the heights after each side, and the last landing under the crown
  assert.equal(hs[19], 78);
  assert.equal(box('sp_19_a').max[1], 78);
  assert.equal(box('crown').max[1], 85);
  assert.equal(box('spire').max[1], 84);
  assert.deepEqual(box('crown').min.slice(0, 1).concat(box('crown').max.slice(0, 1)), [-8, 8], 'the crown covers the ring: the last flights are under it');
  // the ring: every helix box lies 5..8 m from the axis (the outriggers and the shelf are beams out of the shaft)
  for (const b of area3.boxes.filter((x) => /^sp_/.test(x.id) && !/_(o|shelf)$|^sp_19_bal/.test(x.id))) {
    const r = Math.max(Math.abs(b.min[0]), Math.abs(b.max[0]), Math.abs(b.min[2]), Math.abs(b.max[2]));
    assert.ok(r <= 8.02 + 1e-9, `${b.id} reaches ${r} m from the axis`);
  }
  // landings: every loop has a corner landing at least once (here: every side has one at its end, 3 x 3 m or more, except as the sides of the swing and the zip say)
  for (let loop = 0; loop < 5; loop++) {
    const corners = area3.boxes.filter((b) => sideOf(b.id) >= loop * 4 && sideOf(b.id) < loop * 4 + 4 && !/_f\d\d$|_(o|r\d|shelf|k|balr\d)$/.test(b.id) && along(sideOf(b.id), b)[1] === 8 && b.max[2] - b.min[2] >= 3 - 1e-9 && b.max[0] - b.min[0] >= 3 - 1e-9);
    assert.ok(corners.length >= 3, `loop ${loop} has ${corners.length} corner landings`);
  }
  t.diagnostic(`${area3.boxes.filter((b) => b.id.startsWith('sp_')).length} boxes in the helix, heights after each side: ${hs.join(' ')}`);
});

test('the first flight is folded up against the plaza and its handle at the base needs the four keystones; the first landing is 4.5 m above the plaza', () => {
  const g = area3.groups.find((x) => x.id === 'g_sp');
  assert.ok(g && g.kind === 'turn', 'a turn group');
  assert.equal(g.initial, 1, 'it starts folded');
  const flight = area3.boxes.filter((b) => b.group === 'g_sp');
  assert.equal(flight.length, 10, 'the ten steps of side 0');
  const h = area3.handles.find((x) => x.id === 'h_sp')!;
  assert.equal(h.controls, 'g_sp');
  assert.equal(h.requires, 4);
  assert.ok(h.at[1] - 6 < 2 && Math.hypot(h.at[0] - SPIRE_HANDLE_AT[0], h.at[2] - SPIRE_HANDLE_AT[2]) < 1.5, `the handle stands on the plaza at the spire's base: ${JSON.stringify(h.at)}`);
  const landing = box('sp_00_a');
  assert.equal(landing.max[1] - box('plaza').max[1], 4.5);
  assert.ok(landing.max[1] - box('plaza').max[1] >= WALL_WITH_JUMP + 0.8, 'out of reach of a jump + mantle by 0.8 m or more');
  // folded, the flight stands against the plaza as a wall of 4 m or more, west of the ring; lowered, it is the stair
  const w = posedWorld(area3, 'g_sp', 1);
  assert.equal(w.groupIndex('g_sp'), 1);
  const folded = flight.map((b) => w.boxNow(b.id)!);
  assert.ok(Math.max(...folded.map((b) => b.max[1])) - 6 >= 4, 'the folded flight is a wall of 4 m or more');
  assert.ok(Math.max(...folded.map((b) => b.max[0])) <= -8 + 1e-9, 'west of the ring');
  const low = posedWorld(area3, 'g_sp', 0);
  assert.ok(Math.abs(low.boxNow('sp_00_f10')!.max[1] - 10.5) < 1e-9, 'lowered, the top step is 10.5');
  // every ring of the spire needs the four keystones
  for (const id of ['a_sp1', 'a_sp2', 'a_crown']) assert.equal(area3.anchors.find((a) => a.id === id)!.requires, 4, id);
});

test('the gaps are the sizes of the design: walk gaps 3.5 m, sprint gaps 6 m on 1.6 m treads, swing and clock gaps 10 m; each is level, or the far side is higher', () => {
  for (const [s, sec] of SPIRE_SIDES.entries()) {
    const side = s % 4;
    const nm = (n: string): BoxDef => box(`sp_${id2(s)}_${n}`);
    if (sec === 'W') {
      const gap = along(side, nm('b'))[0] - along(side, nm('a'))[1];
      assert.equal(gap, 3.5, `walk gap of side ${s}`);
      assert.ok(gap <= 4.0, 'a walking jump crosses 4 m');
      assert.equal(nm('a').max[1], nm('b').max[1], 'level');
    }
    if (sec === 'S') {
      const gap = along(side, nm('b'))[0] - along(side, nm('a'))[1];
      assert.equal(gap, SPIRE.sprintGap, `sprint gap of side ${s}`);
      assert.ok(gap > GAP_WALK_MANTLE + 0.3 && gap < GAP_SPRINT_DIRECT - 0.3, `between the walk and the sprint reach: ${gap}`);
      assert.equal(nm('a').max[1], nm('b').max[1], 'level');
      const width = (b: BoxDef): number => (side % 2 === 0 ? b.max[2] - b.min[2] : b.max[0] - b.min[0]);
      assert.ok(width(nm('a')) <= 1.6 + 1e-9 && width(nm('b')) <= 1.6 + 1e-9, 'narrow treads');
    }
    if (sec === 'K' || sec === 'X') {
      // from the first corner's inner edge (t = -5) to the last corner's (t = 5): nothing static between them
      const c = nm('c');
      const gap = along(side, c)[0] + 5;
      assert.equal(gap, 10, `${sec} gap of side ${s}`);
      assert.ok(gap >= 9, 'a gap that needs a thread or a clock is 9 m or more');
      const others = area3.boxes.filter((b) => b.group === undefined && new RegExp(`^sp_${id2(s)}_`).test(b.id) && b.id !== c.id && !/_(o|r\d)$/.test(b.id));
      assert.equal(others.length, 0, `nothing else stands on side ${s}: ${others.map((b) => b.id).join(', ')}`);
    }
  }
  // the clock: a 3 m block that docks 0.3 m from each corner, and lifts 4.5 m
  const k = box('sp_13_k');
  const g = area3.groups.find((x) => x.id === 'g_k');
  assert.ok(g && g.kind === 'clock');
  assert.deepEqual(g.offsets[1].map((v) => Math.round(v * 1e6) / 1e6), [0, 4.5, -6.4].map((v, i) => (i === 2 ? -6.4 : v)));
  assert.ok(Math.abs(k.max[1] - k.min[1] - 0.8) < 1e-9);
});

// --- the bot -------------------------------------------------------------------------------------------------------------------------------

test('route: a bot climbs from the plaza to the goal with the four keystones given: the handle, 20 sides, the sprint gaps, the clock, two swings, the zip onto the crown', (t) => {
  const world = fresh(4);
  let rode = 0;
  let rodeTo = -Infinity;
  const r = runRoute(lv4, spireRoute(), {
    maxSeconds: 400,
    start: [0, 6, 22],
    world,
    observe: (_w, p) => {
      if (p.grounded && p.groundBox === 'sp_13_k') {
        rode++;
        rodeTo = Math.max(rodeTo, p.feet[1]);
      }
    },
  });
  assert.equal(r.ok, true, r.reason);
  assert.equal(world.goalReached, true, 'the goal');
  assert.ok(r.events.some((e) => e.type === 'goal'));
  assert.equal(r.events.filter((e) => e.type === 'respawn').length, 0, 'not a single fall');
  assert.deepEqual(r.events.filter((e) => e.type === 'turnStart').map((e) => (e.type === 'turnStart' ? e.group : '')), ['g_sp'], 'the first flight is turned once');
  assert.deepEqual(r.events.filter((e) => e.type === 'swingStart').map((e) => (e.type === 'swingStart' ? e.anchor : '')), ['a_sp1', 'a_sp2'], 'two swings');
  assert.deepEqual(r.events.filter((e) => e.type === 'zipEnd').map((e) => (e.type === 'zipEnd' ? `${e.anchor}:${e.how}` : '')), ['a_crown:mantle'], 'the zip-mantle onto the crown');
  assert.ok(rode > 60 && rodeTo >= 55.5 + 4.4, `the bot rode the sliding block (${rode} frames) up to ${rodeTo}`);
  assert.ok(r.maxY >= 85 - 1e-9 && r.minY >= 5.9, `y from ${r.minY} to ${r.maxY}`);
  assert.equal(world.keystones, 4);
  t.diagnostic(`spire: ${r.seconds.toFixed(1)} s from the plaza to the goal, y from ${r.minY.toFixed(1)} to ${r.maxY.toFixed(1)}, ${r.events.filter((e) => e.type === 'mantle').length} mantles`);
});

test('route: the same climb with a detour for the crane on the outrigger (side 8) takes it and still reaches the goal', () => {
  const world = fresh(4);
  const r = runRoute(lv4, spireRoute(SPIRE_SIDES.length, true), { maxSeconds: 450, start: [0, 6, 22], world });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('c_spire'), 'the crane is taken on the way');
  assert.equal(world.goalReached, true);
  assert.equal(r.events.filter((e) => e.type === 'respawn').length, 0);
});

test('route: the bot also takes the crane on the outrigger (a jump + mantle from the landing of side 8)', () => {
  const world = fresh(4);
  const r = runRoute(lv4, craneSpire, { maxSeconds: 60, start: [0.5, 37.5, 7.5], world });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('c_spire'));
  assert.equal(r.player.groundBox, 'sp_08_shelf');
  // the shelf is an outrigger: a beam out of the shaft, 2 m over the landing and 3 m up
  const shelf = box('sp_08_shelf');
  assert.equal(shelf.min[2], 5, 'out of the shaft face');
  assert.equal(shelf.max[1] - box('sp_08_a').max[1], 3);
  assert.equal(shelf.min[1] - box('sp_08_a').max[1], 2, 'head room under it');
});

// --- the ablation: the base handle not turned ----------------------------------------------------------------------------------------------

/** The plaza round the spire: the starts of the jump sweeps, 9, 11 and 13 m from the axis, facing it (with a lean either way). */
function plazaSweep(world: OpenWorld): { trials: number; hit: string[] } {
  let trials = 0;
  const hit: string[] = [];
  const faces: [string, (d: number, o: number) => V3, [number, number]][] = [
    ['south', (d, o) => [o, 6, d], [0, -1]],
    ['north', (d, o) => [o, 6, -d], [0, 1]],
    ['east', (d, o) => [d, 6, o], [-1, 0]],
    ['west', (d, o) => [-d, 6, o], [1, 0]],
  ];
  for (const [, at, dir] of faces) {
    const starts: V3[] = [];
    for (const d of [9, 11, 13]) for (const o of [-6, -2, 2, 6]) starts.push(at(d, o));
    const lean = (k: number): [number, number] => (dir[0] === 0 ? [k, dir[1]] : [dir[0], k]);
    const s = sweep(lv4, { starts, dirs: [dir, lean(0.3), lean(-0.3)], world, seconds: 3 });
    trials += s.trials;
    hit.push(...s.reaching(ON_SPIRE).slice(0, 2).map(describe));
  }
  // the first landing's surroundings: from the west along the folded flight, and from the south towards the first landing
  const west = sweep(lv4, { starts: [-20, -17, -14, -11].map((x) => [x, 6, 6.5] as V3), dirs: [[1, 0], [1, 0.3], [1, -0.3]], world, seconds: 3 });
  const south = sweep(lv4, { starts: [-2, 1, 4, 7].flatMap((x) => [9, 12].map((z) => [x, 6, z] as V3)), dirs: [[0, -1], [0.2, -1], [-0.2, -1]], world, seconds: 3 });
  trials += west.trials + south.trials;
  hit.push(...west.reaching(ON_SPIRE).slice(0, 2).map(describe), ...south.reaching(ON_SPIRE).slice(0, 2).map(describe));
  return { trials, hit };
}

/** Climb attempts at the folded flight, the first landing's face and the shaft, from the plaza. */
function plazaClimbs(world: OpenWorld): { attempts: number; maxY: number; stood: string[] } {
  const targets: [V3, [number, number]][] = [
    // the folded flight (x -12.5..-8, z 5..8, up to 11): from the east, the west and the south
    [[-5, 6, 6.5], [-1, 0]], [[-3, 6, 7.2], [-1, 0]], [[-3, 6, 5.5], [-1, 0]],
    [[-17, 6, 6.5], [1, 0]], [[-16, 6, 7.5], [1, 0]], [[-16, 6, 5.5], [1, 0]],
    [[-10, 6, 11], [0, -1]], [[-8.6, 6, 11], [0, -1]], [[-11.5, 6, 11], [0, -1]],
    // the first landing's south face (z 8, 4.5 m up)
    [[-1, 6, 11], [0, -1]], [[2, 6, 11], [0, -1]], [[5, 6, 11], [0, -1]], [[7.5, 6, 11], [0, -1]],
    // the shaft: from the north, east and west of it, and diagonally
    [[0, 6, -10], [0, 1]], [[10, 6, 0], [-1, 0]], [[-10, 6, 0], [1, 0]], [[8, 6, -9], [-1, 1]], [[-9, 6, -9], [1, 1]],
  ];
  let attempts = 0;
  let maxY = -Infinity;
  const stood = new Set<string>();
  for (const [start, dir] of targets)
    for (const sprint of [false, true])
      for (const hold of [0.15, 0.45])
        for (const firstAt of [0, 12, 24])
          for (const period of [24, 50]) {
            const r = climbAttempt(lv4, start, dir, { sprint, period, hold, firstAt, seconds: 4, world });
            attempts++;
            maxY = Math.max(maxY, r.maxY);
            for (const id of r.stood) stood.add(id);
          }
  return { attempts, maxY, stood: [...stood] };
}

/** The rings within a pumped swing's reach (36 m) of the helix's lower part (the first loop), and pumped swings from every place on the plaza and the arrival that can take them. */
function ringSwings(level: typeof lv4, world: OpenWorld): { rings: string[]; trials: number; takers: Record<string, number>; reached: string[] } {
  const lower = level.boxes.filter((b) => /^sp_0[0-3]_/.test(b.id));
  const near = (a: V3): boolean => lower.some((b) => Math.hypot(Math.max(b.min[0] - a[0], 0, a[0] - b.max[0]), Math.max(b.min[1] - a[1], 0, a[1] - b.max[1]), Math.max(b.min[2] - a[2], 0, a[2] - b.max[2])) <= 36);
  const rings = level.anchors.filter((a) => near(a.at));
  // where the player can stand: the plaza, the arrival bridge and the corner stubs (everything but the helix and the quarters beyond)
  const places = level.boxes.filter((b) => b.group === undefined && ['plaza', 'hb_ne', 'hb_sw'].includes(b.id) || /^ab_|^arr$/.test(b.id));
  const takers: Record<string, number> = {};
  const reached = new Set<string>();
  let trials = 0;
  for (const a of rings) {
    const starts: V3[] = [];
    for (const b of places)
      for (let x = b.min[0] + 1; x <= b.max[0] - 1; x += 2.5)
        for (let z = b.min[2] + 1; z <= b.max[2] - 1; z += 2.5)
          if (world.anchorReach([x, b.max[1] + 1.3, z], a.id).ok) starts.push([x, b.max[1], z]);
    takers[a.id] = starts.length;
    if (starts.length === 0) continue;
    const sel = starts.filter((_, i) => i % Math.ceil(starts.length / 6) === 0);
    const targets: V3[] = [[0, 10.5, 6.5], [3, 15, -6.5], [-6.5, 24, 3], [0, 33, 6.5], [0, 85, 0]];
    const r = pumpedSwings(level, a.id, sel, targets, world, QUICK);
    trials += r.trials;
    for (const id of r.stood.keys()) if (ON_SPIRE(id)) reached.add(id);
  }
  return { rings: rings.map((a) => a.id), trials, takers, reached: [...reached] };
}

test('spire ablation: with the handle not turned (four keystones in hand), nothing reaches any landing above the first flight', (t) => {
  const world = fresh(4);
  assert.equal(world.groupIndex('g_sp'), 1, 'the flight is folded');
  const j = plazaSweep(world);
  assert.deepEqual(j.hit, [], `a jump reached ${j.hit.join('; ')}`);
  assert.ok(j.trials >= 4000, `${j.trials} jumps`);
  const c = plazaClimbs(world);
  assert.deepEqual(c.stood.filter(ON_SPIRE), [], 'a climb reached the spire');
  assert.ok(c.maxY <= 6 + APEX + 0.6, `the highest a bot got at the folded flight, the landing's face and the shaft: ${c.maxY} (a jump: ${6 + APEX})`);
  const s = ringSwings(lv4, world);
  assert.deepEqual(s.reached, [], `a pumped swing reached ${s.reached.join(', ')}`);
  assert.ok(s.rings.includes('a_sp1') && s.rings.includes('a_arch'), 'a_sp1 and a_arch of the arrival (30 m from the first loop; 36 m is the reach of a pumped swing) are in the sweep');
  t.diagnostic(`handle not turned: ${j.trials} jumps from the plaza and ${c.attempts} climb attempts (highest feet y ${c.maxY.toFixed(2)}) reach nothing; rings within 36 m of the first loop: ${s.rings.join(', ')}; places that can take them: ${JSON.stringify(s.takers)}, ${s.trials} pumped swings`);
  // control: the same sweep and the same climbs with the flight lowered get onto the helix (so a sweep that finds nothing means something)
  const lowered = posedWorld(lv4, 'g_sp', 0);
  giveKeystones(lowered, 4);
  const cj = sweep(lv4, { starts: [[-20, 6, 6.5]], dirs: [[1, 0]], sprint: [false], delays: [0], holds: [true], world: lowered, seconds: 6 });
  assert.equal(cj.reaching((id) => id === 'sp_00_a').length, 1, 'with the flight down the walk reaches the first landing');
});

test('spire ablation: the handle with fewer than four keystones is refused as locked, and the same sweeps, climbs and swings reach nothing', (t) => {
  for (const n of [0, 2, 3]) {
    const world = fresh(n);
    const r = runRoute(lv4, [{ kind: 'go', to: SPIRE_HANDLE_AT, tol: 0.4, stop: true }, { kind: 'turn', dir: -1 }], { maxSeconds: 30, start: [0, 6, 22], world });
    assert.equal(r.ok, false);
    assert.match(r.reason, /refused: locked/, `${n} keystones: ${r.reason}`);
    const refused = r.events.find((e) => e.type === 'refused');
    assert.ok(refused && refused.type === 'refused' && refused.reason === 'locked' && refused.handle === 'h_sp' && refused.group === 'g_sp');
    assert.equal(world.groupIndex('g_sp'), 1, 'still folded');
    assert.equal(world.keystones, n);
  }
  // and with four it is turned, by the same bot
  const four = fresh(4);
  const ok = runRoute(lv4, [{ kind: 'go', to: SPIRE_HANDLE_AT, tol: 0.4, stop: true }, { kind: 'turn', dir: -1 }], { maxSeconds: 30, start: [0, 6, 22], world: four });
  assert.equal(ok.ok, true, ok.reason);
  assert.equal(four.groupIndex('g_sp'), 0, 'lowered');
  // with three keystones: the jumps, the climbs and the pumped swings (the rings are locked too)
  const three = fresh(3);
  const j = plazaSweep(three);
  assert.deepEqual(j.hit, []);
  const c = plazaClimbs(three);
  assert.deepEqual(c.stood.filter(ON_SPIRE), []);
  const s = ringSwings(lv4, three);
  assert.deepEqual(s.reached, []);
  // the spire's own rings need the four keystones (a_arch, the arrival's teaching ring, needs none)
  const locked = Object.entries(s.takers).filter(([id]) => (lv4.anchors.find((a) => a.id === id)?.requires ?? 0) > 0);
  assert.ok(locked.length > 0 && locked.every(([, n]) => n === 0), 'with three keystones no ring that asks for four can be taken at all');
  t.diagnostic(`fewer than 4 keystones: the handle is refused as locked with 0, 2 and 3; ${j.trials} jumps, ${c.attempts} climbs reach nothing`);
});

test('spire ablation: the rings are protected by their short range: with the default 30 m range a pumped swing from the plaza would reach the helix (the control)', (t) => {
  // the real level: a_sp1 hangs 27 m above the plaza with a range of 11 m: nothing on the plaza takes it
  const real = ringSwings(lv4, fresh(4));
  assert.equal(real.takers['a_sp1'], 0, 'a_sp1 cannot be taken from the plaza, the arrival or the stubs');
  // the control: the same ring with the default range is taken from the plaza, and a pumped swing lands on the helix: the range is what keeps it out
  const wide = { ...lv4, anchors: lv4.anchors.map((a) => (/^a_sp/.test(a.id) ? { ...a, range: undefined } : a)) };
  const w = new OpenWorld(wide);
  giveKeystones(w, 4);
  const s = ringSwings(wide, w);
  assert.ok(s.takers['a_sp1'] > 0, 'with the default range the plaza takes a_sp1');
  assert.ok(s.reached.length > 0, 'and a pumped swing from it lands on the spire');
  t.diagnostic(`a_sp1 with the default range: ${s.takers['a_sp1']} places on the plaza take it, and the pumped swings stand on ${s.reached.length} helix boxes (e.g. ${s.reached.slice(0, 4).join(', ')}); with its real range 11: none`);
});

// --- the sections --------------------------------------------------------------------------------------------------------------------------------

test('the sprint gaps: sprinting and holding into the far tread crosses at every delay; walking never does', (t) => {
  let crossed = 0;
  let walked = 0;
  for (const s of [4, 14]) {
    const side = s % 4;
    const y = hs[s - 1];
    const narrow = SPIRE.lo + SPIRE.narrow / 2;
    // the run-up: the first corner (3 m deep) and the first tread
    const starts: V3[] = [-7.5, -6.5, -5.8, -5.3, -4.2].map((tt) => spirePoint(side, tt, narrow, y));
    const dir = [[1, 0], [0, -1], [-1, 0], [0, 1]][side] as [number, number];
    const far = (id: string): boolean => id === `sp_${id2(s)}_b` || id === `sp_${id2(s)}_c`;
    const walk = sweep(lv4, { starts, dirs: [dir], sprint: [false], phases: [0, 0.03, 0.06, 0.1], seconds: 4 });
    assert.equal(walk.reaching(far).length, 0, `side ${s}: a walking jump reached the far tread: ${walk.reaching(far).slice(0, 2).map(describe).join('; ')}`);
    const run = sweep(lv4, { starts, dirs: [dir], sprint: [true], holds: [true], phases: [0, 0.03, 0.06, 0.1], seconds: 4 });
    const miss = run.results.filter((r) => !r.stood.some(far));
    assert.equal(miss.length, 0, `side ${s}: ${miss.length} of ${run.trials} sprint jumps missed: ${miss.slice(0, 2).map(describe).join('; ')}`);
    walked += walk.trials;
    crossed += run.trials;
  }
  t.diagnostic(`sprint gaps (6 m, 1.6 m treads): walking reaches 0 of ${walked}; sprinting and holding reaches ${crossed} of ${crossed}`);
});

test('the walk gaps: a walking jump holding into the far side crosses 3.5 m at every delay', (t) => {
  let n = 0;
  for (const s of [1, 11]) {
    const side = s % 4;
    const y = hs[s];
    const starts: V3[] = [0.1, 0.5, 1.0].map((tt) => spirePoint(side, tt, 6.5, y));
    const dir = [[1, 0], [0, -1], [-1, 0], [0, 1]][side] as [number, number];
    const r = sweep(lv4, { starts, dirs: [dir], sprint: [false], holds: [true], phases: [0, 0.03, 0.06, 0.1], seconds: 4 });
    const miss = r.results.filter((x) => !x.stood.includes(`sp_${id2(s)}_b`));
    assert.equal(miss.length, 0, `side ${s}: ${miss.length} of ${r.trials} missed: ${miss.slice(0, 2).map(describe).join('; ')}`);
    n += r.trials;
  }
  t.diagnostic(`walk gaps (3.5 m): ${n} walking jumps cross`);
});

/** A swing along the gap of side `s` from the first corner: hold the thread, steer to the far corner, let go after `rel` seconds; the id stood on. */
function swingFrom(s: number, startT: number, w0: number, rel: number): string {
  const side = s % 4;
  const h = hs[s - 1];
  const w = fresh(4);
  const p = new PlayerState(spirePoint(side, startT, w0, h), 0);
  for (let i = 0; i < 10; i++) stepPlayer(w, p, idleInput(), DT);
  const tgt = spirePoint(side, 6.5, 6.5, h);
  const frames = Math.round(rel * 60);
  for (let i = 0; i < 900; i++) {
    const held = i < frames;
    const dx = tgt[0] - p.feet[0];
    const dz = tgt[2] - p.feet[2];
    const d = Math.hypot(dx, dz) || 1;
    stepPlayer(w, p, { ...idleInput(), move: [dx / d, dz / d], swingHeld: held, swingTarget: held ? `a_sp${s === 6 ? 1 : 2}` : null, sprint: !held }, DT);
    if (p.grounded && p.mode === 'move' && i > 5) return p.groundBox ?? '';
    if (p.feet[1] < h - 40) return 'fell';
  }
  return 'timeout';
}

test('the swing gaps (10 m): no jump crosses them, and the swing crosses for a window of release times of about a second', (t) => {
  for (const s of [6, 16]) {
    const side = s % 4;
    const y = hs[s - 1];
    const far = `sp_${id2(s)}_c`;
    const starts: V3[] = [-8, -7.2, -6.5, -5.6].flatMap((tt) => [5.5, 6.5, 7.5].map((w) => spirePoint(side, tt, w, y)));
    const dir = [[1, 0], [0, -1], [-1, 0], [0, 1]][side] as [number, number];
    const lean = (k: number): [number, number] => (dir[0] === 0 ? [k, dir[1]] : [dir[0], k]);
    const jumps = sweep(lv4, { starts, dirs: [dir, lean(0.2), lean(-0.2)], phases: [0, 0.05], seconds: 4 });
    assert.equal(jumps.reaching((id) => id === far).length, 0, `side ${s}: a jump crossed: ${jumps.reaching((id) => id === far).slice(0, 2).map(describe).join('; ')}`);
    // and a pumped swing from a ring of the other side of the loop does not matter: the swing from this ring lands on the far corner
    let landed = 0;
    let tries = 0;
    for (let rel = 0.3; rel <= 3.5; rel += 0.1) {
      tries++;
      if (swingFrom(s, -5.6, 6.5, rel) === far) landed++;
    }
    assert.ok(landed >= 8, `side ${s}: the swing lands on the far corner for ${landed} of ${tries} release times`);
    t.diagnostic(`side ${s}: ${jumps.trials} jumps never cross the 10 m; the swing lands on the far corner for ${landed} of ${tries} release times (0.1 s apart), the route releases at t = ${SPIRE_SWING_RELEASE}`);
  }
  // letting go too early drops to the loop below: it is a swing, not a walk
  const early = swingFrom(6, -5.6, 6.5, 0.4);
  assert.ok(sideOf(early) >= 0 && box(early).max[1] < hs[5] - 3, `letting go after 0.4 s lands on ${early}`);
});

test('the sliding block: no jump crosses the 10 m at any time of its cycle, and the bot is carried from the first corner to the last, 4.5 m up', (t) => {
  const s = 13;
  const side = 1;
  const y = hs[s - 1];
  const starts: V3[] = [-7.5, -6.5, -5.6].flatMap((tt) => [5.5, 6.5, 7.5].map((w) => spirePoint(side, tt, w, y)));
  let trials = 0;
  let carried = 0;
  for (const ms of [0, 1000, 2500, 3500, 5000, 6500]) {
    const w = fresh(4);
    for (let i = 0; i < Math.round(ms / 1000 / DT); i++) w.step(DT);
    const jumps = sweep(lv4, { starts, dirs: [[0, -1], [0.2, -1]], phases: [0, 0.05], world: w, seconds: 3 });
    trials += jumps.trials;
    // a jump that lands on the block is carried by it: that is the way across. No jump gets to the far corner without it.
    const without = jumps.results.filter((r) => r.stood.includes(`sp_${id2(s)}_c`) && !r.stood.includes(`sp_${id2(s)}_k`));
    assert.equal(without.length, 0, `the far corner was reached by a jump at ${ms} ms: ${without.slice(0, 2).map(describe).join('; ')}`);
    carried += jumps.results.filter((r) => r.stood.includes(`sp_${id2(s)}_c`) && r.stood.includes(`sp_${id2(s)}_k`)).length;
  }
  assert.ok(carried > 0, 'and some of the jumps onto the block are carried across (so the sweep can find it)');
  t.diagnostic(`clock side: ${trials} jumps at six times of the cycle never reach the far corner without the block; ${carried} jumps onto it were carried there`);
});

test('a fall from every gap lands on the loop below, at most one loop (18 m) down', (t) => {
  const gaps: Record<string, [number, number]> = { W: [1.5, 5], S: [-3, 3], K: [-5, 5], X: [-5, 5] };
  const lines: string[] = [];
  for (const [s, sec] of SPIRE_SIDES.entries()) {
    if (!gaps[sec]) continue;
    const [t0, t1] = gaps[sec];
    const side = s % 4;
    const from = sec === 'W' ? hs[s] : hs[s - 1];
    let worst = Infinity;
    let on = '';
    for (let tt = t0 + 0.25; tt < t1; tt += 0.5)
      for (const w of [5.4, 6.5, 7.6]) {
        const world = fresh(4);
        const p = new PlayerState(spirePoint(side, tt, w, from + 0.2), 0);
        for (let i = 0; i < 1200 && !p.grounded && p.feet[1] > -30; i++) stepPlayer(world, p, idleInput(), DT);
        if (p.feet[1] < worst) {
          worst = p.feet[1];
          on = p.groundBox ?? 'nothing';
        }
        assert.ok(p.groundBox !== null && p.feet[1] > -30, `side ${s}: a fall at t ${tt}, w ${w} found nothing`);
      }
    assert.ok(from - worst <= 18 + 1e-6, `side ${s} (${sec}): the worst fall is ${(from - worst).toFixed(1)} m, onto ${on}`);
    assert.ok(on === 'plaza' ? s < 4 : ON_SPIRE(on), `side ${s} (${sec}): the worst fall lands on ${on}`);
    lines.push(`${s}${sec} ${(from - worst).toFixed(1)}`);
  }
  t.diagnostic(`worst fall (m) from each gap: ${lines.join(', ')}`);
});

// --- the swing rings skip only their own section ----------------------------------------------------------------------------------------------

test('each swing ring skips only its own section, even pumped: reeled in and pumped swings from every place that takes it stand on nothing past the sides after it', (t) => {
  const w = fresh(4);
  const lines: string[] = [];
  for (const [ring, s] of [['a_sp1', 6], ['a_sp2', 16]] as [string, number][]) {
    // where the ring can be taken from: the tops of every static box, sampled
    const starts: V3[] = [];
    const takers = new Set<string>();
    for (const b of area3.boxes.filter((x) => x.group === undefined && ON_SPIRE(x.id))) {
      const nx = Math.max(1, Math.min(6, Math.round((b.max[0] - b.min[0]) / 1.5)));
      const nz = Math.max(1, Math.min(6, Math.round((b.max[2] - b.min[2]) / 1.5)));
      for (let i = 0; i < nx; i++)
        for (let j = 0; j < nz; j++) {
          const at: V3 = [b.min[0] + ((b.max[0] - b.min[0]) * (i + 0.5)) / nx, b.max[1], b.min[2] + ((b.max[2] - b.min[2]) * (j + 0.5)) / nz];
          if (w.anchorReach([at[0], at[1] + 1.3, at[2]], ring).ok) {
            starts.push(at);
            takers.add(b.id);
          }
        }
    }
    // only boxes of the side with the ring and the three sides around it can take it: nothing of the loop below
    for (const id of takers) assert.ok(Math.abs(sideOf(id) - s) <= 2 && !/_o$/.test(id) || sideOf(id) < 0, `${ring} can be taken from ${id}`);
    const sel = starts.filter((_, i) => i % Math.ceil(starts.length / 6) === 0);
    // targets: the middle of every side from two below the ring's to five above it
    const mids: [number, number][] = [[3, 6.5], [6.5, -3], [-3, -6.5], [-6.5, 3]];
    const targets: V3[] = [];
    for (let k = s - 2; k <= s + 5; k += 1) targets.push([mids[k % 4][0], hs[k], mids[k % 4][1]]);
    const r = pumpedSwings(lv4, ring, sel, targets, w, QUICK);
    // the next section after the ring's own: nothing of it or beyond may be stood on (the plain sides between are the swing's reach), nor the crown
    const next = SPIRE_SIDES.findIndex((sec, k) => k > s && sec !== 'p');
    const lastOk = next < 0 ? 19 : next - 1;
    const beyond = [...r.stood.keys()].filter((id) => sideOf(id) > lastOk || id === 'crown' || id === 'spire' || id === 'sp_19_bal');
    assert.deepEqual(beyond, [], `${ring}: a pumped swing stood on ${beyond.join(', ')}: ${beyond.slice(0, 1).map((id) => r.stood.get(id)).join('; ')}`);
    assert.ok(r.stood.has(`sp_${id2(s)}_c`), `${ring}: it does reach the far corner, which is what it is for`);
    const high = Math.max(...[...r.stood.keys()].filter((id) => sideOf(id) >= 0).map((id) => area3.boxes.find((b) => b.id === id)!.max[1]));
    lines.push(`${ring}: ${r.trials} pumped swings from ${sel.length} places (${[...takers].length} boxes take it): the highest landing ${high.toFixed(2)} (ring at ${(hs[s - 1] + 6.5).toFixed(1)}), nothing from side ${lastOk + 1} on, which is the next section${next < 0 ? ' (none: the crown)' : ''}`);
  }
  t.diagnostic(lines.join('; '));
});

test('the zip-mantle onto the crown: only the last landing and its balcony take it (range 12 m); from the balcony it lands on the crown, from below it is out of range', () => {
  const w = fresh(4);
  const ring = area3.anchors.find((a) => a.id === 'a_crown')!;
  assert.equal(ring.range, 12);
  const takers = new Set<string>();
  for (const b of area3.boxes.filter((x) => x.group === undefined && ON_SPIRE(x.id)))
    for (let x = b.min[0] + 0.3; x <= b.max[0] - 0.3; x += 1.5)
      for (let z = b.min[2] + 0.3; z <= b.max[2] - 0.3; z += 1.5) if (w.anchorReach([x, b.max[1] + 1.3, z], 'a_crown').ok) takers.add(b.id);
  assert.deepEqual([...takers].filter((id) => id !== 'crown').sort(), ['sp_19_a', 'sp_19_bal'], `taken from ${[...takers].join(', ')}`);
  const zipFrom = (at: V3): string[] => {
    const ww = fresh(4);
    const p = new PlayerState(at, 0);
    for (let i = 0; i < 10; i++) stepPlayer(ww, p, idleInput(), DT);
    stepPlayer(ww, p, { ...idleInput(), zipPressed: true, zipTarget: 'a_crown' }, DT);
    const ev: string[] = [];
    for (let i = 0; i < 300 && !(p.grounded && p.mode === 'move' && i > 10); i++) for (const e of stepPlayer(ww, p, idleInput(), DT)) if (e.type === 'zipEnd') ev.push(e.how);
    return [...ev, p.groundBox ?? ''];
  };
  // (the balcony is x -8..-5, z 8..10, with a rail 0.3 m thick round three sides)
  for (const x of [-7.3, -6.5, -5.7]) for (const z of [8.4, 8.9, 9.3]) assert.deepEqual(zipFrom([x, 78, z]), ['mantle', 'crown'], `from the balcony at (${x}, ${z})`);
  // from one landing lower (4.5 m) the ring is out of range
  assert.equal(w.anchorReach([-6.5, 73.5 + 1.3, 9], 'a_crown').ok, false);
});

// --- soundness --------------------------------------------------------------------------------------------------------------------------------

const starts: [string, V3][] = [
  ['the first swing corner (side 6, 28.5 m)', spirePoint(2, -6.5, 6.5, hs[5])],
  ['the sliding block\'s first corner (side 13, 55.5 m)', spirePoint(1, -6.5, 6.5, hs[12])],
];
for (const [name, at] of starts)
  for (const seed of [1, 2])
    test(`soundness: seed ${seed}, 60 s of random input from ${name}, four keystones in hand`, (t) => {
      const r = soundnessRun(area3, seed * 100 + (name.includes('swing') ? 1 : 2), at, 60, `${name} seed ${seed}`, { keystones: 4 });
      t.diagnostic(`${name} seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}`);
      assert.ok(r.probes >= 1, 'at least one stuck probe ran');
    });
