// Area 3: the map is clean and within its limits, and bots driving the real controller finish the routes of the arrival, the hub, the NW fold
// workshop, the SE rooftops and every crane (the SW and NE quarters and the spire have their routes in their own files). The ablations are in
// area3-nw.test.ts, area3-se.test.ts, area3-sw.test.ts, area3-ne.test.ts and area3-spire.test.ts, every one of them on this whole level; the two full
// games and the rings of one part against the gates of the others are in area3-full.test.ts and area3-integrate.test.ts; the random-input soundness
// in area3-soundness.test.ts.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { giveKeystones, runRoute, type RouteStep } from '../../src/open/bot.ts';
import { checkLevel } from '../../src/open/check.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';
import { OpenWorld, turnPoseBoxes } from '../../src/open/world.ts';
import { PUMPED_REACH } from './area3-helpers.ts';
import { Sim } from './helpers.ts';
import { craneArch, craneBalcony, craneChimney, craneNW, craneSpire, craneUnder, fallSE, fallTrail, nwRoute, seRoute, toHub } from '../../tools/open/area3-routes.ts';
import { NE_START, SW_START, neCraneRoute, swCraneRoute } from '../../tools/open/area3-routes-quarters.ts';

const box = (id: string): BoxDef => {
  const b = area3.boxes.find((x) => x.id === id);
  assert.ok(b, `box ${id}`);
  return b;
};
const count = (events: { type: string }[], type: string): number => events.filter((e) => e.type === type).length;

// --- the data ---------------------------------------------------------------------------------------------------------------------

test('checkLevel(area3) is clean, with no plan for keystones to come: four keystones and eight cranes, and the goal and the spire ask for the four', () => {
  assert.deepEqual(area3.objectives.filter((o) => o.kind === 'keystone').map((o) => o.id).sort(), ['k_ne', 'k_nw', 'k_se', 'k_sw']);
  assert.equal(area3.objectives.filter((o) => o.kind === 'crane').length, 8);
  assert.equal(area3.goal.requires, 4);
  assert.equal(area3.handles.find((h) => h.id === 'h_sp')?.requires, 4);
  assert.deepEqual(checkLevel(area3), []);
});

test('the fixed landmarks are where the design puts them', (t) => {
  assert.deepEqual(area3.title, { ja: '第三区画', en: 'Area 3' });
  assert.deepEqual(area3.spawn, { at: [0, 10, 80], yaw: 0 });
  assert.equal(area3.killY, -25);
  assert.deepEqual(area3.bounds, { min: [-125, -45, -108], max: [125, 100, 93] });
  assert.deepEqual([box('arr').min, box('arr').max], [[-8, 8.5, 70], [8, 10, 86]]);
  assert.deepEqual([box('plaza').min, box('plaza').max], [[-24, 4.5, -24], [24, 6, 24]]);
  assert.deepEqual([box('spire').min, box('spire').max], [[-5, -40, -5], [5, 84, 5]]);
  assert.deepEqual([box('crown').min, box('crown').max], [[-8, 84, -8], [8, 85, 8]]);
  assert.deepEqual(area3.goal, { at: [0, 85, 0], radius: 2.5, requires: 4 });
  // the spawn faces the spire (north, -z) from 80 m south of it
  assert.equal(area3.spawn.yaw, 0);
  // the tops the design names
  const tops: Record<string, number> = { se_r1: 8, se_r2: 10.5, se_r3: 13, se_r4: 16, se_r5: 18, se_r6: 21, se_dome: 26, se_drum: 34, se_lantern: 40, nw_l1: 12, nw_p: 24, nw_l2: 24, nw_base: 24, nw_kw_n: 48 };
  for (const [id, top] of Object.entries(tops)) assert.equal(box(id).max[1], top, id);
  t.diagnostic(`${area3.boxes.length} boxes, ${area3.groups.length} groups, ${area3.handles.length} handles, ${area3.anchors.length} rings, ${area3.objectives.length} objectives`);
});

