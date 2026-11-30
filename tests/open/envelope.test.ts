// The reach envelope: the longest gap and the highest wall the real controller can cross, pinned to src/open/envelope.ts.
// A change that widens or narrows reach fails here; then re-measure, update envelope.ts and re-check the levels.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENVELOPE, GAP_SPRINT_DIRECT, GAP_SPRINT_MANTLE, GAP_WALK_DIRECT, GAP_WALK_MANTLE, WALL_FROM_GROUND, WALL_WITH_JUMP } from '../../src/open/envelope.ts';
import { playground } from '../../src/open/levels/playground.ts';
import { FLOOR, Sim, box, mkLevel, near } from './helpers.ts';

const TOL = 0.1;

/**
 * Does a run from `runUp` metres before the lip, jumping `delay` frames after the ground is lost and pushing straight on,
 * land on the far platform across `gap` metres? `mantleOk` counts a catch by the airborne mantle; without it a run that
 * used the mantle does not count.
 */
function crosses(gap: number, o: { sprint: boolean; delay: number; mantleOk: boolean; runUp: number; thick?: number }): boolean {
  const thick = o.thick ?? 1;
  const level = mkLevel({ boxes: [box('A', [-5, -thick, -20], [5, 0, 20]), box('B', [-5, -thick, -20 - gap - 20], [5, 0, -20 - gap])] });
  const s = new Sim(level, [0, 0, -20 + o.runUp]);
  s.settle();
  let off = -1;
  let jumped = false;
  let mantled = false;
  for (let i = 0; i < 600; i++) {
    const press = !jumped && off >= 0 && s.frame - off >= o.delay;
    if (s.step({ move: [0, -1], sprint: o.sprint, jumpPressed: press, jumpHeld: jumped || press }).some((e) => e.type === 'mantle')) mantled = true;
    if (press) jumped = true;
    if (off < 0 && !s.p.grounded) off = s.frame;
    if (jumped && s.p.grounded && s.frame - off > 5 && s.p.mode === 'move') break;
    if (s.p.feet[1] < -thick - 2.5) break;
  }
  return s.p.groundBox === 'B' && s.p.grounded && (o.mantleOk || !mantled);
}

/** The longest gap crossed by any coyote delay (0-6 frames) and any run-up phase within a frame, scanning down from `ceiling`. */
function longestGap(sprint: boolean, mantleOk: boolean, ceiling: number, thick = 1): number {
  const frame = (sprint ? 8 : 5) / 60;
  for (let k = 0; k < 150; k++) {
    const gap = Math.round((ceiling - k * 0.02) * 100) / 100;
    for (let delay = 0; delay <= 6; delay++)
      for (let phase = 0; phase < 8; phase++) if (crosses(gap, { sprint, delay, mantleOk, runUp: 10 + (phase / 8) * frame, thick })) return gap;
  }
  return 0;
}

/** Does walking into a wall of height h climb it (from the ground, or after a jump pressed at its foot)? */
function climbs(h: number, jump: boolean): boolean {
  const s = new Sim(mkLevel({ boxes: [FLOOR, box('wall', [-3, 0, -6], [3, h, -4])] }), [0, 0, -2]);
  s.settle();
  if (jump) {
    s.run(30, { move: [0, -1] });
    s.step({ move: [0, -1], jumpPressed: true, jumpHeld: true });
  }
  for (let i = 0; i < 120; i++) {
    s.step({ move: [0, -1], jumpHeld: jump });
    if (s.count('mantle') > 0 && s.p.mode === 'move') return s.p.feet[1] === h;
  }
  return false;
}

function highestWall(jump: boolean, ceiling: number): number {
  for (let k = 0; k < 400; k++) {
    const h = Math.round((ceiling - k * 0.01) * 100) / 100;
    if (climbs(h, jump)) return h;
  }
  return 0;
}

