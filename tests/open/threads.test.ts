// The thread: swinging from rings, zipping to rings, and which ring the camera picks.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pickAnchor } from '../../src/open/aim.ts';
import { playground } from '../../src/open/levels/playground.ts';
import type { LevelDef, V3 } from '../../src/open/types.ts';
import { dist3 } from '../../src/open/geom.ts';
import { idleInput, stepPlayer } from '../../src/open/physics.ts';
import { DT, FLOOR, Sim, box, mkLevel, near } from './helpers.ts';

function variant(patch: (l: LevelDef) => void): LevelDef {
  const l: LevelDef = structuredClone(playground);
  patch(l);
  return l;
}

const ringsLevel = (anchors: LevelDef['anchors'], extra = [] as LevelDef['boxes']): LevelDef => mkLevel({ boxes: [FLOOR, ...extra], anchors });

test('a thread attaches to a ring in range with a clear line, and not to one out of range or behind a box', () => {
  const s = new Sim(playground, [0, 0, 2]);
  s.settle();
  const chest = s.p.chest();
  assert.equal(s.world.anchorReach(chest, 'a_swing').ok, true);
  const far = s.world.anchorReach(chest, 'a_zip');
  assert.equal(far.ok, false);
  assert.equal(far.reason, 'range');
  assert.ok(far.dist > 30 && far.dist < 32, `a_zip is ${far.dist} m from the spawn`);
  assert.equal(s.world.anchorReach(chest, 'nope').reason, 'unknown');
  // behind a box
  const walled = variant((l) => l.boxes.push(box('wall', [-9, 0, -3], [-8, 12, 3])));
  const w = new Sim(walled, [0, 0, 2]);
  w.settle();
  assert.equal(w.world.anchorReach(w.p.chest(), 'a_swing').reason, 'blocked');
  // a box within 0.6 m of the ring does not count (a ring mounted on a face)
  const mounted = variant((l) => l.boxes.push(box('face', [-10.5, 0, -3], [-9.7, 12, 3])));
  const m = new Sim(mounted, [0, 0, 2]);
  m.settle();
  assert.equal(m.world.anchorReach(m.p.chest(), 'a_swing').reason, 'blocked', 'a box well before the ring blocks');
  const nearRing = variant((l) => l.boxes.push(box('face', [-12.9, 0, -3], [-12.5, 12, 3])));
  const n = new Sim(nearRing, [0, 0, 2]);
  n.settle();
  assert.equal(n.world.anchorReach(n.p.chest(), 'a_swing').ok, true, 'within 0.6 m of the ring is ignored');
  // requires
  const locked = variant((l) => (l.anchors[0].requires = 1));
  assert.equal(new Sim(locked, [0, 0, 2]).world.anchorReach([0, 1.3, 2], 'a_swing').reason, 'locked');
  // pressing the thread on an invalid target does nothing
  const t = new Sim(playground, [0, 0, 2]);
  t.settle();
  t.run(10, { swingHeld: true, swingTarget: 'a_zip' });
  assert.equal(t.p.mode, 'move');
  assert.equal(t.count('swingStart'), 0);
});

