// The pure parts of the open runtime's view (src/open/render.ts, hud.ts, save.ts, levels/index.ts): what stands under a level, the
// vertex colours and UVs of a box, where cornices go, the compass's arithmetic, the saved run, and which `?stage=` ids are open levels.
// The meshes themselves are looked at in the browser (tests/e2e/open.cjs).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Z0 } from '../../src/game/foldcity/sheet.ts';
import { bearing, compassX, distanceLabel, wrapDeg } from '../../src/open/hud.ts';
import { isOpenLevel, loadOpenLevel } from '../../src/open/levels/index.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import { playground } from '../../src/open/levels/playground.ts';
import {
  BOTTOM_TONE, COPING_H, COPING_OUT, COPING_UNDER_TONE, COPING_VERTS, PAVING_CELL, PAVING_REPEAT, SIDE_FALL, SIDE_LOW_TONE, SIDE_TOP_TONE, STONE_REPEAT, SUN_FACE, SUN_FULL, TOP_TONE, TURNING_EXPOSURE, TURN_TONE, boxGeometries, corniceMatrices, craneGeometry, planSupports, sunExposure, turningExposure, uvOffset, upFaces, wallTone,
} from '../../src/open/render.ts';
import { clearRun, loadRun, saveKey, saveRun, type RunStore } from '../../src/open/save.ts';
import type { BoxDef, GroupDef, LevelDef, V3 } from '../../src/open/types.ts';
import { box, mkLevel } from './helpers.ts';

/** (positions, tones and UVs are stored as 32-bit floats) */
const near = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;

const store = (init: Record<string, string> = {}): RunStore & { data: Record<string, string> } => {
  const data = { ...init };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => void (data[k] = v), removeItem: (k) => void delete data[k] };
};
const broken: RunStore = {
  getItem: () => { throw new Error('blocked'); },
  setItem: () => { throw new Error('blocked'); },
  removeItem: () => { throw new Error('blocked'); },
};

// --- supports ----------------------------------------------------------------------------------------------------------------

test('a box reaching -20 or lower is a tower: drawn to the ground, with a row of feet about every 12 m along its length', () => {
  const level: LevelDef = mkLevel({
    boxes: [
      box('wall', [0, -30, 0], [4, 10, 40], { look: 'stone' }), // 40 m long along z
      box('stub', [20, -20, 20], [24, 0, 24], { look: 'stone' }), // -20 exactly counts
      box('high', [40, -19.9, 0], [44, 0, 4], { look: 'stone' }),
    ],
  });
  const p = planSupports(level);
  assert.deepEqual([...p.tall].sort(), ['stub', 'wall']);
  const wall = p.keepOut.filter((k) => k.a === 2);
  assert.equal(wall.length, 4, '40 m / 12 m: four squares');
  assert.deepEqual(wall.map((k) => k.b + Z0), [5, 15, 25, 35], 'in the middle of four equal parts, in sheet coordinates (b = z - Z0)');
  assert.ok(wall.every((k) => k.foot === 1 && Math.abs(k.r - (8.4 + 3)) < 1e-9), 'a 4 m wall gets the foot of a 2.8 m pier (the smallest)');
  assert.equal(p.keepOut.filter((k) => k.a === 22).length, 1, 'a short tower gets one');
  assert.equal(p.piers.length, 0, 'a tower needs no pier');
});

