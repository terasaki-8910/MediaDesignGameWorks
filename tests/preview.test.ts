// Fold Mode's preview: the floor tiles a fold opens (the panel's number and the lit tiles are one set, which must agree with the
// walk maps), where they land in each section's diorama view (not under the panel or the captions, or else pointed to from the
// edge), the geometry of the rim, the outline and the squares, and the timing of the blocker's two flashes.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import * as THREE from 'three';
import { CompiledStage, actionKey, step } from '../src/core/compile.ts';
import { CELL, OPPOSITE, SIDES, cellFloor, cellKey } from '../src/core/math.ts';
import { resolveSlots } from '../src/core/slots.ts';
import type { PuzzleState, StageFile } from '../src/core/types.ts';
import { sectionDiorama, sectionStates } from '../src/game/diorama.ts';
import { EDGE, awayFrom, edgeMarks, seen, topCentre, visibleCaptions, type Rect } from '../src/game/edgeMarks.ts';
import { FLASH, PREVIEW, edgeBars, ease, flashLevel, mergeAligned, tileMarks } from '../src/game/previewLook.ts';
import { litTiles, reachChange, regionOf } from '../src/game/reach.ts';

const stage = resolveSlots(JSON.parse(readFileSync('src/stages/area1.json', 'utf8')) as StageFile);
const cs = new CompiledStage(stage);

/** The cells a player at `cell` can walk to in `state`, worked out here by a walk over the walk map's open edges and tether links (not by its regions). */
function walkFrom(state: PuzzleState, cell: string): Set<string> {
  const wm = cs.walkMap(state);
  const out = new Set<string>();
  if (!wm.tiles.has(cell)) return out;
  const queue = [cell];
  while (queue.length) {
    const key = queue.pop()!;
    if (out.has(key)) continue;
    out.add(key);
    const tile = wm.tiles.get(key)!;
    for (const side of SIDES) {
      if (!tile.open[side]) continue;
      const next = wm.tiles.get(cellKey(step(tile.cell, side)));
      if (next?.open[OPPOSITE[side]]) queue.push(next.key);
    }
    for (const l of wm.links) {
      if (l.from === key) queue.push(l.to);
      if (l.to === key) queue.push(l.from);
    }
  }
  return out;
}

/** Every (section, state of its groups, console, option) of the stage. */
function* everyOption() {
  for (const sec of stage.sections)
    for (const state of sectionStates(cs, sec))
      for (const id of sec.consoles) for (const o of cs.consoleActions(id, state)) yield { sec, state, console: id, option: o };
}

test('the tiles a fold opens are the walk maps\' own: what the player can walk to after it and could not before', () => {
  let n = 0;
  let opened = 0;
  for (const { state, console: id, option } of everyOption()) {
    const cell = cellKey(cs.consoles.get(id)!.at);
    const target = cs.apply(state, option.action);
    const before = walkFrom(state, cell);
    const after = walkFrom(target, cell);
    const { gained, lost } = reachChange(cs, state, target, cell);
    const what = `${id} ${actionKey(option.action)} from ${cs.stateKey(state)}`;
    assert.deepEqual(new Set(gained), new Set([...after].filter((k) => !before.has(k))), `${what}: the tiles gained`);
    assert.deepEqual(new Set(lost), new Set([...before].filter((k) => !after.has(k))), `${what}: the tiles lost`);
    assert.equal(gained.length, new Set(gained).size, `${what}: no tile twice`);
    // (the same region as the console's cell, by the walk map's own regions)
    assert.deepEqual(regionOf(cs, target, cell), after, `${what}: the region of the console's cell after the fold`);
    n++;
    opened += gained.length;
  }
  assert.ok(n > 100 && opened > 100, `many options were checked (${n}, with ${opened} tiles opened)`);
});

