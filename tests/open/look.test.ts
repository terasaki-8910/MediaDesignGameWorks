// How the open runtime's boxes read on screen (src/open/render.ts, docs/art-brief.md): the paving's colour cells, the storeys of the tall
// masses, the metal looks, and the sun-side colour of the kit's cornices. The geometry is checked here; how it looks is judged in the
// browser (tests/e2e/open.cjs, and the shots of the review).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { noise } from '../../src/game/kit.ts';
import {
  BAND_H, BAND_OUT, BAND_TONE, CORNICE_H, CORNICE_OUT, PAVING_CELL, PAVING_REPEAT, STOREY_FROM, STOREY_HEIGHT, SUN_FACE, TURNING_EXPOSURE, boxGeometries, corniceMatrices, corniceTint,
  cutLines, hasStoreys, pavingTint, sunExposure, uvOffset, wallTone,
} from '../../src/open/render.ts';
import type { BoxDef, V3 } from '../../src/open/types.ts';

const near = (a: number, b: number, eps = 1e-4) => Math.abs(a - b) < eps;

type Geo = NonNullable<ReturnType<typeof boxGeometries>['stone']>;
const verts = (g: Geo) => {
  const pos = g.getAttribute('position');
  const nor = g.getAttribute('normal');
  const col = g.getAttribute('color');
  return Array.from({ length: pos.count }, (_, i) => ({ x: pos.getX(i), y: pos.getY(i), z: pos.getZ(i), n: [nor.getX(i), nor.getY(i), nor.getZ(i)] as V3, c: [col.getX(i), col.getY(i), col.getZ(i)] as V3 }));
};
const sorted = (a: Iterable<number>) => [...new Set([...a].map((x) => Math.round(x * 1e4) / 1e4))].sort((p, q) => p - q);

// --- paving cells --------------------------------------------------------------------------------------------------------------

test('paving tops are cut into cells on the texture\'s own repeat, so every vertex of a cell edge is on a repeat line (or at the box edge)', () => {
  const b: BoxDef = { id: 'plaza', min: [-24, 5, -24], max: [24, 6, 24], look: 'paving' };
  const [ou, ov] = uvOffset(b.id);
  const top = verts(boxGeometries([b]).paving!);
  const xs = sorted(top.map((v) => v.x));
  const zs = sorted(top.map((v) => v.z));
  const ends: number[] = [-24, 24];
  for (const [list, off] of [[xs, ou], [zs, ov]] as const)
    for (const p of list) {
      if (ends.includes(p)) continue;
      const cells = (p / PAVING_REPEAT + off) * (PAVING_REPEAT / PAVING_CELL);
      assert.ok(near(cells, Math.round(cells), 1e-3), `${p} is on a cell line of the texture (u = ${(p / PAVING_REPEAT + off).toFixed(4)})`);
    }
  for (const list of [xs, zs]) for (let i = 1; i < list.length; i++) assert.ok(list[i] - list[i - 1] <= PAVING_CELL + 1e-3 && list[i] - list[i - 1] > 1e-3, 'a cell is at most PAVING_CELL wide');
  assert.ok(xs.length >= 48 / PAVING_CELL && zs.length >= 48 / PAVING_CELL, '48 m of paving is cut at least every PAVING_CELL metres');
  // every texture repeat line (every 4 m of the offset grid) is a cut
  const lines = cutLines(-24, 24, ou);
  for (let k = Math.ceil(-24 / PAVING_REPEAT + ou); k * PAVING_REPEAT - ou * PAVING_REPEAT < 24; k++) {
    const p = k * PAVING_REPEAT - ou * PAVING_REPEAT;
    if (p > -24 + 1e-6 && p < 24 - 1e-6) assert.ok(lines.some((l) => near(l, p)), `repeat line at ${p.toFixed(3)}`);
  }
});