test('at most 450 boxes in the whole level', (t) => {
  assert.ok(area3.boxes.length <= 450, `${area3.boxes.length} boxes`);
  const of = (re: RegExp): number => area3.boxes.filter((b) => re.test(b.id)).length;
  t.diagnostic(`box count: ${area3.boxes.length} of 450 (arrival ${of(/^(arr|ab_|tw_|tu_|tt_)/)}, hub ${of(/^(plaza|spire$|crown|hb_)/)}, NW ${of(/^nw_/)}, SE ${of(/^se_/)}, SW ${of(/^sw_/)}, NE ${of(/^ne_/)}, the spire's helix ${of(/^sp_/)})`);
});

test('the footprint stays inside the background canyon: x -125..125, |z + 7.5| <= 100', () => {
  const inside = (p: readonly number[], what: string): void => {
    assert.ok(Math.abs(p[0]) <= 125 + 1e-9 && Math.abs(p[2] + 7.5) <= 100 + 1e-9, `${what} at (${p[0]}, ${p[2]})`);
  };
  for (const b of area3.boxes) {
    inside(b.min, `${b.id} min`);
    inside(b.max, `${b.id} max`);
  }
  for (const a of area3.anchors) inside(a.at, `ring ${a.id}`);
  for (const h of area3.handles) inside(h.at, `handle ${h.id}`);
  for (const o of area3.objectives) inside(o.at, `objective ${o.id}`);
  inside(area3.goal.at, 'the goal');
  // the turn groups in every pose they can rest in
  for (const g of area3.groups) {
    if (g.kind !== 'turn') continue;
    const defs = area3.boxes.filter((b) => b.group === g.id);
    for (let i = 0; i < g.states.length; i++) for (const b of turnPoseBoxes(g, defs, i)) {
      inside(b.min, `${b.id} (${g.id} state ${i}) min`);
      inside(b.max, `${b.id} (${g.id} state ${i}) max`);
    }
  }
});

test('everything stands on something: masses reach the city below, thin decks get piers, the rest touches a box', () => {
  const statics = area3.boxes.filter((b) => b.group === undefined);
  const touches = (a: BoxDef, b: BoxDef): boolean => a.min[0] <= b.max[0] + 1e-6 && a.max[0] >= b.min[0] - 1e-6 && a.min[1] <= b.max[1] + 1e-6 && a.max[1] >= b.min[1] - 1e-6 && a.min[2] <= b.max[2] + 1e-6 && a.max[2] >= b.min[2] - 1e-6;
  for (const b of statics) {
    const thin = b.max[1] - b.min[1] <= 2;
    const mass = b.min[1] === -40;
    const supported = statics.some((o) => o !== b && touches(b, o));
    assert.ok(mass || thin || supported, `${b.id} (y ${b.min[1]}..${b.max[1]}) floats: not a mass from -40, not a thin deck, and touching nothing`);
    // a mass goes all the way down to -40; nothing is a mass that stops short
    if (!thin) assert.ok(mass || supported, `${b.id}`);
  }
  // group boxes hang on a pivot: the pivot of D is on the yard's edge, A's on top of the pillar
  const g = (id: string) => area3.groups.find((x) => x.id === id);
  const d = g('g_d');
  const a = g('g_a');
  assert.ok(d?.kind === 'turn' && d.pivot[0] === box('nw_yard').min[0] && d.pivot[1] === box('nw_yard').max[1], 'D is hinged on the yard edge');
  assert.ok(a?.kind === 'turn' && a.pivot[1] === box('nw_p').max[1], 'A pivots on top of the pillar');
});