test('on the ground with the ring above: +4.5 m/s up and 3 m/s towards it; the rope is the distance, shrinking to 0.8 in 0.3 s', () => {
  const s = new Sim(playground, [-5, 0, 0]);
  s.settle();
  const chest = s.p.chest();
  const d = dist3(chest, s.world.anchorPos('a_swing'));
  const ev = s.step({ swingHeld: true, swingTarget: 'a_swing' });
  assert.deepEqual(ev.filter((e) => e.type === 'swingStart'), [{ type: 'swingStart', anchor: 'a_swing' }]);
  assert.equal(s.p.mode, 'swing');
  assert.equal(s.p.anchor, 'a_swing');
  assert.ok(near(s.p.vel[1], 4.5 - 25 * DT, 0.01), `vy ${s.p.vel[1]}`);
  assert.ok(near(s.p.vel[0], -3, 0.05), `vx ${s.p.vel[0]}`);
  assert.ok(near(s.p.rope0, d, 1e-9), `rope0 ${s.p.rope0} = distance ${d}`);
  for (let i = 0; i < 18; i++) s.step({ swingHeld: true, swingTarget: 'a_swing' });
  assert.ok(near(s.p.rope, 0.8 * d, 1e-6), `shrunk to 0.8: ${s.p.rope} vs ${0.8 * d}`);
  s.run(10, { swingHeld: true, swingTarget: 'a_swing' });
  assert.ok(near(s.p.rope, 0.8 * d, 1e-6), 'and no further');
  // a ring within 3.75 m keeps a 3 m rope
  const close = new Sim(ringsLevel([{ id: 'r', at: [0, 4, 0] }]), [0, 0, 0]);
  close.settle();
  close.step({ swingHeld: true, swingTarget: 'r' });
  assert.equal(close.p.rope0, 3, 'a ring 2.7 m above the chest still gets a 3 m rope');
  const tiny = new Sim(ringsLevel([{ id: 'r', at: [0, 2.5, -1] }]), [0, 0, 0]);
  tiny.settle();
  tiny.step({ swingHeld: true, swingTarget: 'r' });
  assert.equal(tiny.p.rope0, 3, 'at least 3 m');
  for (let i = 0; i < 30; i++) tiny.step({ swingHeld: true, swingTarget: 'r' });
  assert.equal(tiny.p.rope, 3);
});

test('the chest never ends a step farther than the rope length + 0.01 m from the ring while attached', (t) => {
  // three swings with different steering, on the playground's ring, and one under a low ceiling
  const patterns: ((i: number) => [number, number])[] = [
    () => [-1, 0],
    (i) => [Math.sin(i / 20), Math.cos(i / 13)],
    (i) => [i % 40 < 20 ? 1 : -1, i % 60 < 30 ? 0.5 : -0.5],
  ];
  let worst = 0;
  let attachedSteps = 0;
  for (const pat of patterns) {
    const s = new Sim(playground, [-5, 0, 0]);
    s.settle();
    for (let i = 0; i < 300; i++) {
      s.step({ move: pat(i), swingHeld: i < 240, swingTarget: 'a_swing' });
      if (s.p.mode === 'swing') {
        attachedSteps++;
        const over = dist3(s.p.chest(), s.world.anchorPos('a_swing')) - s.p.rope;
        worst = Math.max(worst, over);
        assert.ok(over <= 0.01, `step ${i}: chest ${over} m beyond the rope`);
      }
      assert.ok(Math.hypot(...s.p.vel) <= 28 + 1e-9 || s.p.mode !== 'swing', 'speed cap 28 m/s while swinging');
    }
  }
  assert.ok(attachedSteps > 300, `attached for ${attachedSteps} steps`);
  t.diagnostic(`chest at most ${worst.toFixed(6)} m beyond the rope over ${attachedSteps} attached steps`);
});