test('the longest gap: walking and sprinting, with and without the far-face mantle', (t) => {
  const walkDirect = longestGap(false, false, GAP_WALK_DIRECT + 0.4);
  const walkMantle = longestGap(false, true, GAP_WALK_MANTLE + 0.4);
  const sprintDirect = longestGap(true, false, GAP_SPRINT_DIRECT + 0.4);
  const sprintMantle = longestGap(true, true, GAP_SPRINT_MANTLE + 0.4);
  t.diagnostic(`longest gap crossed: walk direct ${walkDirect}, walk with the mantle ${walkMantle}, sprint direct ${sprintDirect}, sprint with the mantle ${sprintMantle} m`);
  const pin = (name: string, got: number, want: number): void => assert.ok(near(got, want, TOL), `${name}: measured ${got} m, pinned ${want} m (+-${TOL})`);
  pin('walk direct', walkDirect, GAP_WALK_DIRECT);
  pin('walk with the mantle', walkMantle, GAP_WALK_MANTLE);
  pin('sprint direct', sprintDirect, GAP_SPRINT_DIRECT);
  pin('sprint with the mantle', sprintMantle, GAP_SPRINT_MANTLE);
  // and they are the numbers the design was built on (4.46 / 5.34 / 6.8 / 8.2, a run-up phase apart)
  pin('walk direct (design)', walkDirect, 4.46);
  pin('walk with the mantle (design)', walkMantle, 5.34);
  pin('sprint direct (design)', sprintDirect, 6.8);
  pin('sprint with the mantle (design)', sprintMantle, 8.2);
  assert.ok(walkDirect < walkMantle && walkMantle < sprintDirect && sprintDirect < sprintMantle, 'the four reaches are in order');
});

test('the far face makes no difference to the gap: 0.6 m and 3 m thick platforms reach the same', () => {
  for (const thick of [0.6, 3]) {
    assert.ok(near(longestGap(true, true, GAP_SPRINT_MANTLE + 0.4, thick), GAP_SPRINT_MANTLE, TOL), `thickness ${thick}, sprint with the mantle`);
    assert.ok(near(longestGap(false, true, GAP_WALK_MANTLE + 0.4, thick), GAP_WALK_MANTLE, TOL), `thickness ${thick}, walk with the mantle`);
  }
});

test('the highest wall: from the ground and with a jump', (t) => {
  const ground = highestWall(false, 2.2);
  const jump = highestWall(true, 4.2);
  t.diagnostic(`highest wall climbed: from the ground ${ground} m, with a jump ${jump} m`);
  assert.ok(near(ground, WALL_FROM_GROUND, TOL), `from the ground: measured ${ground}, pinned ${WALL_FROM_GROUND}`);
  assert.ok(near(jump, WALL_WITH_JUMP, TOL), `with a jump: measured ${jump}, pinned ${WALL_WITH_JUMP}`);
  assert.ok(near(ground, 1.55, TOL) && near(jump, 3.6, TOL), 'the design numbers 1.55 and 3.6');
});

test('the exported envelope is consistent', () => {
  assert.deepEqual(ENVELOPE.gap, { walkDirect: GAP_WALK_DIRECT, walkMantle: GAP_WALK_MANTLE, sprintDirect: GAP_SPRINT_DIRECT, sprintMantle: GAP_SPRINT_MANTLE });
  assert.deepEqual(ENVELOPE.wall, { fromGround: WALL_FROM_GROUND, withJump: WALL_WITH_JUMP });
});

test('the playground is designed to the envelope', () => {
  const b = (id: string) => playground.boxes.find((x) => x.id === id)!;
  const north = (a: string, c: string): number => b(a).min[2] - b(c).max[2];
  // p0 -> p1: only a sprint jump (more than a walking jump reaches, less than a sprint reaches), with 0.3 m or more to spare
  const first = north('p0', 'p1');
  assert.ok(first >= GAP_WALK_MANTLE + 0.3 && first <= GAP_SPRINT_DIRECT - 0.3, `p0 to p1 is ${first} m: between ${GAP_WALK_MANTLE} and ${GAP_SPRINT_DIRECT}`);
  // p3 -> p4: the void under the drawbridge is beyond any jump
  const voidGap = north('p3', 'p4');
  assert.ok(voidGap >= GAP_SPRINT_MANTLE + 0.3, `the void is ${voidGap} m: beyond ${GAP_SPRINT_MANTLE}`);
  // the lowered deck spans it exactly
  const deck = b('b_bridge');
  assert.ok(near(deck.max[1] - deck.min[1], 12, 1e-9) && near(deck.max[2] - deck.min[2], 0.6, 1e-9), 'the raised deck is 12 m tall and 0.6 m thick');
  // p0 -> s1: only a thread
  const west = b('p0').min[0] - b('s1').max[0];
  assert.ok(west >= GAP_SPRINT_MANTLE + 0.3, `s1 is ${west} m away: beyond ${GAP_SPRINT_MANTLE}`);
  // the walls: w1 from the ground, w2 only with a jump
  const w1 = b('w1').max[1] - b('p1').max[1];
  const w2 = b('w2').max[1] - b('w1').max[1];
  assert.ok(w1 <= WALL_FROM_GROUND - 0.1, `w1 is ${w1} m: a mantle from the ground`);
  assert.ok(w2 > WALL_FROM_GROUND + 0.5 && w2 <= WALL_WITH_JUMP - 0.3, `w2 is ${w2} m: only with a jump`);
});