test('the lit tiles are those tiles, each where its floor is in the world once the fold is done', () => {
  for (const { state, console: id, option } of everyOption()) {
    const target = cs.apply(state, option.action);
    const { gained } = reachChange(cs, state, target, cellKey(cs.consoles.get(id)!.at));
    const lit = litTiles(cs, target, gained);
    assert.deepEqual(lit.map((t) => t.key), gained, 'one square for each tile the panel counts');
    const wm = cs.walkMap(target);
    for (const t of lit) {
      const tile = wm.tiles.get(t.key)!;
      const f = cellFloor(tile.cell);
      assert.deepEqual([t.x, t.y, t.z], [f[0], tile.floorY, f[2]], `tile ${t.key}: the middle of its floor, at the height the walkway has`);
      assert.equal(t.module, tile.module);
    }
  }
});

test('the first fold of the first puzzle opens three tiles, the cube\'s roll eight, the tower\'s turn five (the numbers the panel prints)', () => {
  const count = (consoleId: string, key: string, state: PuzzleState) => {
    const o = cs.consoleActions(consoleId, state).find((x) => actionKey(x.action) === key)!;
    return reachChange(cs, state, cs.apply(state, o.action), cellKey(cs.consoles.get(consoleId)!.at)).gained.length;
  };
  // (sections 2 and 3 start from what a player has after solving the puzzles before them)
  const start1 = cs.initialState();
  assert.equal(count('c0', 'c0:set1', start1), 3);
  const solved1 = { ...start1, g_b0: 1, g_b1: 1 };
  assert.equal(count('c_roll', 'c_roll:x90', solved1), 8);
  assert.equal(count('c_t1', 'c_t1:set0', solved1), 5);
});

test('a fold that is blocked is not previewed with tiles: the panel counts nothing for it', () => {
  // the stage blocks only the Fold Gate's folds; this is the street lowered with the tower's arms in the way
  const state = { ...cs.initialState(), g_tower: 0 };
  const o = cs.consoleActions('c_h', state).find((x) => x.blockedBy.length > 0);
  assert.ok(o, 'the street console has a blocked option there');
  assert.deepEqual(o.blockedBy, ['m_tower']);
});

// ---- where the lit tiles land on screen ----

/** The panel and the status label as the CSS lays them (hud.ts, styles.css): the panel is as wide as 560 px or the window less 2 x 16, 32 px off the bottom, and 172 px tall (212 on a phone, where its help line wraps). */
function covered(w: number, h: number): Rect[] {
  const pw = Math.min(560, w - 32);
  const ph = w < 600 ? 212 : 172;
  return [
    { x0: (w - pw) / 2, y0: h - 32 - ph, x1: (w + pw) / 2, y1: h - 32 },
    { x0: 16, y0: 16, x1: 250, y1: 48 },
  ];
}

/** The screen points (CSS px) of every tile the fold opens, over every option of every section, in a window of this size. */
function litPoints(w: number, h: number) {
  const out: { what: string; points: { x: number; y: number }[] }[] = [];
  for (const [i, sec] of stage.sections.entries()) {
    const pose = sectionDiorama(cs, sec, 'fold').pose(w / h);
    const cam = new THREE.PerspectiveCamera(pose.fov, w / h, 0.1, 2000);
    cam.position.copy(pose.pos);
    cam.lookAt(pose.look);
    cam.updateMatrixWorld();
    cam.updateProjectionMatrix();
    for (const state of sectionStates(cs, sec))
      for (const id of sec.consoles)
        for (const o of cs.consoleActions(id, state)) {
          if (o.blockedBy.length) continue;
          const target = cs.apply(state, o.action);
          const { gained } = reachChange(cs, state, target, cellKey(cs.consoles.get(id)!.at));
          const points = litTiles(cs, target, gained).map((t) => {
            const v = new THREE.Vector3(t.x, t.y, t.z).project(cam);
            return { x: ((v.x + 1) / 2) * w, y: ((1 - v.y) / 2) * h };
          });
          out.push({ what: `section ${i + 1}, ${id} ${actionKey(o.action)} from ${cs.stateKey(state)} at ${w}x${h}`, points });
        }
  }
  return out;
}