test('stair risers are at most 0.45 m, climbs at most 1.4 m, and the shutter and the raised bridge are walls of 4 m or more', () => {
  const families: [string, number][] = [['ab_', 10], ['nw_t_s', 15], ['se_st_', 5]];
  for (const [prefix, n] of families) {
    const steps = area3.boxes.filter((b) => b.id.startsWith(prefix));
    assert.equal(steps.length, n, prefix);
    steps.sort((a, b) => a.id.localeCompare(b.id));
    for (let i = 1; i < steps.length; i++) assert.ok(Math.abs(steps[i].max[1] - steps[i - 1].max[1]) <= 0.45 + 1e-6, `${prefix}${i}: riser ${steps[i].max[1] - steps[i - 1].max[1]}`);
  }
  // the 1.2 m chains (under the bridge, up from the workshop floor) and the spiral's 1.4 m steps: each a climb from the ground
  const rises: [string, string, number][] = [['tu_v2', 'tu_v1', 1.2], ['tu_v3', 'tu_v2', 1.2], ['nw_c2', 'nw_c1', 1.2], ['nw_c3', 'nw_c2', 1.2], ['nw_c4', 'nw_c3', 1.2], ['nw_yard', 'nw_c4', 1.2], ['se_sp2', 'se_sp1', 1.4], ['se_sp3', 'se_sp2', 1.4], ['se_sp4', 'se_sp3', 1.4], ['se_r4', 'se_balc', 1.2]];
  for (const [hi, lo, want] of rises) assert.ok(Math.abs(box(hi).max[1] - box(lo).max[1] - want) < 1e-9, `${hi} is ${want} m above ${lo}`);
  assert.ok(Math.abs(box('tw_wall').max[1] - box('tw_1').max[1] - 1.2) < 1e-6, 'the teaching wall is 1.2 m');
  const sp = ['se_sp1', 'se_sp2', 'se_sp3', 'se_sp4'].map((id) => box(id).max[1]);
  assert.deepEqual(sp, [35.4, 36.8, 38.2, 39.6], 'four 1.4 m steps from the drum (34), then a 0.4 m step up to the lantern (40)');
  assert.ok(Math.abs(box('se_lantern').max[1] - sp[3] - 0.4) < 1e-9);
  assert.ok(box('nw_s').max[1] - box('nw_l2').max[1] >= 4, 'the shutter is 4.5 m above the terrace');
  assert.ok(box('nw_d').max[1] - box('nw_d').min[1] >= 4, 'the raised drawbridge is a wall of 12 m');
});

test('labels in both languages: handles, groups (with a label for every state), keystones, the main platforms, and every crane', () => {
  const both = (l: { ja: string; en: string } | undefined, what: string): void => assert.ok(l && l.ja.length > 0 && l.en.length > 0, `${what} has a ja and an en label`);
  for (const h of area3.handles) both(h.label, `handle ${h.id}`);
  for (const g of area3.groups) {
    both(g.label, `group ${g.id}`);
    if (g.kind === 'turn') {
      assert.ok(g.stateLabels && g.stateLabels.length === g.states.length, `group ${g.id} has a label for each of its ${g.states.length} states`);
      for (const [i, l] of (g.stateLabels ?? []).entries()) both(l, `${g.id} state ${i}`);
    }
  }
  for (const o of area3.objectives) both(o.label, `objective ${o.id}`);
  for (const id of ['arr', 'plaza', 'spire', 'crown', 'nw_yard', 'nw_pe', 'nw_t', 'nw_l1', 'nw_p', 'nw_l2', 'nw_base', 'nw_kw_n', 'nw_floor', 'se_r1', 'se_r2', 'se_r3', 'se_r4', 'se_r5', 'se_r6', 'se_dome', 'se_drum', 'se_lantern']) both(box(id).label, `box ${id}`);
});

/** The files the parts of the level live in: each ring is defined in one of them. */
const LEVEL_FILES = ['area3.ts', 'area3-sw.ts', 'area3-ne.ts'];