test('a thin paving box gets piers: pier_b from 8 x 8 m, pier_a otherwise, one every 12 m along the long side; nothing else does', () => {
  const level: LevelDef = mkLevel({
    boxes: [
      box('plaza', [-6, -1, -6], [6, 0, 6], { look: 'paving' }), // 12 x 12
      box('road', [0, -1, 20], [4, 0, 44], { look: 'paving' }), // 4 x 24
      box('wide', [50, -1, 0], [60, 0, 40], { look: 'paving' }), // 10 x 40: thick piers along the length
      box('slab', [100, -4, 0], [110, 0, 10], { look: 'paving' }), // 4 m thick: no pier
      box('block', [120, -1, 0], [130, 0, 10], { look: 'stone' }), // not paving
      box('lift', [140, -1, 0], [150, 0, 10], { look: 'paving', group: 'g' }), // moves: none
    ],
    groups: [{ id: 'g', kind: 'clock', offsets: [[0, 0, 0], [0, 5, 0]], initial: 0, periodMs: 4000, dwellMs: 2000 }],
  });
  const p = planSupports(level);
  const of = (x0: number, x1: number) => p.piers.filter((s) => s.x >= x0 && s.x <= x1);
  assert.deepEqual(of(-6, 0).map((s) => [s.piece, s.x, s.z, s.y]), [['pier_b', 0, 0, 0]]);
  assert.deepEqual(of(1, 4).map((s) => [s.piece, s.z]), [['pier_a', 26], ['pier_a', 38]]);
  assert.deepEqual(of(50, 60).map((s) => [s.piece, s.z]), [['pier_b', 5], ['pier_b', 15], ['pier_b', 25], ['pier_b', 35]]);
  assert.equal(of(100, 150).length, 0);
  // every pier has its keep-out square (pier_b's foot is the larger)
  assert.equal(p.keepOut.length, p.piers.length);
  assert.ok(p.keepOut.some((k) => k.foot === 1.7) && p.keepOut.some((k) => k.foot === 1));
});

test('the playground: what it asks of the background', () => {
  const p = planSupports(playground);
  assert.equal(p.tall.size, 0, 'it has no tower');
  assert.deepEqual(p.piers.map((s) => s.piece).filter((x, i, a) => a.indexOf(x) === i).sort(), ['pier_a', 'pier_b']);
  assert.ok(p.piers.every((s) => Number.isFinite(s.x) && Number.isFinite(s.z) && s.scale >= 0.5 && s.scale <= 1));
});

// --- boxes -------------------------------------------------------------------------------------------------------------------

/** The vertices of a geometry as { x, y, z, n, tone, u, v }. */
/** The vertices of a box's own faces, without its coping (the lip outside its footprint, and the ring on top of the lip). */
const bare = <T extends { x: number; z: number; n: number[] }>(vs: T[], r: { x0: number; x1: number; z0: number; z1: number }): T[] =>
  vs.filter((v) => v.x >= r.x0 - 1e-6 && v.x <= r.x1 + 1e-6 && v.z >= r.z0 - 1e-6 && v.z <= r.z1 + 1e-6 && v.n[1] !== 1);
const vertices = (g: ReturnType<typeof boxGeometries>['stone']) => {
  const pos = g!.getAttribute('position');
  const nor = g!.getAttribute('normal');
  const col = g!.getAttribute('color');
  const uv = g!.getAttribute('uv');
  return Array.from({ length: pos.count }, (_, i) => ({ x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i), n: [nor.getX(i), nor.getY(i), nor.getZ(i)], tone: col.getX(i), u: uv.getX(i), v: uv.getY(i) }));
};

