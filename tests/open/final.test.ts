// The final level (src/open/levels/final.ts): the three steps of the game in one open map that reaches down to the street. The data follows the rules;
// the background city's buildings it walks among are the baked plan (final-city.ts); the city's boxes stay clear of the authored ones; every tether flies
// clear of every box; a bot drives the real controller to each seal and up the spire to the gate, and through the whole game in one world; the turntable's
// stair reaches the seal's deck only when it faces north; random input is sound.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRoute, giveKeystones } from '../../src/open/bot.ts';
import { checkLevel } from '../../src/open/check.ts';
import { isOpenLevel, loadOpenLevel } from '../../src/open/levels/index.ts';
import { FINAL_CITY } from '../../src/open/levels/final-city.ts';
import { HOOK_CLEAR, PADS, PAVE_TOP, STREET, TURNTABLE, W2, authoredLevel, final } from '../../src/open/levels/final.ts';
import { planSupports } from '../../src/open/render.ts';
import { PLAYER_H, PLAYER_HALF, TETHER_EDGE } from '../../src/open/physics.ts';
import { pathAt, planSwing } from '../../src/game/swing.ts';
import type { V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { bake } from '../../tools/open/bake-final-city.ts';
import { cityRoute, foldRoute, fullGame, spireRoute, threadRoute } from '../../tools/open/final-routes.ts';
import { posedWorld, soundnessRun } from './area3-helpers.ts';

const count = (events: { type: string }[], type: string): number => events.filter((e) => e.type === type).length;
const overlap = (a: { min: readonly number[]; max: readonly number[] }, b: { min: readonly number[]; max: readonly number[] }, eps = 1e-6): boolean =>
  a.min[0] < b.max[0] - eps && a.max[0] > b.min[0] + eps && a.min[1] < b.max[1] - eps && a.max[1] > b.min[1] + eps && a.min[2] < b.max[2] - eps && a.max[2] > b.min[2] + eps;

// --- the data ---------------------------------------------------------------------------------------------------------------------

test('checkLevel of the final level is clean, and ?stage=final opens it', async () => {
  assert.deepEqual(checkLevel(final), []);
  assert.ok(isOpenLevel('final'));
  assert.equal(await loadOpenLevel('final'), final);
  assert.equal(final.goal.requires, 3);
  assert.deepEqual(final.objectives.filter((o) => o.kind === 'keystone').map((o) => o.id).sort(), ['k_city', 'k_fold', 'k_thread']);
});

test('the baked city matches the plan for the level as authored', () => {
  assert.deepEqual(JSON.parse(JSON.stringify(bake())), JSON.parse(JSON.stringify(FINAL_CITY)), 'run node tools/open/bake-final-city.ts');
  assert.ok(FINAL_CITY.buildings.length >= 30, `${FINAL_CITY.buildings.length} buildings`);
});

test("the city's boxes stay clear of the authored boxes, and of each other", () => {
  const city = final.boxes.filter((b) => b.id.startsWith('city_'));
  const authored = final.boxes.filter((b) => !b.id.startsWith('city_') && b.id !== 'st_ground');
  for (const c of city) for (const a of authored) assert.ok(!overlap(c, a), `${c.id} overlaps ${a.id}`);
  for (let i = 0; i < city.length; i++) for (let j = i + 1; j < city.length; j++) if (city[i].id.slice(0, -2) !== city[j].id.slice(0, -2)) assert.ok(!overlap(city[i], city[j]), `${city[i].id} overlaps ${city[j].id}`);
});

test("the street is paved wherever it is free, and the paving changes nothing of the city's plan", () => {
  const pave = final.boxes.filter((b) => b.id.startsWith('st_pave'));
  assert.ok(pave.every((b) => b.ground && b.look === 'paving' && b.max[1] === PAVE_TOP && PAVE_TOP > STREET), 'paving on the ground, a hair over it');
  const area = pave.reduce((a, b) => a + (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]), 0);
  const city = final.boxes.filter((b) => b.id.endsWith('_w') && b.id.startsWith('city_')).reduce((a, b) => a + (b.max[0] - b.min[0]) * (b.max[2] - b.min[2]), 0);
  assert.ok(area + city > 0.98 * 400 * 290 && area + city < 400 * 290 + 1, `the paving and the footprints cover the street (${area.toFixed(0)} + ${city.toFixed(0)} m2)`);
  for (let i = 0; i < pave.length; i++) for (let j = i + 1; j < pave.length; j++) assert.ok(!overlap(pave[i], pave[j]), `${pave[i].id} overlaps ${pave[j].id}`);
  const withPaving = planSupports(final);
  const without = planSupports(authoredLevel());
  assert.deepEqual(withPaving.keepOut, without.keepOut, 'no keep-out of the paving: the city stands as baked');
  assert.equal(withPaving.piers.length, without.piers.length, 'and no piers under it');
  assert.ok(pave.length < 200, `${pave.length} rectangles`);
});