test('every ring has a one-line comment saying what it is for, and a short range only where the comment says why (in whichever level file it is defined)', () => {
  const sources = LEVEL_FILES.map((f) => ({ f, src: readFileSync(new URL(`../../src/open/levels/${f}`, import.meta.url), 'utf8').split('\n') }));
  const where = new Set<string>();
  for (const a of area3.anchors) {
    const found = sources.map(({ f, src }) => ({ f, src, at: src.findIndex((l) => l.includes(`id: '${a.id}'`)) })).filter((x) => x.at >= 0);
    assert.equal(found.length, 1, `exactly one level file defines ring ${a.id} (${found.map((x) => x.f).join(', ') || 'none'})`);
    const { f, src, at } = found[0];
    where.add(f);
    assert.ok(at > 0, `the source defines ring ${a.id}`);
    assert.match(src[at - 1].trim(), /^\/\/ .{20,}/, `ring ${a.id} has a comment on the line above it (${f})`);
    if (a.range !== undefined) assert.match(src.slice(Math.max(0, at - 3), at).join(' '), /range/i, `ring ${a.id} has its own range: the comment says why (${f})`);
  }
  assert.deepEqual([...where].sort(), [...LEVEL_FILES].sort(), 'the rings are defined in all three files, and the test read all three');
  // none of the rings outside the spire is within 30 m of the crown (the spire's own are, and are checked in area3-spire.test.ts)
  for (const a of area3.anchors.filter((x) => !/^a_(sp|crown)/.test(x.id))) assert.ok(Math.hypot(a.at[0] - area3.goal.at[0], a.at[1] - area3.goal.at[1], a.at[2] - area3.goal.at[2]) > 30, `ring ${a.id} is more than 30 m from the crown`);
});

test('landmarks: from the spawn the spire, its crown and both keystones are in sight (nothing blocks the line from the eye)', () => {
  const w = new OpenWorld(area3);
  const eye: V3 = [area3.spawn.at[0], area3.spawn.at[1] + 1.7, area3.spawn.at[2]];
  const targets: [string, V3][] = [
    ['the spire shaft, high', [0, 60, 5]],
    ["the crown's south edge", [0, 85, 8]],
    ['k_nw', w.objectivePos('k_nw')],
    ['k_se', w.objectivePos('k_se')],
  ];
  for (const [name, at] of targets) assert.equal(w.segmentBlocked(eye, at, 0.6), false, `${name} is hidden from the spawn`);
  // the spawn faces north: the spire is straight ahead (x = 0)
  assert.equal(area3.spawn.at[0], 0);
});

test('every fold can be undone: each handle turns its group back to where it was (the arm from the arm itself)', () => {
  const stand = (id: string): V3 => ({ h_d: [-50.2, 6, -47.5], h_t: [-67, 6, -41.6], h_s: [-91.8, 12, -45.5], h_a: [-106.6, 24.4, -44] } as Record<string, V3>)[id];
  const cases: [string, string, number[]][] = [
    // handle, group, the directions pressed (then the reverse of each, in reverse order)
    ['h_d', 'g_d', [1]],
    ['h_t', 'g_t', [1, 1, -1]],
    ['h_s', 'g_s', [1]],
    ['h_a', 'g_a', [1]],
  ];
  for (const [handle, group, dirs] of cases) {
    const s = new Sim(area3, stand(handle));
    s.settle();
    const press = (dir: 1 | -1): void => {
      const ev = s.step({ turn: dir });
      assert.ok(!ev.some((e) => e.type === 'refused'), `${handle} dir ${dir}: ${JSON.stringify(ev)}`);
      for (let i = 0; i < 400 && (s.world.isTurning(group) || s.p.mode === 'hold' || s.p.mode === 'ride'); i++) s.step();
    };
    const start = s.world.groupIndex(group);
    for (const d of dirs) press(d as 1 | -1);
    // the arm is ridden: the player moves with it; walk back to the handle's side of the beam before undoing
    if (group === 'g_a') {
      assert.equal(s.world.groupIndex(group), 1, 'the arm points north');
      s.p.feet = [-105.4, 24.4, -43.4];
      s.p.vel = [0, 0, 0];
      s.run(3);
    }
    for (const d of [...dirs].reverse()) press((-d) as 1 | -1);
    assert.equal(s.world.groupIndex(group), start, `${group} is back where it started`);
    assert.equal(s.count('respawn'), 0);
  }
});