test("a paving box: its top goes to the paving mesh (cut into cells, at a tone of 1 or a little under), everything else to the stone mesh; a stone box's top is paving too", () => {
  const b: BoxDef = { id: 'p', min: [0, -1, 0], max: [8, 0, 8], look: 'paving' };
  const g = boxGeometries([b]);
  const top = vertices(g.paving);
  assert.ok(top.length >= 4 * (8 / PAVING_CELL) ** 2, 'cut into cells of PAVING_CELL metres');
  assert.ok(top.every((v) => v.n[1] === 1 && v.tone <= TOP_TONE + 1e-4 && v.tone >= 0.85 * TOP_TONE && v.y === 0), 'tops face up, at the top tone times the tint (never above it, never more than 15 % under)');
  assert.equal(vertices(g.stone).length, 20 + COPING_VERTS, 'the bottom, four walls and the coping');
  const stone = bare(vertices(g.stone), { x0: 0, x1: 8, z0: 0, z1: 8 });
  assert.equal(stone.length, 20, 'the bottom and four walls');
  assert.ok(stone.filter((v) => v.n[1] === -1).every((v) => near(v.tone, BOTTOM_TONE)));
  assert.ok(stone.filter((v) => v.n[1] === 0).every((v) => v.tone <= SIDE_TOP_TONE + 1e-4 && v.tone >= SIDE_LOW_TONE * SUN_FACE - 1e-4));
  const s = boxGeometries([{ id: 's', min: [0, 0, 0], max: [4, 2, 4], look: 'stone' }]);
  assert.ok(vertices(s.paving).every((v) => v.y === 2 && v.n[1] === 1), 'the walkable top of a stone box is paving, as the brief says');
  assert.equal(s.stone!.getAttribute('position').count, 20 + COPING_VERTS, 'its bottom, four walls and coping are stone');
  const none = boxGeometries([{ id: 'n', min: [0, 0, 0], max: [4, 2, 4] }]);
  assert.ok(none.paving && none.stone, 'no look is stone');
});

test('walls: the tone falls from 0.6 at the top edge to 0.35, twenty metres lower, and a wall in the sun is cut to 0.3 of that', () => {
  assert.equal(wallTone(10, 10), SIDE_TOP_TONE);
  assert.equal(wallTone(10, 10 - SIDE_FALL), SIDE_LOW_TONE);
  assert.equal(wallTone(10, -100), SIDE_LOW_TONE);
  assert.ok(Math.abs(wallTone(10, 0) - 0.475) < 1e-9);
  assert.ok(near(wallTone(10, 10, SUN_FULL), SIDE_TOP_TONE * SUN_FACE), 'a wall the sun reaches head on');
  assert.ok(near(wallTone(10, 10, 0.87), SIDE_TOP_TONE * SUN_FACE), 'and anything more squarely facing it gets no more cut');
  assert.ok(wallTone(10, 10, 0.1) < wallTone(10, 10, 0) && wallTone(10, 10, 0.3) < wallTone(10, 10, 0.1), 'in between the cut grows with the exposure');
  // the sun comes from the south-west, 12 degrees up: the south face (+z) and the west face (-x) are lit, north and east are in shade
  assert.ok(near(sunExposure([0, 0, 1]), 0.866, 1e-3) && near(sunExposure([-1, 0, 0]), 0.5, 1e-3));
  assert.equal(sunExposure([0, 0, -1]), 0);
  assert.equal(sunExposure([1, 0, 0]), 0);
  const tall = boxGeometries([{ id: 't', min: [0, -30, 0], max: [4, 10, 4], look: 'stone' }], () => -96);
  const walls = bare(vertices(tall.stone), { x0: 0, x1: 4, z0: 0, z1: 4 }).filter((v) => v.n[1] === 0);
  assert.deepEqual([...new Set(walls.map((v) => v.y))].sort((a, b) => a - b), [-96, -10, 10], 'rows at the top, 20 m lower, and the drawn bottom');
  for (const v of walls) assert.ok(near(v.tone, wallTone(10, v.y, sunExposure(v.n as V3))));
  const toneOf = (n: V3) => walls.find((v) => v.n[0] === n[0] && v.n[2] === n[2] && v.y === 10)!.tone;
  assert.ok(toneOf([0, 0, 1]) < toneOf([0, 0, -1]) && toneOf([-1, 0, 0]) < toneOf([1, 0, 0]), 'a wall in the sun is darker than one in shade: the sun lights it about four times as hard as a top');
  assert.ok(near(toneOf([0, 0, -1]), SIDE_TOP_TONE) && near(toneOf([1, 0, 0]), SIDE_TOP_TONE), "walls in shade keep the brief's 0.6");
  const thin = boxGeometries([{ id: 'u', min: [0, 0, 0], max: [4, 5, 4], look: 'stone' }]);
  assert.deepEqual([...new Set(bare(vertices(thin.stone), { x0: 0, x1: 4, z0: 0, z1: 4 }).filter((v) => v.n[1] === 0).map((v) => v.y))].sort(), [0, 5], 'a low wall has no extra row');
});