test('in a wide window every lit tile is in the picture, clear of the panel and the captions', () => {
  for (const [w, h] of [[1280, 720], [1920, 1080], [1440, 900], [2560, 1080]]) {
    const rects = covered(w, h);
    for (const { what, points } of litPoints(w, h))
      for (const p of points) assert.ok(seen(p, { width: w, height: h }, rects), `${what}: a lit tile at (${p.x.toFixed(0)}, ${p.y.toFixed(0)}) cannot be seen`);
  }
});

test('in a narrow or a square window, the tiles that cannot be seen are pointed to from the edge, and the marks add up to them', () => {
  let pointed = 0;
  for (const [w, h] of [[1024, 768], [768, 1024], [360, 640], [640, 360]]) {
    const view = { width: w, height: h };
    const rects = covered(w, h);
    for (const { what, points } of litPoints(w, h)) {
      const r = edgeMarks(points, view, rects);
      assert.equal(r.seen + r.marks.reduce((s, m) => s + m.n, 0), points.length, `${what}: every tile is seen or counted in a mark`);
      assert.equal(r.seen, points.filter((p) => seen(p, view, rects)).length);
      for (const m of r.marks) {
        assert.ok(m.x >= EDGE.inset - 1 && m.x <= w - EDGE.inset + 1 && m.y >= EDGE.inset - 1 && m.y <= h - EDGE.inset + 1, `${what}: a mark is inside the window (${m.x.toFixed(0)}, ${m.y.toFixed(0)})`);
        assert.ok(seen(m, view, rects, 0), `${what}: and not under the panel`);
        pointed += m.n;
      }
    }
  }
  assert.ok(pointed > 0, 'some tile in these windows is off the picture (the next section\'s walkway, beyond the frame of the cube\'s puzzle)');
});

test('an edge marker stands at the edge nearest the tile, points at it, and the markers close together are one with a count', () => {
  const view = { width: 1000, height: 600 };
  const panel: Rect = { x0: 200, y0: 420, x1: 800, y1: 570 };
  // off the right edge: a marker at the right, pointing right
  let r = edgeMarks([{ x: 1300, y: 300 }], view, []);
  assert.equal(r.seen, 0);
  assert.equal(r.marks.length, 1);
  assert.equal(r.marks[0].x, 1000 - EDGE.inset);
  assert.equal(r.marks[0].y, 300);
  assert.ok(Math.abs(r.marks[0].angle) < 1e-9);
  // under the panel: a marker above it, pointing down at the tile
  r = edgeMarks([{ x: 500, y: 500 }], view, [panel]);
  assert.equal(r.marks.length, 1);
  assert.ok(r.marks[0].y < panel.y0, 'above the panel');
  assert.ok(Math.abs(r.marks[0].angle - Math.PI / 2) < 0.2, 'pointing down');
  // three off the top edge, two of them close: two markers, the counts 2 and 1; one tile in the picture
  r = edgeMarks([{ x: 300, y: -20 }, { x: 330, y: -60 }, { x: 800, y: -30 }, { x: 500, y: 200 }], view, [panel]);
  assert.equal(r.seen, 1);
  assert.deepEqual(r.marks.map((m) => m.n).sort(), [1, 2]);
  for (const m of r.marks) assert.equal(m.y, EDGE.inset);
});

// ---- the geometry and the timing of the look ----

const boxOf = (g: THREE.BufferGeometry) => {
  g.computeBoundingBox();
  return g.boundingBox!;
};