test('zip-mantle rings are mounted by the rule: 0.4 m below the ledge top, 0.6 m out from the face, face set; swing rings have no ledge to catch', () => {
  const faced = area3.anchors.filter((a) => a.face);
  assert.deepEqual(faced.map((a) => a.id).sort(), ['a_arch', 'a_crown', 'a_dome', 'a_drum', 'a_ne1', 'a_ne2'], 'the zip-mantles: the arch, the dome, the drum, the crown and the two of the folded street');
  for (const a of faced) {
    const [fx, , fz] = a.face!;
    // the box whose top is 0.4 m above the ring and whose face (the side the ring is on) is 0.6 m from it
    const owner = area3.boxes.find((b) => {
      if (Math.abs(b.max[1] - (a.at[1] + 0.4)) > 1e-9) return false;
      if (fz === 1) return Math.abs(b.max[2] - (a.at[2] - 0.6)) < 1e-9 && a.at[0] > b.min[0] && a.at[0] < b.max[0];
      if (fz === -1) return Math.abs(b.min[2] - (a.at[2] + 0.6)) < 1e-9 && a.at[0] > b.min[0] && a.at[0] < b.max[0];
      if (fx === 1) return Math.abs(b.max[0] - (a.at[0] - 0.6)) < 1e-9 && a.at[2] > b.min[2] && a.at[2] < b.max[2];
      return Math.abs(b.min[0] - (a.at[0] + 0.6)) < 1e-9 && a.at[2] > b.min[2] && a.at[2] < b.max[2];
    });
    assert.ok(owner, `ring ${a.id}: no box has its top 0.4 m above it and its face 0.6 m from it`);
  }
  // a swing ring (no face) is not within the zip-mantle window of any ledge top in front of it: a zip there only pops (a_side, a_lamp)
  for (const id of ['a_side', 'a_lamp']) {
    const a = area3.anchors.find((x) => x.id === id)!;
    // fly a zip at it from a few places and see how it ends
    for (const from of id === 'a_side' ? [[-18, 8.8, 57], [-18, 8.8, 40]] : [[66.5, 16, 58], [72, 16, 56]]) {
      const s = new Sim(area3, from as V3);
      s.settle();
      s.step({ zipPressed: true, zipTarget: a.id });
      for (let i = 0; i < 200 && s.p.mode === 'zip'; i++) s.step();
      const end = s.events.find((e) => e.type === 'zipEnd');
      assert.ok(end && end.type === 'zipEnd' && end.how !== 'mantle', `${id} from (${from.join(', ')}): the zip ends ${end && end.type === 'zipEnd' ? end.how : 'never'} (a pop or a block, never a mantle)`);
    }
  }
});

// --- the rings: which standable tops can take each one (a static audit) ----------------------------------------------------------------