test('the walls of a group that turns about y have no side to the sun (the mean exposure); about x or z every face has the one tone between the walls and the tops: a wall there may become a deck', () => {
  const b: BoxDef = { id: 'g', min: [0, 0, 0], max: [4, 5, 4], look: 'stone', group: 'g' };
  const top = (axis: 'x' | 'y' | 'z') => {
    const walls = vertices(boxGeometries([b], undefined, { turning: axis }).stone).filter((v) => v.n[1] === 0 && v.y === 5);
    return [...new Set(walls.map((v) => v.tone.toFixed(4)))].map(Number);
  };
  const about = top('y');
  assert.equal(about.length, 1, 'one tone for every side');
  assert.ok(near(about[0], wallTone(5, 5, TURNING_EXPOSURE)));
  assert.ok(TURNING_EXPOSURE > 0 && TURNING_EXPOSURE < sunExposure([0, 0, 1]));
  assert.ok(TURN_TONE > SIDE_TOP_TONE && TURN_TONE < TOP_TONE, 'a tone between the walls (0.6) and the tops (1)');
  for (const axis of ['x', 'z'] as const) {
    const g = boxGeometries([b], undefined, { turning: axis });
    // every face of the stone mesh (the walls and the underside) has the tone, with no cut in the sun; so does the top before the paving's tint
    assert.deepEqual([...new Set(vertices(g.stone).map((v) => +v.tone.toFixed(4)))], [TURN_TONE], `about ${axis}: one tone on all of the stone`);
    assert.ok(vertices(g.paving).every((v) => v.tone <= TURN_TONE + 1e-4 && v.tone >= 0.85 * TURN_TONE), `about ${axis}: the top has it, with the paving's tint`);
  }
  // a tall box has no fall of tone down its walls either: it is not a wall of a fixed height in every pose
  const tall = boxGeometries([{ id: 't', min: [0, -30, 0], max: [4, 10, 4], look: 'stone', group: 'g' }], undefined, { turning: 'z' });
  assert.deepEqual([...new Set(vertices(tall.stone).filter((v) => v.n[1] === 0).map((v) => v.y))].sort((a, c) => a - c), [-30, 10], 'no row 20 m below the top');
  assert.equal(turningExposure('x'), 0);
  assert.equal(turningExposure('y'), TURNING_EXPOSURE);
});

test('the faces that are up in some pose of a turn group: the top at state 0, and the face a quarter turn lays up (a drawbridge written upright and lowered at state 1 has its +x face for a deck)', () => {
  const g = (axis: 'x' | 'y' | 'z', states: number[]): Extract<GroupDef, { kind: 'turn' }> => ({ id: 'g', kind: 'turn', pivot: [0, 0, 0], axis, states, initial: 0, durationMs: 1000 });
  assert.deepEqual(upFaces(g('z', [0, 1])), ['+x', '+y'], 'a quarter turn about z lays the +x face up (the top falls to the -x side)');
  assert.deepEqual(upFaces(g('z', [0, -1])), ['-x', '+y'], 'the other way: the -x face');
  assert.deepEqual(upFaces(g('x', [0, 1])), ['+y', '-z'], 'about x a quarter turn lays the -z face up');
  assert.deepEqual(upFaces(g('x', [0, 2])), ['+y', '-y'], 'a half turn: the underside is up');
  assert.deepEqual(upFaces(g('y', [0, 1, 2, 3])), ['+y'], 'about y nothing but the top is ever up');
  assert.deepEqual(upFaces(g('z', [0])), ['+y']);
  // the real level: D and the slab are written upright, the spire's first flight lowered (state 0) and starts folded (state 1)
  const turn = (id: string) => {
    const t = area3.groups.find((x) => x.id === id);
    assert.ok(t && t.kind === 'turn', id);
    return t;
  };
  assert.deepEqual(upFaces(turn('g_d')), ['+x', '+y'], 'D: its east face is the deck once lowered');
  assert.deepEqual(upFaces(turn('g_r1')), ['+x', '+y'], 'the slab of the folded street');
  assert.deepEqual(upFaces(turn('g_sp')), ['+x', '+y'], "the spire's first flight: lowered at state 0, folded at state 1");
  for (const id of ['g_t', 'g_a', 'g_s']) assert.deepEqual(upFaces(turn(id)), ['+y'], `${id} turns about y`);
});