test('no hook is near a seal of the square, and the spire wants all three seals', () => {
  const seals = final.objectives.filter((o) => o.id === 'k_fold' || o.id === 'k_thread');
  for (const h of final.anchors.filter((a) => a.kind === 'hook'))
    for (const s of seals) assert.ok(Math.hypot(h.at[0] - s.at[0], h.at[2] - s.at[2]) > HOOK_CLEAR, `${h.id} is within ${HOOK_CLEAR} m of ${s.id}`);
  for (const a of final.anchors.filter((x) => x.id.startsWith('a_sp_') || x.id === 'a_crown')) assert.equal(a.requires, 3, a.id);
});

test('every tether flies clear of every box, from either end of its pad', () => {
  const world = new OpenWorld(final);
  const boxes = world.boxesNow();
  for (const t of final.tethers ?? []) {
    const to = final.tethers!.find((x) => x.id === t.to)!;
    const run = Math.hypot(to.at[0] - t.at[0], to.at[2] - t.at[2]);
    const ux = (to.at[0] - t.at[0]) / run;
    const uz = (to.at[2] - t.at[2]) / run;
    for (const along of [-1.5, 0, 1.5]) {
      const a: V3 = [t.at[0] + ux * along, t.at[1], t.at[2] + uz * along];
      const b: V3 = [to.at[0], to.at[1], to.at[2]];
      const path = planSwing(a, b, { leave: Math.max(0.1, TETHER_EDGE - along), arrive: TETHER_EDGE });
      const under = (p: V3) => boxes.filter((bx) => p[0] > bx.min[0] && p[0] < bx.max[0] && p[2] > bx.min[2] && p[2] < bx.max[2] && Math.abs(bx.max[1] - p[1]) < 1e-6).map((bx) => bx.id);
      const floors = new Set([...under(a), ...under(b)]);
      assert.ok(floors.size >= 2, `${t.id}: both ends stand on something`);
      for (let s = 0; s <= path.seconds; s += 1 / 120) {
        const q = pathAt(path, s);
        const f = q.s / path.run;
        const x = a[0] + (b[0] - a[0]) * f;
        const z = a[2] + (b[2] - a[2]) * f;
        const pb = { min: [x - PLAYER_HALF, q.y + 0.05, z - PLAYER_HALF], max: [x + PLAYER_HALF, q.y + PLAYER_H, z + PLAYER_HALF] };
        for (const bx of boxes) {
          // (the floor taken off from or landed on may brush the player's side at its lip, as a cell's edge does in area 2: its centre is past the edge)
          const lip = floors.has(bx.id) && !(x > bx.min[0] && x < bx.max[0] && z > bx.min[2] && z < bx.max[2]);
          assert.ok(lip || !overlap(pb, bx), `${t.id} from ${along} m: at ${s.toFixed(2)} s the player is in ${bx.id}`);
        }
      }
    }
  }
  assert.equal((final.tethers ?? []).length, 6);
  assert.ok(PADS.p3[1] > PADS.p0[1]);
});

