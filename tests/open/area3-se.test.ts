// SE, the rooftops: the reach of the tight steps and the proof that there is no other way. The sprint gap is caught only by a sprinting
// player; the avenue is crossed only by the swing (a zip and a pop falls short, jumps cannot); the dome and the drum are taken only by
// their zip-mantles; the lantern only by the spiral.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GAP_SPRINT_MANTLE, GAP_WALK_MANTLE } from '../../src/open/envelope.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { PlayerState, idleInput, stepPlayer } from '../../src/open/physics.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';
import { describe, pumpedSwings, sweep } from './area3-helpers.ts';

const box = (id: string): BoxDef => {
  const b = area3.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
const PHASES = [0, 0.03, 0.06, 0.1];
const LAMP_X = area3.anchors.find((a) => a.id === 'a_lamp')!.at[0];
/** Everything past the avenue: standing on any of these means the avenue was crossed. */
const BEYOND_AVENUE = (id: string): boolean => id === 'se_r5' || id === 'se_r6' || id === 'se_dome' || id === 'se_drum' || id === 'se_lantern' || id.startsWith('se_sp');

test('the gaps of the roofs are the ones the design names', () => {
  const gx = (a: string, b: string): number => box(b).min[0] - box(a).max[0];
  const gz = (a: string, b: string): number => box(b).min[2] - box(a).max[2];
  assert.equal(gx('se_r1', 'se_r2'), 3, 'a 3 m walk gap, 2.5 m up');
  assert.equal(gx('se_r2', 'se_r3'), 0, 'touching: a 2.5 m wall (jump + mantle)');
  assert.equal(gx('se_r3', 'se_r4'), 2, 'a 2 m gap, 3 m up');
  assert.equal(gz('se_r4', 'se_r5'), 12, 'the avenue is 12 m');
  assert.ok(Math.abs(gx('se_r5', 'se_r6') - 5.2) < 1e-9, 'the sprint gap is 5.2 m, 3 m up (a flat sprint gap is 5.6-6.6; see the sweep below)');
  assert.ok(Math.abs(gz('se_r6', 'se_dome') + 9.4) < 1e-9 || Math.abs(box('se_r6').min[2] - box('se_dome').max[2] - 9.4) < 1e-9, 'roof 6 is 9.4 m from the dome tower');
  assert.equal(box('se_dome').max[1] - box('se_r6').max[1], 5, 'the dome is 5 m above roof 6');
});

test('R5 to R6: a sprint jump with the mantle crosses at every delay and phase; a walking jump never does (5.2 m, the far face 3 m higher)', (t) => {
  const r5 = box('se_r5');
  const r6 = box('se_r6');
  const lipX = r5.max[0];
  const gap = r6.min[0] - lipX;
  const onR6 = (id: string): boolean => id === 'se_r6';
  const mk = (runUp: number): V3[] => [78, 82, 86].map((z) => [lipX - runUp, 18, z] as V3);
  const starts = [...mk(6), ...mk(10), ...mk(15)];
  const walk = sweep(area3, { starts, dirs: [[1, 0]], sprint: [false], phases: PHASES });
  assert.equal(walk.reaching(onR6).length, 0, `a walking jump reached roof 6: ${walk.reaching(onR6).slice(0, 2).map(describe).join('; ')}`);
  const run = sweep(area3, { starts, dirs: [[1, 0]], sprint: [true], holds: [true], phases: PHASES });
  const miss = run.results.filter((r) => !r.stood.includes('se_r6'));
  assert.equal(miss.length, 0, `${miss.length} of ${run.trials} sprint jumps missed: ${miss.slice(0, 2).map(describe).join('; ')}`);
  // letting go of the stick in the air (no far-face catch) is not enough: the gap is tight on purpose
  const letGo = sweep(area3, { starts, dirs: [[1, 0]], sprint: [true], holds: [false], phases: PHASES });
  const letGoOk = letGo.reaching(onR6).length;
  t.diagnostic(`R5 to R6 (${gap.toFixed(1)} m, 3 m up): walking reaches 0 of ${walk.trials}; sprint holding into the face reaches ${run.trials} of ${run.trials}; sprint and letting go reaches ${letGoOk} of ${letGo.trials}`);
  assert.ok(gap > GAP_WALK_MANTLE - 3 && gap < GAP_SPRINT_MANTLE, 'between what a walk and a flat sprint reach');
});

/** A zip to `ring` from `from`, then runs and jumps towards `towards` at many times: the ids stood on, and the number of trials. */
function zipThen(from: V3, ring: string, towards: [number, number]): { stood: Set<string>; trials: number } {
  const stood = new Set<string>();
  let trials = 0;
  for (const jumpAt of [-1, 0, 6, 12, 20, 30])
    for (const dx of [0, 0.4, -0.4])
      for (const hold of [0, 12, 40]) {
        trials++;
        const w = new OpenWorld(area3);
        const p = new PlayerState(from, 0);
        for (let i = 0; i < 10; i++) stepPlayer(w, p, idleInput(), 1 / 60);
        stepPlayer(w, p, { ...idleInput(), zipPressed: true, zipTarget: ring }, 1 / 60);
        let moveStart = -1;
        for (let i = 0; i < 400; i++) {
          if (p.mode === 'move' && moveStart < 0) moveStart = i;
          const k = moveStart >= 0 ? i - moveStart : -1;
          stepPlayer(w, p, { ...idleInput(), move: [towards[0] + dx, towards[1]], sprint: true, jumpPressed: k === jumpAt, jumpHeld: k >= jumpAt && k < jumpAt + hold }, 1 / 60);
          if (p.grounded && p.groundBox !== null) stood.add(p.groundBox);
          if (p.grounded && p.mode === 'move' && i > 25 && p.groundBox !== null) break;
          if (p.feet[1] < 5) break;
        }
      }
  return { stood, trials };
}

test('the avenue (12 m): only the swing crosses. Jumps from roof 4 and the balcony never reach roof 5; a zip to the lamp ring and a pop falls short', (t) => {
  const r4 = box('se_r4');
  const balc = box('se_balc');
  // jumps: from roof 4's south lip with run-ups of 6, 10 and 14 m, straight and diagonal; from the balcony
  const starts: V3[] = [];
  for (const x of [64.5, LAMP_X, LAMP_X + 2.5, r4.max[0] - 5, r4.max[0] - 1.5]) for (const run of [6, 10, 14]) starts.push([x, 16, r4.max[2] - run]);
  for (const x of [LAMP_X - 2.5, LAMP_X, LAMP_X + 1.5]) starts.push([x, balc.max[1], balc.max[2] - 3]);
  const s = sweep(area3, { starts, dirs: [[0, 1], [0.35, 1], [-0.35, 1]], phases: [0, 0.05], seconds: 4 });
  assert.equal(s.reaching(BEYOND_AVENUE).length, 0, `a jump reached ${s.reaching(BEYOND_AVENUE).slice(0, 2).map(describe).join('; ')}`);
  // zips: from roofs 3, 4, 5 and the balcony, then run and jump at every time
  // (the last three are on the street, 14 m under roof 4: a zip up to the ring and a pop cannot cross from there either)
  const zipFrom: V3[] = [[66.5, 16, 58], [72, 16, 56], [64.5, 16, 60.5], [58, 13, 54], [66.5, 14.8, 64], [66, 18, 76], [80, 18, 76], [66.5, 2, 70], [85, 2, 80], [50, 2, 66]];
  const all = new Set<string>();
  let zipTrials = 0;
  for (const from of zipFrom) {
    const z = zipThen(from, 'a_lamp', [0, 1]);
    zipTrials += z.trials;
    for (const id of z.stood) all.add(id);
  }
  // (from roof 5 the zip starts beyond the avenue: roof 5 itself is standing on the far side already, so only the next steps count)
  for (const id of all) assert.ok(!['se_r6', 'se_dome', 'se_drum', 'se_lantern'].includes(id) && !id.startsWith('se_sp'), `a zip to the lamp ring and a run reached ${id}`);
  const fromNorth = [...zipFrom.slice(0, 5), ...zipFrom.slice(7)];
  for (const from of fromNorth) for (const id of zipThen(from, 'a_lamp', [0, 1]).stood) assert.notEqual(id, 'se_r5', `a zip from (${from.join(', ')}) and a run landed on roof 5`);
  // control: the same helper lands on the dome from roof 6 (so a sweep that finds nothing means something)
  assert.ok(zipThen([105, 21, 75.5], 'a_dome', [0, -1]).stood.has('se_dome'), 'the control zip reaches the dome');
  // the swing does cross: from roof 4 at three places, releasing 1.1-2.5 s after the press lands on roof 5
  let landed = 0;
  let swings = 0;
  for (const sx of [64.5, 68, 72])
    for (let tr = 0.4; tr <= 3.2; tr += 0.1) {
      swings++;
      const w = new OpenWorld(area3);
      const p = new PlayerState([sx, 16, 58.2], 0);
      for (let i = 0; i < 10; i++) stepPlayer(w, p, idleInput(), 1 / 60);
      const frames = Math.round(tr * 60);
      for (let i = 0; i < 600; i++) {
        const held = i < frames;
        stepPlayer(w, p, { ...idleInput(), move: [0, 1], swingHeld: held, swingTarget: held ? 'a_lamp' : null }, 1 / 60);
        if (p.grounded && p.mode === 'move' && i > 5) break;
        if (p.feet[1] < 5) break;
      }
      if (p.groundBox === 'se_r5') landed++;
    }
  assert.ok(landed >= 36, `the swing lands on roof 5 for ${landed} of ${swings} release times`);
  t.diagnostic(`avenue: ${s.trials} jumps and ${zipTrials} zip-and-run trials never cross (stood on ${[...all].sort().join(', ')}); the swing lands on roof 5 for ${landed} of ${swings} release times (a window of about 1.4 s from each of three start points)`);
});

test('the dome tower and the drum: no jump from the roof below reaches them; only the zips', (t) => {
  const r6 = box('se_r6');
  const dome = box('se_dome');
  // roof 6's north lip towards the dome (9.4 m, 5 m up); roof 5's NE corner; roof 4's east edge (17 m from the dome, a 10 m wall)
  const starts: V3[] = [];
  for (const x of [100.5, 103, 105, 108.5]) for (const run of [6, 10, 14]) starts.push([x, 21, r6.min[2] + run]);
  for (const run of [6, 12]) starts.push([93.5, 18, 76 + run - 8]);
  for (const z of [50, 55, 60]) for (const run of [6, 12]) starts.push([box('se_r4').max[0] - run, 16, z]);
  const s = sweep(area3, { starts, dirs: [[0, -1], [0.3, -1], [-0.3, -1], [1, 0]], phases: [0, 0.05], seconds: 4 });
  const bad = s.reaching((id) => id === 'se_dome' || id === 'se_drum' || id === 'se_lantern' || id.startsWith('se_sp'));
  assert.equal(bad.length, 0, `a jump reached ${bad.slice(0, 2).map(describe).join('; ')}`);
  // the drum (an 8 m wall) from the dome's roof: every side
  const drum = box('se_drum');
  const roofStarts: V3[] = [[103, 26, 46], [100, 26, 46.5], [96, 26, 55], [95, 26, 60], [103, 26, 63], [106, 26, 62.5]];
  const d = sweep(area3, { starts: roofStarts, dirs: [[0, 1], [0, -1], [1, 0], [-1, 0], [0.7, 0.7]], phases: [0, 0.05], seconds: 4 });
  const onDrum = d.reaching((id) => id === 'se_drum' || id === 'se_lantern' || id.startsWith('se_sp'));
  assert.equal(onDrum.length, 0, `a jump from the dome reached ${onDrum.slice(0, 2).map(describe).join('; ')}`);
  assert.ok(drum.max[1] - dome.max[1] >= 4, 'the drum is a wall of 8 m');
  t.diagnostic(`dome: ${s.trials} jumps from roofs 4-6; drum: ${d.trials} jumps from the dome's roof: none reaches the next level without its zip`);
});

test('a pumped and reeled swing (taps, then pushing along the velocity, up to 28 m/s) from the lamp ring lands on roof 5 and nowhere past it', (t) => {
  // From roof 4, roof 3, the balcony, the street and roof 5, towards roof 5, roof 6, the dome and roof 4. A pumped swing reaches 25 m or more
  // from its ring; the lamp is 32 m from roof 6 and 28 m from the dome, so it must never stand on roof 6, the dome, the drum or the lantern.
  const starts: V3[] = [[64.5, 16, 60.8], [LAMP_X, 16, 60.8], [69, 16, 58], [73, 16, 56], [76, 16, 60.8], [LAMP_X - 1, 14.8, 64.5], [58, 13, 56], [LAMP_X, 2, 70], [LAMP_X, 18, 75.5], [78, 18, 76]];
  const targets: V3[] = [[LAMP_X, 18, 84], [105, 21, 82], [102, 26, 55], [72, 16, 52]];
  const r = pumpedSwings(area3, 'a_lamp', starts, targets);
  const past = [...r.stood].filter(([id]) => id === 'se_r6' || id === 'se_dome' || id === 'se_drum' || id === 'se_lantern' || id.startsWith('se_sp'));
  assert.deepEqual(past, [], `a pumped swing from the lamp ring reached ${past.map(([id, how]) => id + ' ' + how).join('; ')}`);
  assert.ok(r.stood.has('se_r5'), 'it does reach roof 5, which is what the lamp is for');
  t.diagnostic(`lamp ring: ${r.trials} pumped swings (0-5 reeling taps, 0-5 s of pumping, 11 release times, 4 targets, 10 starts): stood on ${[...r.stood.keys()].sort().join(', ')}; none past roof 5`);
});

test('the zip rings are also swing rings: pumped swings from them reach only their own next level (an alternative to the zip, not a skip)', (t) => {
  // a_dome (range 12), from roof 6: the dome and nothing higher; a_drum (range 12), from the dome's roof: the drum and nothing higher
  const dome = pumpedSwings(area3, 'a_dome', [[104, 21, 75.5], [101, 21, 75.5], [108, 21, 75.5]], [[103, 34, 52], [103, 40, 55], [102, 26, 55]]);
  const domeUp = [...dome.stood].filter(([id]) => id === 'se_drum' || id === 'se_lantern' || id.startsWith('se_sp'));
  assert.deepEqual(domeUp, [], `a pumped swing on the dome ring from roof 6 reached ${domeUp.map(([id, how]) => id + ' ' + how).join('; ')}`);
  const drum = pumpedSwings(area3, 'a_drum', [[99.5, 26, 47.2], [103, 26, 46], [96, 26, 50]], [[103, 40, 55], [103, 34, 56], [103, 41, 55]]);
  const drumUp = [...drum.stood].filter(([id]) => id === 'se_lantern' || id.startsWith('se_sp'));
  assert.deepEqual(drumUp, [], `a pumped swing on the drum ring from the dome roof reached ${drumUp.map(([id, how]) => id + ' ' + how).join('; ')}`);
  t.diagnostic(`dome ring from roof 6 (${dome.trials} swings): ${[...dome.stood.keys()].sort().join(', ')}; drum ring from the dome roof (${drum.trials} swings): ${[...drum.stood.keys()].sort().join(', ')}`);
});