test('a box of a group that turns about z: the face that is up in another pose is paving at the one tone, the rest stone, and every face still faces outwards', () => {
  const b: BoxDef = { id: 'd', min: [-52.6, 6, -46], max: [-52, 18, -42], look: 'paving', group: 'g_d' };
  const g = boxGeometries([b], undefined, { turning: 'z', up: ['+x', '+y'] });
  const pav = vertices(g.paving);
  const onEast = pav.filter((v) => v.n[0] === 1);
  assert.ok(onEast.length >= 4 && onEast.every((v) => v.x === -52 && v.tone <= TURN_TONE + 1e-4 && v.tone >= 0.85 * TURN_TONE), 'the +x face is in the paving, in the plane x = -52, at the one tone with the tint');
  // the texture runs in metres along the face (z along it, y up it): a 12 x 4 m face is 3 x 1 repeats, cut into cells of PAVING_CELL like a top
  const du = Math.max(...onEast.map((v) => v.u)) - Math.min(...onEast.map((v) => v.u));
  const dv = Math.max(...onEast.map((v) => v.v)) - Math.min(...onEast.map((v) => v.v));
  assert.ok(Math.abs(du - 12 / PAVING_REPEAT) < 1e-4 && Math.abs(dv - 4 / PAVING_REPEAT) < 1e-4, `${du} x ${dv} repeats`);
  assert.ok(onEast.length >= 4 * (12 / PAVING_CELL) * (4 / PAVING_CELL), `${onEast.length} vertices: cut into cells`);
  const stone = vertices(g.stone);
  assert.ok(stone.every((v) => v.n[0] !== 1), 'the +x face is not in the stone any more');
  assert.deepEqual([...new Set(stone.map((v) => v.n.join(',')))].sort(), ['-1,0,0', '0,-1,0', '0,0,-1', '0,0,1'], 'the other three walls and the underside are stone');
  assert.ok(stone.every((v) => near(v.tone, TURN_TONE)), 'at the one tone');
  // a static box has paving on its top only: the +x face is a wall of stone
  const plain = boxGeometries([b]);
  assert.ok(vertices(plain.stone).some((v) => v.n[0] === 1) && vertices(plain.paving).every((v) => v.n[1] === 1));
  // every face counter-clockwise from outside, the paving faces too
  const all = boxGeometries([b], undefined, { turning: 'x', up: ['+x', '-x', '+y', '-y', '+z', '-z'] });
  const geo = all.paving!;
  const pos = geo.getAttribute('position');
  const nor = geo.getAttribute('normal');
  const idx = geo.getIndex()!;
  for (let t = 0; t < idx.count; t += 3) {
    const [a, c, d] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
    const p = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)];
    const [pa, pc, pd] = [p(a), p(c), p(d)];
    const u = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
    const w = [pd[0] - pa[0], pd[1] - pa[1], pd[2] - pa[2]];
    const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    assert.ok(cross[0] * nor.getX(a) + cross[1] * nor.getY(a) + cross[2] * nor.getZ(a) > 0, 'a triangle faces away from its normal');
  }
  assert.deepEqual([...new Set(vertices(all.paving).map((v) => v.n.join(',')))].sort(), ['-1,0,0', '0,-1,0', '0,0,-1', '0,0,1', '0,1,0', '1,0,0'], 'with every face up in some pose all six are paving');
  assert.equal(all.stone, null, 'and nothing is left for the stone');
});