test('ring audit: the dome and drum rings are takeable only from their own roofs; no ring reaches the NW workshop', (t) => {
  const w = new OpenWorld(area3);
  const takers = new Map<string, Set<string>>();
  for (const a of area3.anchors) takers.set(a.id, new Set());
  for (const b of area3.boxes.filter((x) => x.group === undefined)) {
    // sample the top surface: a 2 m grid, 0.5 m inside the edges
    const top = b.max[1];
    for (let x = b.min[0] + 0.5; x <= b.max[0] - 0.5 + 1e-9; x += Math.max(2, (b.max[0] - b.min[0] - 1) / 8))
      for (let z = b.min[2] + 0.5; z <= b.max[2] - 0.5 + 1e-9; z += Math.max(2, (b.max[2] - b.min[2] - 1) / 8)) {
        const chest: V3 = [x, top + 1.3, z];
        for (const a of area3.anchors) if (w.anchorReach(chest, a.id).ok) takers.get(a.id)!.add(b.id);
      }
  }
  const list = (id: string): string => [...(takers.get(id) ?? [])].sort().join(' ');
  for (const a of area3.anchors) t.diagnostic(`${a.id}: taken from ${list(a.id) || 'nowhere'}`);
  const domeAllowed = (id: string): boolean => ['se_r6', 'se_dome', 'se_drum', 'se_lantern'].includes(id) || id.startsWith('se_sp');
  for (const id of takers.get('a_dome')!) assert.ok(domeAllowed(id), `the dome ring can be taken from ${id}`);
  assert.ok(takers.get('a_dome')!.has('se_r6'), 'and from roof 6');
  const drumAllowed = (id: string): boolean => ['se_dome', 'se_drum', 'se_lantern'].includes(id) || id.startsWith('se_sp');
  for (const id of takers.get('a_drum')!) assert.ok(drumAllowed(id), `the drum ring can be taken from ${id}`);
  assert.ok(takers.get('a_drum')!.has('se_dome'), 'and from the dome roof');
  // no ring is taken from anywhere in the NW workshop, nor from the spire
  for (const a of area3.anchors.filter((x) => !/^a_(sp|crown)/.test(x.id))) for (const id of takers.get(a.id)!) assert.ok(!id.startsWith('nw_') && !id.startsWith('sp_') && id !== 'spire' && id !== 'crown', `ring ${a.id} can be taken from ${id}`);
});

test('ring proximity: no ring within the reach of a pumped swing (36 m) of the near side of a fold gate (D, A, S), except the whitelisted', () => {
  // Each entry: ring id -> why it may be near a gate. Empty: no ring in this run is near any gate of the workshop.
  const whitelist: Record<string, Record<string, string>> = { g_d: {}, g_a: {}, g_s: {} };
  // the near side of a gate: the points a player stands on before the fold is done
  const near: Record<string, V3[]> = {
    // the yard's west edge, along the hinge
    g_d: [[-52, 6, -54], [-52, 6, -44], [-52, 6, -34], [-46, 6, -44], [-40, 6, -44]],
    // the pillar's top, where the player stands before riding the arm
    g_a: [[-105.4, 24, -44], [-105.4, 24, -46.6], [-107.5, 24, -42], [-103, 24, -42], [-106.6, 24.4, -44]],
    // the terrace in front of the door of the shutter
    g_s: [[-105, 24, -58], [-105, 24, -62], [-107.5, 24, -58], [-107.5, 24, -63.5]],
  };
  const cands = new Map<string, number>();
  for (const [gate, pts] of Object.entries(near))
    for (const a of area3.anchors)
      for (const p of pts) {
        const d = Math.hypot(a.at[0] - p[0], a.at[1] - p[1], a.at[2] - p[2]);
        if (d <= PUMPED_REACH) assert.ok(whitelist[gate][a.id], `ring ${a.id} is ${d.toFixed(1)} m from the near side of ${gate}`);
        cands.set(`${gate}/${a.id}`, Math.min(cands.get(`${gate}/${a.id}`) ?? Infinity, d));
      }
  // the nearest any ring gets to each gate (for the report): far
  for (const [k, d] of cands) assert.ok(d > PUMPED_REACH, `${k}: ${d}`);
  // and the gates' handles are where the player can reach them
  for (const [gate, handleId] of [['g_d', 'h_d'], ['g_t', 'h_t'], ['g_s', 'h_s'], ['g_a', 'h_a']] as const) assert.equal(area3.handles.find((h) => h.id === handleId)?.controls, gate);
});

// --- the routes -------------------------------------------------------------------------------------------------------------------------------