test("the paving's colour varies by place by the formula of the kit's tintPaving (broad and fine noise, no walking line): lighter and darker patches, a touch warmer where light", () => {
  for (const [x, z] of [[0, 0], [13.7, -4.2], [-60, 91.5]] as const) {
    const broad = noise(x / 5.3 + 11.2, z / 5.3 - 4.7);
    const fine = noise(x / 1.7 - 3.1, z / 1.7 + 8.9);
    const v = 1 - 0.09 * broad - 0.04 * fine;
    const t = pavingTint(x, z);
    assert.ok(near(t[0], v) && near(t[1], v * (0.985 + 0.015 * (1 - broad))) && near(t[2], v * (0.965 + 0.035 * (1 - broad))), `tint at ${x}, ${z}`);
  }
  const b: BoxDef = { id: 'plaza', min: [-24, 5, -24], max: [24, 6, 24], look: 'paving' };
  const top = verts(boxGeometries([b]).paving!);
  const reds = top.map((v) => v.c[0]);
  assert.ok(Math.max(...reds) - Math.min(...reds) > 0.05, 'a big plaza shows lighter and darker patches');
  assert.ok(top.every((v) => v.c[0] <= 1 + 1e-6 && v.c[0] >= 0.86 && v.c[0] >= v.c[1] - 1e-6 && v.c[1] >= v.c[2] - 1e-6), 'never above 1, at most 13 % + a little under, warmer (red over blue) where lighter');
  // two boxes that meet agree on the colour along the joint: the tint is a function of the place alone
  const a: BoxDef = { id: 'a', min: [-8, 0, 0], max: [0, 1, 8], look: 'paving' };
  const c: BoxDef = { id: 'c', min: [0, 0, 0], max: [8, 1, 8], look: 'paving' };
  const joint = (box: BoxDef, x: number) => new Map(verts(boxGeometries([box]).paving!).filter((v) => v.x === x).map((v) => [v.z, v.c[0]]));
  const left = joint(a, 0);
  const right = joint(c, 0);
  const shared = [...left.keys()].filter((z) => right.has(z));
  assert.ok(shared.length >= 2, 'both have vertices on the joint');
  for (const z of shared) assert.ok(near(left.get(z)!, right.get(z)!), `colour at z ${z}`);
});

// --- storeys -------------------------------------------------------------------------------------------------------------------

test('a stone mass whose top is over 10 m gets a band every 6 m down from the top (0.25 m tall, 0.12 m proud, darker) and a cornice (0.4 m tall, 0.2 m proud), in its own two meshes', () => {
  const b: BoxDef = { id: 'tower', min: [0, -40, 0], max: [10, 40, 8], look: 'stone' };
  const plain = boxGeometries([b], () => -96);
  const g = boxGeometries([b], () => -96, { storeys: true });
  assert.deepEqual([g.gilt, g.dark, g.brass], [null, null, null], 'no mesh of another material: no draw call is added');
  assert.ok(g.stone!.getAttribute('position').count > plain.stone!.getAttribute('position').count && g.paving!.getAttribute('position').count > plain.paving!.getAttribute('position').count);
  const stone = verts(g.stone!);
  // west face of the bands: x = -0.12
  const west = stone.filter((v) => near(v.x, -BAND_OUT) && v.n[0] === -1);
  const ys = sorted(west.map((v) => v.y));
  const his = Array.from({ length: 22 }, (_, i) => 40 - STOREY_HEIGHT * (i + 1));
  assert.deepEqual(ys, sorted([...his, ...his.map((h) => h - BAND_H)]), '22 bands, from 34 down to -92, each 0.25 m tall');
  assert.ok(Math.min(...ys) >= -96 + 1, 'they stop above the drawn bottom');
  for (const v of west) {
    const wallHere = wallTone(40, v.y, sunExposure(v.n));
    assert.ok(near(v.c[0], wallHere * BAND_TONE) && v.c[0] < wallHere, 'a band is darker than the wall at its height');
  }
  // all four sides
  for (const [pred, label] of [[(v: (typeof stone)[0]) => near(v.x, 10 + BAND_OUT) && v.n[0] === 1, 'east'], [(v: (typeof stone)[0]) => near(v.z, -BAND_OUT) && v.n[2] === -1, 'north'], [(v: (typeof stone)[0]) => near(v.z, 8 + BAND_OUT) && v.n[2] === 1, 'south']] as const)
    assert.equal(sorted(stone.filter(pred).map((v) => v.y)).length, 44, `bands on the ${label} side`);
  // the cornice: 0.2 m proud, 0.4 m tall under the top edge; its top is a ring of paving just under the box's top
  const corniceFace = stone.filter((v) => near(v.x, -CORNICE_OUT) && v.n[0] === -1);
  assert.deepEqual(sorted(corniceFace.map((v) => v.y)), [40 - CORNICE_H, 40]);
  const ring = verts(g.paving!).filter((v) => v.x < 0 && v.n[1] === 1);
  assert.ok(ring.length >= 4 && ring.every((v) => v.y < 40 && v.y > 39.9 && v.x >= -CORNICE_OUT - 1e-6), 'the cornice top is paving, a hair under the top');
});