test("UVs are metres on each face's plane: paving every 4 m and stone every 3 m, with a per-box offset", () => {
  const [ou, ov] = uvOffset('p');
  assert.ok(ou >= 0 && ou < 1 && ov >= 0 && ov < 1);
  assert.notDeepEqual(uvOffset('p'), uvOffset('q'), 'neighbours do not line up');
  assert.deepEqual(uvOffset('p'), uvOffset('p'));
  const g = boxGeometries([{ id: 'p', min: [4, -1, 8], max: [12, 0, 16], look: 'paving' }]);
  const top = vertices(g.paving);
  for (const v of top) {
    assert.ok(near(v.u, v.x / PAVING_REPEAT + ou) && near(v.v, v.z / PAVING_REPEAT + ov), 'top: u from x, v from z');
  }
  assert.ok(near(Math.max(...top.map((v) => v.u)) - Math.min(...top.map((v) => v.u)), 2), '8 m of paving is two repeats');
  const south = bare(vertices(g.stone), { x0: 4, x1: 12, z0: 8, z1: 16 }).filter((v) => v.n[2] === 1);
  const width = Math.max(...south.map((v) => v.u)) - Math.min(...south.map((v) => v.u));
  const height = Math.max(...south.map((v) => v.v)) - Math.min(...south.map((v) => v.v));
  assert.ok(near(width, 8 / STONE_REPEAT) && near(height, 1 / STONE_REPEAT), 'a wall: 3 m per repeat both ways');
});

test('every face is counter-clockwise seen from outside (its winding agrees with its normal): boxes, storeys and metals', () => {
  const g = boxGeometries(
    [
      { id: 'p', min: [-3, -2, -5], max: [4, 6, 7], look: 'paving' },
      { id: 'm', min: [20, -40, -5], max: [26, 40, 7], look: 'stone' },
      { id: 'r', min: [40, -40, -5], max: [46, 40, 7], look: 'paving' },
      { id: 'g', min: [60, 0, 0], max: [64, 3, 4], look: 'gilt' },
      { id: 'd', min: [70, 0, 0], max: [74, 3, 4], look: 'dark' },
      { id: 'b', min: [80, 0, 0], max: [84, 3, 4], look: 'brass' },
    ],
    () => -96,
    { storeys: true },
  );
  for (const geo of [g.paving!, g.stone!, g.gilt!, g.dark!, g.brass!]) {
    const pos = geo.getAttribute('position');
    const nor = geo.getAttribute('normal');
    const idx = geo.getIndex()!;
    for (let t = 0; t < idx.count; t += 3) {
      const [a, b, c] = [idx.getX(t), idx.getX(t + 1), idx.getX(t + 2)];
      const p = (i: number) => [pos.getX(i), pos.getY(i), pos.getZ(i)];
      const [pa, pb, pc] = [p(a), p(b), p(c)];
      const u = [pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]];
      const w = [pc[0] - pa[0], pc[1] - pa[1], pc[2] - pa[2]];
      const cross = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
      const dot = cross[0] * nor.getX(a) + cross[1] * nor.getY(a) + cross[2] * nor.getZ(a);
      assert.ok(dot > 0, 'a triangle faces away from its normal');
    }
  }
});

// --- cornices and cranes -----------------------------------------------------------------------------------------------------