test('route: the spawn to the hub (the stepped bridge down to the plaza)', (t) => {
  const r = runRoute(area3, toHub, { maxSeconds: 30 });
  assert.equal(r.ok, true, r.reason);
  assert.equal(r.player.groundBox, 'plaza');
  assert.equal(r.maxY, 10, 'it starts on the deck at 10');
  assert.ok(r.minY >= 5.9, `minY ${r.minY}`);
  assert.equal(count(r.events, 'respawn'), 0);
  t.diagnostic(`spawn to hub: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(2)} to ${r.maxY.toFixed(2)}`);
});

test('route: NW, from the plaza corner to k_nw, uses every fold (D once, T twice, S once, A once)', (t) => {
  const r = runRoute(area3, nwRoute(), { maxSeconds: 240, start: [-22, 6, -22] });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('k_nw'));
  const turns = r.events.filter((e) => e.type === 'turnStart');
  const by = (g: string): number => turns.filter((e) => e.type === 'turnStart' && e.group === g).length;
  assert.deepEqual([by('g_d'), by('g_t'), by('g_s'), by('g_a')], [1, 2, 1, 1], 'each fold is used');
  assert.ok(turns.some((e) => e.type === 'turnStart' && e.group === 'g_a' && e.ride), 'the arm is ridden');
  assert.equal(count(r.events, 'respawn'), 0);
  assert.ok(count(r.events, 'mantle') >= 4, 'three jump + mantle blocks and the pillar');
  assert.ok(r.maxY >= 48 - 1e-9 && r.minY >= 5.5, `y from ${r.minY} to ${r.maxY}`);
  t.diagnostic(`NW: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(2)} to ${r.maxY.toFixed(2)}, ${count(r.events, 'mantle')} mantles, ${turns.length} turns`);
});

test('route: SE, from the plaza corner to k_se (roofs, the swing, the sprint gap, two zip-mantles, the spiral)', (t) => {
  const r = runRoute(area3, seRoute(), { maxSeconds: 240, start: [22, 6, 22] });
  assert.equal(r.ok, true, r.reason);
  assert.ok(r.collected.includes('k_se'));
  assert.equal(count(r.events, 'respawn'), 0);
  assert.equal(count(r.events, 'swingStart'), 1, 'one swing: the avenue');
  const zips = r.events.filter((e) => e.type === 'zipEnd');
  assert.deepEqual(zips.map((e) => e.type === 'zipEnd' && e.anchor + ':' + e.how), ['a_dome:mantle', 'a_drum:mantle'], 'two zip-mantles');
  assert.ok(r.maxY >= 40 - 1e-9 && r.minY >= 5.9, `y from ${r.minY} to ${r.maxY}`);
  t.diagnostic(`SE: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(2)} to ${r.maxY.toFixed(2)}, ${count(r.events, 'mantle')} mantles`);
});

test('route: the folds are needed. NW without D, without T, without S or without A does not reach k_nw', () => {
  // each skip fails at a different step, for a reason: D raised is a wall, T unturned has no way to L1, S closed is a slab, A unridden is a void
  const cases: [string, ReturnType<typeof nwRoute>][] = [
    ['D', nwRoute({ d: true })],
    ['T', nwRoute({ t: true })],
    ['S', nwRoute({ s: true })],
    ['A', nwRoute({ a: true })],
  ];
  for (const [name, steps] of cases) {
    const r = runRoute(area3, steps, { maxSeconds: 240, start: [-22, 6, -22] });
    assert.equal(r.ok, false, `without ${name} the route must fail`);
    assert.ok(!r.collected.includes('k_nw'), `without ${name} the keystone is not collected: ${r.reason}`);
  }
});

// --- the cranes of this run -----------------------------------------------------------------------------------------------------------------------