test("the turntable's stair reaches the seal's deck only when it faces north", () => {
  const T = TURNTABLE;
  for (const state of [0, 1, 2, 3]) {
    const w = posedWorld(final, 'g_t', state);
    const top = w.boxNow(`f_t_s${String(T.steps).padStart(2, '0')}`)!;
    const dx = Math.max(W2.x0 - top.max[0], top.min[0] - W2.x1, 0);
    const dz = Math.max(W2.z0 - top.max[2], top.min[2] - W2.z1, 0);
    const gap = Math.hypot(dx, dz);
    if (state === 1) assert.ok(gap <= 4.2 && Math.abs(top.max[1] - W2.top) < 1e-6, `facing north: ${gap.toFixed(2)} m, level with the deck`);
    else assert.ok(gap >= 6.5 || top.max[1] < W2.top - 2.5, `state ${state}: the top step is ${gap.toFixed(2)} m from the deck`);
  }
});

// --- the bot ----------------------------------------------------------------------------------------------------------------------------

for (const [name, steps, seal] of [
  ['STEP 1 (the fold): the drawbridge, the turntable, the jump to the deck', foldRoute, 'k_fold'],
  ['STEP 2 (the threads): three tethers and the clockwork lift', threadRoute, 'k_thread'],
  ['STEP 3 (the street): the lift down, two zips to the tall roof', cityRoute, 'k_city'],
] as const)
  test(`bot, from the spawn: ${name}`, () => {
    const r = runRoute(final, steps(), { maxSeconds: 200 });
    assert.equal(r.ok, true, r.reason);
    assert.ok(r.collected.includes(seal), `${seal} taken: ${r.collected.join(',')}`);
    assert.equal(count(r.events, 'respawn'), 0);
  });

test('bot: STEP 3 walks the street itself', () => {
  const r = runRoute(final, cityRoute(), { maxSeconds: 200 });
  assert.ok(Math.abs(r.minY - PAVE_TOP) < 1e-6, `on the paving (${r.minY})`);
});

test('bot: with the three seals, up the spire from the square to the gate', () => {
  const world = new OpenWorld(final);
  giveKeystones(world, 3);
  const r = runRoute(final, spireRoute(), { maxSeconds: 60, world, start: [6, -60, -24] });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.world.goalReached, true);
});

test('bot: the whole game in one world, the three seals, the spire, the gate, no respawn', (t) => {
  const r = runRoute(final, fullGame(), { maxSeconds: 600 });
  t.diagnostic(`${r.seconds.toFixed(1)} s, ${count(r.events, 'zipStart')} zips, ${count(r.events, 'tetherStart')} tethers, ${count(r.events, 'turnStart')} turns`);
  assert.equal(r.ok, true, r.reason);
  assert.deepEqual(r.collected.filter((id) => id.startsWith('k_')), ['k_fold', 'k_city', 'k_thread']);
  assert.equal(r.world.goalReached, true);
  assert.equal(count(r.events, 'goal'), 1);
  assert.equal(count(r.events, 'respawn'), 0, 'every way down was honest: dropping to the street, the lift');
  assert.ok(Math.abs(r.minY - PAVE_TOP) < 1e-6, `the street was walked (${r.minY})`);
  assert.ok(r.maxY >= -10 - 1e-9, `the crown: ${r.maxY}`);
});

// --- soundness ---------------------------------------------------------------------------------------------------------------------------

const starts: { name: string; at: V3 | null; keystones?: number }[] = [
  { name: 'the spawn', at: null },
  { name: 'the square, by the drawbridge handle', at: [-8, -60, -37] },
  { name: 'the street, by the low block', at: [-100, STREET, -25] },
  { name: 'the square under the spire, three seals in hand', at: [6, -60, -24], keystones: 3 },
];
starts.forEach((s, index) =>
  test(`soundness: 40 s of random input from ${s.name}`, (t) => {
    const r = soundnessRun(final, 3000 + index, s.at, 40, s.name, s.keystones ? { keystones: s.keystones } : {});
    t.diagnostic(`${r.frames} frames, ${r.respawns} respawns, ${r.probes} probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}`);
    assert.ok(r.probes >= 1);
  }),
);