test('cornices: pieces of 4 m along each top edge, the last one scaled to fit; a flush edge has none', () => {
  const none = () => false;
  const a = corniceMatrices({ id: 'a', min: [0, -1, 0], max: [12, 0, 12], look: 'paving' }, none);
  assert.equal(a.edges.length, 12, 'three pieces on each of four edges');
  assert.equal(a.corners.length, 4);
  const b = corniceMatrices({ id: 'b', min: [0, -1, 0], max: [6, 0, 4], look: 'paving' }, none);
  assert.equal(b.edges.length, 2 + 2 + 1 + 1, 'north and south: 4 m and 2 m; east and west: 4 m');
  // the 2 m piece is half length along x (the matrix's x scale), at the middle of its cell 2 m in from the north edge (z = 2)
  const short = b.edges.find((m) => Math.abs(m.elements[0] - 0.5) < 1e-9 && Math.abs(m.elements[14] - 2) < 1e-9);
  assert.ok(short, 'a half piece on the north edge');
  assert.ok(Math.abs(short.elements[12] - 5) < 1e-9, 'at x 5, the middle of the last 2 m');
  const flushSouth = corniceMatrices({ id: 'c', min: [0, -1, 0], max: [8, 0, 8], look: 'paving' }, (_x, _y, z) => z > 8);
  assert.equal(flushSouth.edges.length, 6, 'the south edge is left bare');
  assert.equal(flushSouth.corners.length, 2, 'and the two corners that meet it');
});

test('a crane is twelve triangles', () => {
  const g = craneGeometry();
  assert.equal(g.getAttribute('position').count, 36);
  assert.ok(g.getAttribute('normal').count === 36);
});

// --- compass ------------------------------------------------------------------------------------------------------------------

test('the compass: bearings (0 north, 90 east), wrap, pinning, and the label under a mark', () => {
  assert.ok(Math.abs(bearing([0, 0, 0], [0, 0, -10])) < 1e-9, 'north is -z');
  assert.ok(Math.abs(bearing([0, 0, 0], [10, 0, 0]) - 90) < 1e-9);
  assert.ok(Math.abs(Math.abs(bearing([0, 0, 0], [0, 0, 10])) - 180) < 1e-9);
  assert.equal(wrapDeg(190), -170);
  assert.equal(wrapDeg(-190), 170);
  assert.equal(wrapDeg(180), 180);
  assert.equal(wrapDeg(360), 0);
  assert.equal(compassX(0, 100), 0);
  assert.equal(compassX(45, 100), 50);
  assert.equal(compassX(-90, 100), -100);
  assert.equal(compassX(135, 100), 100, 'beyond +90 it is pinned to the right edge');
  assert.equal(compassX(-179, 100), -100, 'and beyond -90 to the left');
  assert.equal(distanceLabel([0, 0, 0], [30, 2.9, 40]), '50 m', 'under 3 m of height: no arrow');
  assert.equal(distanceLabel([0, 0, 0], [0, 12, 0]), '12 m ▲12');
  assert.equal(distanceLabel([0, 10, 0], [3, 0, 4]), '11 m ▼10');
});

// --- the saved run ------------------------------------------------------------------------------------------------------------

test('the saved run: ids, the times they were collected at, and the time so far, under fold-city:open:<level>', () => {
  assert.equal(saveKey('area3'), 'fold-city:open:area3');
  const s = store();
  const known = new Set(['k1', 'k2', 'c1']);
  assert.equal(loadRun('area3', known, s), null, 'nothing saved');
  saveRun('area3', { v: 1, collected: ['k2', 'c1'], at: { k2: 61.5, c1: 80 }, seconds: 95 }, s);
  assert.deepEqual(loadRun('area3', known, s), { v: 1, collected: ['k2', 'c1'], at: { k2: 61.5, c1: 80 }, seconds: 95 });
  assert.deepEqual(loadRun('area3', new Set(['k2']), s)?.collected, ['k2'], 'an id the level no longer has is dropped');
  assert.equal(loadRun('area3', new Set(['zz']), s), null, 'and nothing left means no run');
  clearRun('area3', s);
  assert.equal(loadRun('area3', known, s), null);
});