test('cranes: each is collected by a bot (from a nearby start), and the ledges have a way back out', (t) => {
  const cases: { id: string; steps: RouteStep[]; start: V3; endsOn?: string; keystones?: number }[] = [
    { id: 'c_arch', steps: craneArch, start: [-2, 8.8, 58.5], endsOn: 'tw_lintel' },
    { id: 'c_under', steps: craneUnder, start: [0, 7.2, 40], endsOn: 'ab_07' },
    { id: 'c_nw', steps: craneNW, start: [-67, 6, -44], endsOn: 'nw_yard' },
    { id: 'c_chim', steps: craneChimney, start: [47, 10.5, 53], endsOn: 'se_chim' },
    { id: 'c_balc', steps: craneBalcony, start: [67.5, 16, 56], endsOn: 'se_r4' },
    { id: 'c_spire', steps: craneSpire, start: [0.5, 37.5, 7.5], endsOn: 'sp_08_shelf', keystones: 4 },
    { id: 'c_sw', steps: swCraneRoute(), start: SW_START, endsOn: 'sw_isl_s' },
    { id: 'c_ne', steps: neCraneRoute(), start: NE_START, endsOn: 'ne_r6' },
  ];
  for (const c of cases) {
    const world = new OpenWorld(area3);
    if (c.keystones) giveKeystones(world, c.keystones);
    const r = runRoute(area3, c.steps, { maxSeconds: 240, start: c.start, world });
    assert.equal(r.ok, true, `${c.id}: ${r.reason}`);
    assert.ok(r.collected.includes(c.id), `${c.id} is collected`);
    assert.equal(count(r.events, 'respawn'), 0, `${c.id}: no respawn`);
    if (c.endsOn) assert.equal(r.player.groundBox, c.endsOn, `${c.id}: the bot ends on ${c.endsOn} (for the ledges: back out)`);
    t.diagnostic(`${c.id}: ${r.seconds.toFixed(1)} s, y from ${r.minY.toFixed(1)} to ${r.maxY.toFixed(1)}`);
  }
  assert.deepEqual(area3.objectives.filter((o) => o.kind === 'crane').map((o) => o.id).sort(), cases.map((c) => c.id).sort(), 'every crane of the level has a bot');
});

// --- falls: a missed hard move drops onto something below, with a way back up ------------------------------------------------------------------

test('falls: a missed jump lands on a level below (not the void), and the bot walks back up to where it fell from', (t) => {
  // the first SE gap (roof 1 to roof 2): the street, then four 1.2 m steps back onto roof 1
  const se = runRoute(area3, fallSE, { maxSeconds: 60, start: [39, 8, 52] });
  assert.equal(se.ok, true, se.reason);
  assert.equal(se.player.groundBox, 'se_r1', 'back on roof 1');
  assert.ok(se.minY >= 2 - 1e-9 && se.minY <= 2.1, `the street caught it at y ${se.minY}`);
  assert.equal(count(se.events, 'respawn'), 0);
  // the arrival trail's 3 m gap: the trail's floor, then the ledge under the bridge and its three steps back onto the bridge
  const tr = runRoute(area3, fallTrail, { maxSeconds: 60, start: [-18, 8.8, 58.5] });
  assert.equal(tr.ok, true, tr.reason);
  assert.equal(tr.player.groundBox, 'ab_07', 'back on the bridge');
  assert.equal(count(tr.events, 'respawn'), 0);
  // a fall off the workshop yard's west edge lands on the workshop floor (the crane route of NW climbs out of it)
  const nw = new Sim(area3, [-51.5, 6, -48]);
  nw.settle();
  nw.run(120, { move: [-1, 0] });
  assert.equal(nw.p.groundBox, 'nw_floor', 'the floor caught the player 6 m below the yard');
  assert.equal(nw.count('respawn'), 0);
  t.diagnostic(`the street is ${box('se_r1').max[1] - box('se_street').max[1]} m under roof 1; the trail's floor is ${box('tw_2').max[1] - box('tt_floor').max[1]} m under its decks; the workshop floor ${box('nw_yard').max[1] - box('nw_floor').max[1]} m under the yard`);
});