test('releasing keeps the velocity (and adds 2 m/s up when moving up); the rope never stretches', () => {
  const s = new Sim(playground, [-5, 0, 0]);
  s.settle();
  // a moment of the swing when it is fast and rising
  let found = -1;
  for (let i = 0; i < 150 && found < 0; i++) {
    s.step({ swingHeld: true, swingTarget: 'a_swing', move: [-1, 0] });
    if (Math.hypot(s.p.vel[0], s.p.vel[2]) > 7 && s.p.vel[1] > 1) found = i;
  }
  assert.ok(found > 0, 'the swing gets fast while rising');
  const before: V3 = [...s.p.vel];
  const w = s.world.clone();
  const p = s.p.clone();
  const ev = stepPlayer(w, p, { ...idleInput(), swingHeld: false, move: [before[0], before[2]].map((v) => v / Math.hypot(before[0], before[2])) as [number, number] }, DT);
  assert.deepEqual(ev.filter((e) => e.type === 'swingEnd'), [{ type: 'swingEnd', anchor: 'a_swing', reason: 'release' }]);
  assert.equal(p.mode, 'move');
  assert.equal(p.anchor, null);
  assert.equal(p.rope, 0);
  assert.ok(near(p.vel[1], before[1] + 2 - 25 * DT, 1e-9), `vy ${p.vel[1]} from ${before[1]}`);
  assert.ok(near(Math.hypot(p.vel[0], p.vel[2]), Math.hypot(before[0], before[2]) - 2 * DT, 1e-9), 'the horizontal speed is kept (it decays at 2 m/s^2 above the top speed)');
  // moving down: no boost
  const d = new Sim(playground, [-5, 0, 0]);
  d.settle();
  for (let i = 0; i < 40; i++) d.step({ swingHeld: true, swingTarget: 'a_swing' });
  const v1 = d.p.vel[1];
  assert.ok(v1 < 0, `moving down: ${v1}`);
  d.step({ swingHeld: false });
  assert.ok(d.p.vel[1] < v1, 'no boost when moving down');
});

test('a slack rope does nothing: a grounded player walks at 5 m/s; a taut one holds; a chain of swings is allowed in the air', () => {
  const level = ringsLevel([{ id: 'r', at: [0, 6, -12] }, { id: 'r2', at: [0, 9, -30] }]);
  // a ring below the chest: no launch; the rope shrinks to 0.8 and drags the grounded player along
  const w = new Sim(ringsLevel([{ id: 'r', at: [0, 1.0, -10] }]), [0, 0, 0]);
  w.settle();
  w.run(61, { swingHeld: true, swingTarget: 'r' });
  assert.equal(w.p.mode, 'swing');
  assert.ok(w.p.grounded, 'a ring below the chest gives no launch');
  const ringDist = () => dist3(w.p.chest(), w.world.anchorPos('r'));
  assert.ok(near(w.p.rope, 8, 0.01) && near(ringDist(), w.p.rope, 0.01), `taut at 8 m: rope ${w.p.rope}, distance ${ringDist()}`);
  // walking towards the ring: the rope goes slack and the walk is plain walking
  w.run(10, { swingHeld: true, swingTarget: 'r', move: [0, -1] });
  assert.ok(ringDist() < w.p.rope - 0.1, 'slack');
  assert.ok(near(Math.hypot(w.p.vel[0], w.p.vel[2]), 5, 1e-9), `walking at ${Math.hypot(w.p.vel[0], w.p.vel[2])}`);
  // walking away until it is taut: it holds, it does not stretch
  w.run(90, { swingHeld: true, swingTarget: 'r', move: [0, 1] });
  assert.ok(ringDist() <= w.p.rope + 0.01, `held at the rope: ${ringDist()}`);
  assert.ok(ringDist() > w.p.rope - 0.2, 'and it was taut');
  assert.equal(w.p.mode, 'swing');
  // a chain: release in the air and attach to the next ring
  const c = new Sim(level, [0, 0, -8]);
  c.settle();
  c.step({ swingHeld: true, swingTarget: 'r' });
  c.run(20, { swingHeld: true, swingTarget: 'r' });
  c.step({ swingHeld: false });
  assert.equal(c.p.grounded, false);
  c.step({ swingHeld: true, swingTarget: 'r2' });
  assert.equal(c.p.anchor, 'r2', 'attached again in the air');
  assert.equal(c.count('swingStart'), 2);
});