test('a damaged, foreign or blocked store is no saved run, and never throws', () => {
  const known = new Set(['k1']);
  for (const raw of ['', 'not json', '[]', 'null', '{"v":2,"collected":["k1"]}', '{"v":1,"collected":"k1"}', '{"v":1,"collected":[1]}'])
    assert.equal(loadRun('x', known, store({ [saveKey('x')]: raw })), null, raw);
  assert.deepEqual(loadRun('x', known, store({ [saveKey('x')]: '{"v":1,"collected":["k1","k1"],"at":{"k1":-3},"seconds":"x"}' })), { v: 1, collected: ['k1'], at: {}, seconds: 0 });
  assert.equal(loadRun('x', known, broken), null);
  assert.doesNotThrow(() => saveRun('x', { v: 1, collected: ['k1'], at: {}, seconds: 0 }, broken));
  assert.doesNotThrow(() => clearRun('x', broken));
  assert.equal(loadRun('x', known, null), null);
});

// --- the registry ---------------------------------------------------------------------------------------------------------------

test('?stage= is an open level only when the registry has it', async () => {
  assert.equal(isOpenLevel('playground'), true);
  assert.equal(isOpenLevel('area3'), true);
  for (const id of ['area1', 'proto', '', null, undefined, 'toString', '__proto__', 'constructor']) assert.equal(isOpenLevel(id), false, String(id));
  assert.equal((await loadOpenLevel('playground')).id, 'playground');
  assert.equal((await loadOpenLevel('area3')).id, 'area3');
  await assert.rejects(loadOpenLevel('nope'));
});

test('the coping: a lip along the top edge of a box that keeps its walls, lighter than the wall, shadowed under, a hair under the top; none on a fold about x or z, none under a cornice', () => {
  const g = boxGeometries([{ id: 'c', min: [0, -2, 0], max: [6, 0, 4], look: 'stone' }]);
  const all = vertices(g.stone);
  const lip = all.filter((v) => !bare([v], { x0: 0, x1: 6, z0: 0, z1: 4 }).length);
  assert.equal(lip.length, COPING_VERTS);
  const out = lip.filter((v) => v.n[1] === 0);
  assert.ok(out.every((v) => near(Math.min(Math.abs(v.x - -COPING_OUT), Math.abs(v.x - (6 + COPING_OUT)), Math.abs(v.z - -COPING_OUT), Math.abs(v.z - (4 + COPING_OUT))), 0)), 'its walls stand COPING_OUT proud');
  assert.ok(out.every((v) => v.y <= -0.01 + 1e-6 && v.y >= -COPING_H - 1e-6), 'from a hair under the top down COPING_H');
  for (const v of out) assert.ok(v.tone > wallTone(0, v.y, sunExposure(v.n as V3)) - 1e-9, 'lighter than the wall');
  const under = lip.filter((v) => v.n[1] === -1);
  assert.ok(under.length === 4 && under.every((v) => near(v.tone, COPING_UNDER_TONE) && near(v.y, -COPING_H)), 'closed underneath, in shadow');
  assert.ok(lip.filter((v) => v.n[1] === 1).every((v) => near(v.y, -0.01)), 'its top a hair under the box top, so a neighbour at the same height hides it');
  const fold = boxGeometries([{ id: 'f', min: [0, -2, 0], max: [6, 0, 4], look: 'stone', group: 'g' }], undefined, { turning: 'x' });
  assert.equal(vertices(fold.stone).filter((v) => !bare([v], { x0: 0, x1: 6, z0: 0, z1: 4 }).length).length, 0, 'a fold about x has none (its walls are decks in some pose)');
  const spin = boxGeometries([{ id: 's', min: [0, -2, 0], max: [6, 0, 4], look: 'stone', group: 'g' }], undefined, { turning: 'y' });
  assert.equal(spin.stone!.getAttribute('position').count, 20 + COPING_VERTS, 'a turntable keeps its walls, and its coping');
  const thin = boxGeometries([{ id: 't', min: [0, -0.2, 0], max: [6, 0, 4], look: 'stone' }]);
  assert.equal(thin.stone!.getAttribute('position').count, 20, 'a slab thinner than two copings has none');
});