test('who gets storeys: stone and paving masses over 10 m and at least 3 m tall, static ones only; the cornice is stone\'s alone', () => {
  const t = (look: BoxDef['look'], min: V3, max: V3): BoxDef => ({ id: 'x', min, max, look });
  assert.equal(hasStoreys(t('stone', [0, -40, 0], [4, STOREY_FROM + 0.1, 4])), 'stone');
  assert.equal(hasStoreys(t(undefined, [0, -40, 0], [4, 30, 4])), 'stone', 'no look is stone');
  assert.equal(hasStoreys(t('paving', [0, -40, 0], [4, 30, 4])), 'paving', 'the roofs are paving masses');
  assert.equal(hasStoreys(t('stone', [0, -40, 0], [4, STOREY_FROM, 4])), null, 'a top at exactly 10 m is not over it');
  assert.equal(hasStoreys(t('stone', [0, 29, 0], [4, 30, 4])), null, 'a 1 m slab is not a storey');
  assert.equal(hasStoreys(t('paving', [0, 28.5, 0], [4, 30, 4])), null, 'nor is a deck');
  assert.equal(hasStoreys(t('stone', [0, 20, 0], [4, 30, 4]), -96), 'stone', 'drawn down to the ground it is a tower');
  for (const look of ['gilt', 'dark', 'brass'] as const) assert.equal(hasStoreys(t(look, [0, -40, 0], [4, 30, 4])), null, `${look} has none`);
  // only where asked: a moving group's boxes are not given storeys
  const b = t('stone', [0, -40, 0], [4, 30, 4]);
  const bare = boxGeometries([b]).stone!.getAttribute('position').count;
  assert.ok(!verts(boxGeometries([b]).stone!).some((v) => near(v.x, -BAND_OUT) || near(v.x, -CORNICE_OUT)), 'by default: the bare box');
  assert.ok(boxGeometries([b], undefined, { storeys: true }).stone!.getAttribute('position').count > bare);
  // a paving mass: bands, no cornice
  const roof = boxGeometries([t('paving', [0, -40, 0], [10, 30, 8])], () => -96, { storeys: true });
  const stone = verts(roof.stone!);
  assert.ok(stone.some((v) => near(v.x, -BAND_OUT)), 'it has bands');
  assert.ok(!stone.some((v) => near(v.x, -CORNICE_OUT)), 'but no cornice: the kit puts its own on the top edge');
  assert.equal(roof.paving!.getAttribute('position').count, verts(boxGeometries([t('paving', [0, -40, 0], [10, 30, 8])]).paving!).length, 'and the top is not given a ring');
});

// --- looks ---------------------------------------------------------------------------------------------------------------------

test("a box that looks 'gilt', 'dark' or 'brass' is drawn whole in that metal (top and sides): nothing of it goes to the paving or stone meshes", () => {
  for (const look of ['gilt', 'dark', 'brass'] as const) {
    const g = boxGeometries([{ id: 'm', min: [0, 80, 0], max: [8, 85, 8], look }], undefined, { storeys: true });
    const others = (['paving', 'stone', 'gilt', 'dark', 'brass'] as const).filter((k) => k !== look);
    for (const k of others) assert.equal(g[k], null, `${look}: no ${k}`);
    assert.equal(g[look]!.getAttribute('position').count, 24, `${look}: six faces, and no storeys though it is tall and high`);
    const v = verts(g[look]!);
    assert.ok(v.filter((p) => p.n[1] === 1).every((p) => p.y === 85), 'its top is in the metal');
  }
});

// --- the kit's cornices --------------------------------------------------------------------------------------------------------

test('the kit cornices take the sun cut of their side: north and east keep their tone, south and west (towards the sun) are cut; a corner is the mean of its two sides', () => {
  assert.ok(near(corniceTint(0, false), 1) && near(corniceTint(1, false), 1), 'north and east');
  assert.ok(near(corniceTint(2, false), SUN_FACE, 1e-3) && near(corniceTint(3, false), SUN_FACE, 1e-3), 'south and west');
  assert.ok(near(corniceTint(0, true), 1) && near(corniceTint(1, true), (1 + SUN_FACE) / 2, 1e-3) && near(corniceTint(2, true), SUN_FACE, 1e-3) && near(corniceTint(3, true), (SUN_FACE + 1) / 2, 1e-3));
  const mean = wallTone(0, 0, TURNING_EXPOSURE) / wallTone(0, 0, 0);
  for (const turn of [0, 1, 2, 3]) {
    assert.ok(near(corniceTint(turn, false, 'y'), mean), 'a group turning about y: one colour on every side');
    assert.ok(near(corniceTint(turn, false, 'x'), 1) && near(corniceTint(turn, true, 'z'), 1), 'about x or z: no cut');
  }
  const none = () => false;
  const a = corniceMatrices({ id: 'a', min: [0, -1, 0], max: [12, 0, 12], look: 'paving' }, none);
  assert.deepEqual([0, 1, 2, 3].map((t) => a.edgeTurns.filter((x) => x === t).length), [3, 3, 3, 3], 'every piece says which side it stands on');
  assert.deepEqual(a.cornerTurns, [0, 1, 2, 3]);
  assert.equal(a.edgeTurns.length, a.edges.length);
  const south = corniceMatrices({ id: 'c', min: [0, -1, 0], max: [8, 0, 8], look: 'paving' }, (_x, _y, z) => z > 8);
  assert.deepEqual(south.cornerTurns, [0, 3], 'the corners that meet the bare south edge are left out, with their turns');
  assert.ok(!south.edgeTurns.includes(2));
});