test('the preview\'s flash: two bumps, then none', () => {
  assert.equal(flashLevel(-1), 0);
  assert.equal(flashLevel(0), 0);
  const peaks: number[] = [];
  let last = 0;
  let rising = true;
  for (let t = 0; t < 2; t += 0.002) {
    const v = flashLevel(t);
    if (rising && v < last - 1e-9) {
      peaks.push(t);
      rising = false;
    } else if (!rising && v > last + 1e-9) rising = true;
    last = v;
  }
  assert.equal(peaks.length, FLASH.count, 'it flashes twice');
  assert.ok(Math.abs(peaks[0] - FLASH.length / 2) < 0.02 && Math.abs(peaks[1] - (FLASH.pitch + FLASH.length / 2)) < 0.02, 'each peak in the middle of its bump');
  assert.ok(flashLevel(FLASH.length / 2) > 0.99, 'a full flash');
  assert.equal(flashLevel(FLASH.length + 0.01), 0, 'and dark between the two');
  assert.equal(flashLevel(FLASH.pitch * FLASH.count), 0);
  assert.equal(flashLevel(5), 0, 'and it stays at the resting red after');
  assert.equal(ease(0), 0);
  assert.equal(ease(1), 1);
  assert.ok(ease(0.25) < 0.25 && ease(0.75) > 0.75, 'in and out');
});

test('the rim: twelve bars for a box, eight for a shaft that is cut off, one run for a bridge of tiles, dashes for the outline', () => {
  const origin = new THREE.Vector3(10, 20, 30);
  const box = { min: [10, 20, 30] as const, max: [14, 20.6, 34] as const };
  const g = edgeBars([box], { width: 0.2, grow: 0.1, origin })!;
  assert.equal(g.getAttribute('position').count / 8, 12, 'a bar on each edge');
  const b = boxOf(g);
  assert.ok(Math.abs(b.min.x - -0.2) < 1e-6 && Math.abs(b.max.x - 4.2) < 1e-6 && Math.abs(b.min.y - -0.2) < 1e-6 && Math.abs(b.max.y - 0.8) < 1e-6, 'standing off the box by grow and half a bar, relative to the origin');
  // a shaft 40 m deep: only its top shows, and no bottom edges
  const shaft = edgeBars([{ min: [0, -40, 0], max: [4, 0, 4] }], { width: 0.2, grow: 0, origin: new THREE.Vector3(), shaft: { above: 14, keep: 6 } })!;
  assert.equal(shaft.getAttribute('position').count / 8, 8);
  assert.ok(boxOf(shaft).min.y > -6.2);
  // three tiles in a row are one box
  const row = [0, 1, 2].map((i) => ({ min: [i * CELL, 0, 0] as const, max: [(i + 1) * CELL, 0.6, CELL] as const }));
  assert.deepEqual(mergeAligned(row), [{ min: [0, 0, 0], max: [12, 0.6, CELL] }]);
  // ... but not boxes that differ in their cross-section (the arms of the tower), or that do not touch
  const arms = [{ min: [0, 0, 0] as const, max: [4, 1, 4] as const }, { min: [4, 0, 0] as const, max: [12, 1, 2] as const }, { min: [20, 0, 0] as const, max: [24, 1, 4] as const }];
  assert.equal(mergeAligned(arms).length, 3);
  // dashes: the same edges, cut in pieces that start and end at the corners
  const dashed = edgeBars([{ min: [0, 0, 0], max: [8, 1, 4] }], { width: 0.1, grow: 0, origin: new THREE.Vector3(), dash: [0.9, 0.75] })!;
  assert.ok(dashed.getAttribute('position').count / 8 > 12, 'cut into dashes');
  assert.deepEqual(boxOf(dashed).min.toArray().map((x) => Math.round(x * 100) / 100), [-0.05, -0.05, -0.05]);
});

test('the squares on the tiles: a bright frame between dark keylines over a fill, inside the tile, with an alpha for each vertex', () => {
  const origin = new THREE.Vector3(100, 0, 100);
  const g = tileMarks([{ x: 102, y: 12, z: 102 }, { x: 106, y: 12, z: 102 }], origin)!;
  assert.equal(g.getAttribute('position').count, 2 * 13 * 4, 'thirteen rectangles for each tile');
  assert.equal(g.getAttribute('color').itemSize, 4, 'RGBA');
  const b = boxOf(g);
  const half = CELL / 2 - PREVIEW.tile.inset + PREVIEW.tile.line;
  assert.ok(Math.abs(b.min.x - (2 - half)) < 1e-6 && Math.abs(b.max.x - (6 + half)) < 1e-6, 'inside the cells, inset from their edges');
  assert.ok(b.min.y > 12 && b.max.y < 12.2, 'just above the floor');
  let glow = 0;
  const c = g.getAttribute('color');
  for (let i = 0; i < c.count; i++) glow = Math.max(glow, c.getX(i), c.getY(i), c.getZ(i));
  assert.ok(glow > 2, 'the frame is brighter than the screen\'s white: it glows');
  assert.equal(tileMarks([], origin), null);
});