test('the thread is lost when the line of sight stays blocked for more than 0.15 s', () => {
  const level = mkLevel({
    boxes: [FLOOR, box('shade', [19, 4, -3], [21, 9, 3], { group: 'g' })],
    groups: [{ id: 'g', kind: 'clock', offsets: [[0, 0, 0], [-20, 0, 0]], initial: 0, periodMs: 1000, dwellMs: 200 }],
    anchors: [{ id: 'r', at: [0, 10, 0] }],
  });
  const s = new Sim(level, [0, 0, 6]);
  s.settle();
  let lost = -1;
  let blockedAt = -1;
  for (let i = 0; i < 200 && lost < 0; i++) {
    s.step({ swingHeld: true, swingTarget: 'r' });
    if (blockedAt < 0 && s.world.segmentBlocked(s.p.chest(), s.world.anchorPos('r'))) blockedAt = i;
    if (s.events.some((e) => e.type === 'swingEnd')) lost = i;
  }
  assert.ok(blockedAt >= 0 && lost > blockedAt, `blocked at ${blockedAt}, lost at ${lost}`);
  assert.ok(lost - blockedAt >= 9 && lost - blockedAt <= 11, `0.15 s = 9-10 frames later: ${lost - blockedAt}`);
  assert.deepEqual(s.events.filter((e) => e.type === 'swingEnd'), [{ type: 'swingEnd', anchor: 'r', reason: 'los' }]);
  s.run(30, { swingHeld: true, swingTarget: 'r' });
  assert.equal(s.count('swingStart'), 1, 'holding the button does not re-attach straight away');
});

test('a zip to a_zip ends standing on the top of z1', () => {
  const s = new Sim(playground, [-24, 0, -2]);
  s.settle();
  const ev = s.step({ zipPressed: true, zipTarget: 'a_zip' });
  assert.deepEqual(ev.filter((e) => e.type === 'zipStart'), [{ type: 'zipStart', anchor: 'a_zip' }]);
  assert.equal(s.p.mode, 'zip');
  let speed = 0;
  let frames = 0;
  while (s.p.mode === 'zip' && frames < 200) {
    s.step();
    speed = Math.max(speed, Math.hypot(...s.p.vel));
    frames++;
  }
  assert.ok(near(speed, 24, 1e-9), `accelerates at 80 m/s^2 up to 24 m/s: ${speed}`);
  assert.deepEqual(s.events.filter((e) => e.type === 'zipEnd'), [{ type: 'zipEnd', anchor: 'a_zip', how: 'mantle' }]);
  assert.equal(s.p.mode, 'mantle');
  for (let i = 0; i < 40 && s.p.mode === 'mantle'; i++) s.step();
  assert.equal(s.p.mode, 'move');
  assert.equal(s.p.groundBox, 'z1');
  assert.equal(s.p.feet[1], 9);
  assert.ok(s.p.grounded);
  assert.ok(near(s.p.feet[0], -28, 1e-6) && near(s.p.feet[2], -10.3, 1e-6), `on the top at ${s.p.feet}`);
});

test('a zip to a ring with no ledge pops upward: 7 m/s up and 3 m/s along the travel', () => {
  const s = new Sim(playground, [0, 0, 2]);
  s.settle();
  s.step({ zipPressed: true, zipTarget: 'a_swing' });
  let pop = -1;
  for (let i = 0; i < 200 && pop < 0; i++) {
    s.step();
    if (s.events.some((e) => e.type === 'zipEnd')) pop = i;
  }
  assert.deepEqual(s.events.filter((e) => e.type === 'zipEnd'), [{ type: 'zipEnd', anchor: 'a_swing', how: 'pop' }]);
  assert.equal(s.p.mode, 'move');
  // the chest stopped 1 m below the ring
  const ring = s.world.anchorPos('a_swing');
  assert.ok(near(s.p.chest()[1], ring[1] - 1, 1e-6) && near(s.p.feet[0], ring[0], 1e-6), `arrived at ${s.p.feet}`);
  assert.equal(s.p.vel[1], 7);
  assert.ok(near(Math.hypot(s.p.vel[0], s.p.vel[2]), 3, 1e-9));
  assert.ok(s.p.vel[0] < 0, 'along the travel (west)');
  const top = s.p.feet[1];
  let max = top;
  for (let i = 0; i < 20; i++) {
    s.step();
    max = Math.max(max, s.p.feet[1]);
  }
  assert.ok(max > top + 0.5, `popped ${max - top} m up`);
});

