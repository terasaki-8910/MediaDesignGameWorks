// The static checks of a level: the playground is clean, and each rule is shown to catch its failure.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { checkLevel, type CheckRule, type Problem } from '../../src/open/check.ts';
import { playground } from '../../src/open/levels/playground.ts';
import type { LevelDef } from '../../src/open/types.ts';
import { box } from './helpers.ts';

function variant(patch: (l: LevelDef) => void): LevelDef {
  const l: LevelDef = structuredClone(playground);
  patch(l);
  return l;
}

const rules = (ps: Problem[]): CheckRule[] => [...new Set(ps.map((p) => p.rule))];

test('the playground has no problems', () => {
  assert.deepEqual(checkLevel(playground), []);
});

test('sweep: a turn group whose sweep passes through a box outside the group is reported', () => {
  const ps = checkLevel(variant((l) => l.boxes.push(box('cap', [-1, -2.6, -40], [1, -1, -39]))));
  assert.deepEqual(rules(ps), ['sweep']);
  assert.ok(ps[0].ids.includes('g_bridge') && ps[0].ids.includes('cap'));
  // a box on the far side of a clock path or a turn path is found too
  const post = checkLevel(variant((l) => l.boxes.push(box('stub', [6.5, -1, -0.5], [7.5, 2, 0.5]))));
  assert.deepEqual(rules(post), ['sweep'], 'the turntable (centre 11) sweeps radius 4.2 m');
  assert.ok(post[0].ids.includes('g_turn'));
});

test('clock: a clock box whose path passes through a static box is reported', () => {
  const ps = checkLevel(variant((l) => l.boxes.push(box('beam', [6, 3, -58], [10, 4, -54]))));
  assert.deepEqual(rules(ps), ['clock']);
  assert.ok(ps[0].ids.includes('g_lift') && ps[0].ids.includes('beam'));
});

test('inside: the spawn, a handle, a ring, an objective and the goal inside a box are reported', () => {
  const cases: [string, (l: LevelDef) => void][] = [
    ['spawn', (l) => (l.spawn.at = [0, -0.5, 2])],
    ['h_bridge', (l) => (l.handles[0].at = [0, -2.5, -32])],
    ['a_swing', (l) => (l.anchors[0].at = [0, -0.5, 0])],
    ['k1', (l) => (l.objectives[0].at = [15, 9.5, -54])],
    ['goal', (l) => (l.goal.at = [16.5, 9.5, -51])],
  ];
  for (const [what, patch] of cases) {
    const ps = checkLevel(variant(patch));
    assert.deepEqual(rules(ps), ['inside'], what);
    assert.ok(ps[0].ids.includes(what), `${what}: ${JSON.stringify(ps)}`);
  }
  // empty at rest, but inside the lowered drawbridge: every pose of every group counts
  const turned = checkLevel(variant((l) => (l.anchors[0].at = [0, -2.3, -44])));
  assert.deepEqual(rules(turned), ['inside']);
  assert.ok(turned[0].ids.includes('b_bridge'));
  // a point that rides a group is tested in the group's own poses: this ring is inside the lift's box at its start
  const riding = checkLevel(variant((l) => Object.assign(l.anchors[0], { at: [7, -2.3, -54.5], group: 'g_lift' })));
  assert.deepEqual(rules(riding), ['inside']);
  assert.ok(riding[0].ids.includes('b_lift'));
  // the spawn on a surface (not inside it) is fine, and so is the goal on the floor
  assert.deepEqual(checkLevel(variant((l) => (l.spawn.at = [0, 0, 2]))), []);
});

test('id: duplicate ids are reported', () => {
  const ps = checkLevel(variant((l) => l.boxes.push(box('p0', [100, 0, 100], [101, 1, 101]))));
  assert.deepEqual(rules(ps), ['id']);
  assert.deepEqual(ps[0].ids, ['p0']);
  assert.deepEqual(rules(checkLevel(variant((l) => l.handles.push({ ...l.handles[0] })))), ['id']);
  assert.deepEqual(rules(checkLevel(variant((l) => l.anchors.push({ ...l.anchors[0] })))), ['id']);
});

test('ref: references that do not resolve are reported', () => {
  assert.deepEqual(rules(checkLevel(variant((l) => (l.boxes[0].group = 'nope')))), ['ref'], 'a box in an unknown group');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.handles[0].controls = 'nope')))), ['ref'], 'a handle on an unknown group');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.handles[0].controls = 'g_lift')))), ['ref'], 'a handle on a clock group');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.anchors[0].group = 'nope')))), ['ref'], 'a ring on an unknown group');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.objectives[0].group = 'nope')))), ['ref'], 'an objective on an unknown group');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.goal.requires = 2)))), ['ref'], 'a goal that asks for a keystone that is not there');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.handles[0].requires = 3)))), ['ref']);
});

test('data: groups that cannot run are reported', () => {
  assert.deepEqual(rules(checkLevel(variant((l) => ((l.groups[0] as { states: number[] }).states = [0, 4])))), ['data'], 'a turn that does not turn');
  assert.deepEqual(rules(checkLevel(variant((l) => ((l.groups[1] as { dwellMs: number }).dwellMs = 6000)))), ['data'], 'dwell not shorter than the period');
  assert.deepEqual(rules(checkLevel(variant((l) => ((l.groups[2] as { initial: number }).initial = 9)))), ['data'], 'initial out of range');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.boxes[0].max = [-6, 0, 6])))), ['data'], 'a box with no volume');
  assert.deepEqual(rules(checkLevel(variant((l) => (l.objectives[1].at = [0, 100, 0])))), ['data'], 'a point outside the bounds');
});

test('the drawbridge: a ring in the raised deck, or a box under the lowered one, is found', () => {
  const raised = checkLevel(variant((l) => (l.anchors[0].at = [0, 5, -38.3])));
  assert.deepEqual(rules(raised), ['inside']);
  assert.ok(raised[0].ids.includes('b_bridge'));
  // a box standing in the quarter circle the deck sweeps
  const post = checkLevel(variant((l) => l.boxes.push(box('mast', [-0.5, -2, -44], [0.5, 6, -43]))));
  assert.deepEqual(rules(post), ['sweep']);
  assert.ok(post[0].ids.includes('mast'));
  // a pillar beside the deck, outside its 3 m width, is fine
  assert.deepEqual(checkLevel(variant((l) => l.boxes.push(box('pylon', [2, -10, -44], [3, 6, -43])))), []);
});