// ---- the two captions: where the group is now, and where it will be ----

test('the captions stand on the part of the group that moves: the far end of a bridge that turns, nothing for a cube that rolls about its middle', () => {
  const tile = (x: number, z: number) => ({ min: [x, 0, z] as const, max: [x + CELL, 0.6, z + CELL] as const });
  const northSouth = [0, 1, 2].map((i) => tile(0, i * CELL)); // a bridge of three tiles along z, middle one at z 4..8
  const eastWest = [0, 1, 2].map((i) => tile(-CELL + i * CELL, CELL)); // the same bridge turned to lie along x
  const now = awayFrom(northSouth, eastWest)!;
  assert.ok(now, 'the end of the north-south bridge that the east-west one does not cover');
  assert.equal(now.x, CELL / 2);
  assert.ok(now.z === CELL / 2 || now.z === CELL * 2.5, 'an end tile of the bridge');
  const then = awayFrom(eastWest, northSouth)!;
  assert.ok(then && (then.x === -CELL / 2 || then.x === CELL * 1.5), 'and the end of the turned bridge');
  const cube = [{ min: [0, 0, 0] as const, max: [12, 12, 12] as const }];
  assert.equal(awayFrom(cube, cube), null, 'a cube that turns about its middle has no part that stays behind');
  assert.deepEqual(topCentre([{ min: [0, 0, 0], max: [4, 5, 4] }, { min: [4, 0, 0], max: [8, 8, 4] }, { min: [8, 0, 0], max: [12, 8.4, 4] }]), { x: 8, y: 8.4, z: 2 }, 'the middle of the top boxes');
  assert.equal(topCentre([]), null);
  // in the stage: the bridges, the tower and the street have a 'now' caption, the cube has none
  const near = (group: string, state: PuzzleState) => cs.worldBoxes(state).filter((b) => cs.modules.find((m) => m.id === b.module)?.group === group);
  const start = cs.initialState();
  assert.ok(awayFrom(near('g_b0', start), near('g_b0', { ...start, g_b0: 1 })), 'the near bridge');
  assert.ok(awayFrom(near('g_tower', start), near('g_tower', { ...start, g_tower: 0 })), 'the tower');
  assert.ok(awayFrom(near('g_street', start), near('g_street', { ...start, g_street: 1 })), 'the street');
  for (const k of [1, 2, 3]) assert.equal(awayFrom(near('g_cube', start), near('g_cube', { ...start, g_cube: k })), null, `the cube's pose ${k}`);
});

test('a caption that cannot be seen is left out, and the "now" caption too when it would stand on the other one', () => {
  const view = { width: 1000, height: 600 };
  const panel: Rect = { x0: 200, y0: 420, x1: 800, y1: 570 };
  const spots = [{ x: 300, y: 200, kind: 'now' as const }, { x: 340, y: 210, kind: 'then' as const }];
  assert.deepEqual(visibleCaptions(spots, view, [panel]).map((c) => c.kind), ['then'], 'the two are close: only the one that says where it will be');
  const apart = [{ x: 100, y: 200, kind: 'now' as const }, { x: 600, y: 210, kind: 'then' as const }];
  assert.deepEqual(visibleCaptions(apart, view, [panel]).map((c) => c.kind), ['now', 'then']);
  const hidden = [{ x: 100, y: 200, kind: 'now' as const }, { x: 500, y: 500, kind: 'then' as const }];
  assert.deepEqual(visibleCaptions(hidden, view, [panel]).map((c) => c.kind), ['now'], 'under the panel: left out');
});