test('a zip that runs into a box ends and falls', () => {
  const level = mkLevel({ boxes: [FLOOR, box('corner', [0.1, 3, -6], [2, 4, -5])], anchors: [{ id: 'r', at: [0, 8, -10] }] });
  const s = new Sim(level, [0, 0, 0]);
  s.settle();
  assert.equal(s.world.anchorReach(s.p.chest(), 'r').ok, true, 'the line of sight is clear: only the body is wider');
  s.step({ zipPressed: true, zipTarget: 'r' });
  s.run(60);
  assert.deepEqual(s.events.filter((e) => e.type === 'zipEnd'), [{ type: 'zipEnd', anchor: 'r', how: 'blocked' }]);
  assert.equal(s.p.mode, 'move');
  s.run(120);
  assert.ok(s.p.grounded, 'fell back down');
});

test('pickAnchor picks the ring nearest the aim, ignores invalid rings, and gives null beyond 20 degrees', () => {
  const level = ringsLevel(
    [
      { id: 'left', at: [-8, 8, -10] },
      { id: 'mid', at: [0, 8, -10] },
      { id: 'right', at: [8, 8, -10] },
      { id: 'far', at: [0, 8, -60] },
      { id: 'hidden', at: [0, 8, 10] },
    ],
    [box('wall', [-2, 0, 5], [2, 20, 6])],
  );
  const w = new Sim(level, [0, 0, 0]);
  w.settle();
  const chest = w.p.chest();
  const cam: V3 = [0, 3, 6];
  const aim = (to: V3): V3 => [to[0] - cam[0], to[1] - cam[1], to[2] - cam[2]];
  assert.equal(pickAnchor(w.world, chest, cam, aim([0, 8, -10])), 'mid');
  assert.equal(pickAnchor(w.world, chest, cam, aim([-8, 8, -10])), 'left');
  assert.equal(pickAnchor(w.world, chest, cam, aim([7, 8, -10])), 'right');
  assert.equal(pickAnchor(w.world, chest, cam, aim([-3, 8, -10])), 'mid', 'between left and mid, nearer to mid');
  assert.equal(pickAnchor(w.world, chest, cam, aim([0, 8, -60])), 'mid', 'far is out of range (30 m), so the near ring in line wins');
  assert.equal(pickAnchor(w.world, chest, cam, aim([0, 8, 10])), null, 'hidden is behind a wall and not in view anyway');
  assert.equal(pickAnchor(w.world, chest, cam, [0, -1, 0]), null, 'looking down: no ring within 20 degrees');
  assert.equal(pickAnchor(w.world, chest, cam, [0, 0, 0]), null);
  // the angle limit
  const slightly = aim([0, 8, -10]);
  const turned: V3 = [slightly[0] + 0.45 * Math.hypot(slightly[1], slightly[2]), slightly[1], slightly[2]];
  const alone = new Sim(ringsLevel([{ id: 'only', at: [0, 8, -10] }]), [0, 0, 0]);
  alone.settle();
  assert.equal(pickAnchor(alone.world, chest, cam, slightly), 'only');
  assert.equal(pickAnchor(alone.world, chest, cam, turned), null, 'about 24 degrees off: beyond the default 20');
  assert.equal(pickAnchor(alone.world, chest, cam, turned, 30), 'only');
  assert.equal(pickAnchor(alone.world, chest, cam, [slightly[0] + 0.3 * Math.hypot(slightly[1], slightly[2]), slightly[1], slightly[2]]), 'only', 'about 17 degrees off');
});
