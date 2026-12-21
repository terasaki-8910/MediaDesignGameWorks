// E2E check of the v0.5 movement in a real browser, on the prototype stage (?stage=proto), driven by real input (page.keyboard,
// page.mouse) in the game's own live loop: a swing on a thread lands exactly on the far cell, a chain goes on without landing, a
// handle turns its group from inside its reach and from nowhere else, a step the player blocks says so and changes nothing, a
// ride lands on the cell the solver named, a group in the middle of a turn cannot be walked onto; and the whole prototype is
// solved from its start by keys alone, timed. The third section is clockwork (v0.5): a thread that holds only while the groups
// rest, a swing late in the rest, the ferry's ride, walking while the clock turns, the plank's tip-off and the return, the pause, the
// clock's cue under reduceMotion, the clear time and its best (with a blocked store). Teleports (`__fold.teleport`, `scene`) only set a
// case up; the other hooks only read, and the clock's timings are set with `halt`, `setClock` and `simulate`.
// Needs a running build: `npm run build && npm run preview` (or set BASE_URL to a deployment).
// MECHANICS_OUT=<dir> also saves the pictures for looking at (a swing mid-arc, a chain, a targeted handle, a ride mid-turn, a
// blocked step, the clock ring mid-rest, a timed swing, a ride on the clockwork, the return fade), taken with the game's clock held
// (`halt`) at the moment they show. MECHANICS_Q=high draws them at the best tier.
// The e2e job of .github/workflows/ci.yml runs this (Linux, software WebGL); locally, install the browser once with `npx playwright install chromium`.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('./browser.cjs');
const { blankReason, decodePng, frameStats } = require('./png.cjs');

(async () => {
const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.MECHANICS_OUT;
const QUALITY = process.env.MECHANICS_Q ?? 'low';
const browser = await launch();
const errors = [];
const open = async (query, viewport = { width: 1280, height: 720 }, settings = null) => {
  const page = await browser.newPage({ viewport });
  page.setDefaultTimeout(180000);
  if (settings) await page.addInitScript((v) => localStorage.setItem('fold-city:settings', JSON.stringify(v)), { v: 2, sensitivity: 1, invertY: false, reduceMotion: false, telemetry: true, muted: false, ...settings });
  page.on('pageerror', (e) => errors.push(e.message));
  await page.route('**/api/telemetry', (route) => route.fulfill({ status: 202, body: '{"ok":true}' }));
  await page.goto(`${BASE}?debug=1&q=${QUALITY}${query}`, { waitUntil: 'load' });
  await page.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
  return page;
};
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not within ${eps} of ${b}`);

// keys are world axes while the camera faces east (yaw -90 degrees, as a section starts): W east, S west, D south, A north
const DIRKEY = { E: 'KeyW', W: 'KeyS', S: 'KeyD', N: 'KeyA' };
const dirOf = (a, b) => {
  const [ax, ay, az] = a.split(',').map(Number);
  const [bx, by, bz] = b.split(',').map(Number);
  if (ay !== by || Math.abs(bx - ax) + Math.abs(bz - az) !== 1) return null;
  return bx > ax ? 'E' : bx < ax ? 'W' : bz > az ? 'S' : 'N';
};
const CENTRE = (c) => { const [x, , z] = c.split(',').map(Number); return [x * 4 + 2, z * 4 + 2]; };

// --- 0. which stage is played: area1 by default, ?stage=proto the prototype, an unknown one falls back with a warning
{
  const warnings = [];
  const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
  page.on('console', (m) => m.type() === 'warning' && warnings.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));
  const stageOf = async (query) => {
    await page.goto(`${BASE}?debug=1&q=low${query}`, { waitUntil: 'load' });
    await page.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
    return page.evaluate(() => window.__fold.game.cs.stage.stageId);
  };
  assert.equal(await stageOf(''), 'area1', 'no ?stage= plays area1');
  assert.equal(await stageOf('&stage=proto'), 'proto', '?stage=proto plays the prototype');
  assert.equal(warnings.length, 0, 'and says nothing');
  assert.equal(await stageOf('&stage=nowhere'), 'area1', 'an unknown stage plays area1');
  assert.ok(warnings.some((w) => /nowhere/.test(w)), `with a warning in the console (${warnings.join(' | ')})`);
  await page.close();
}

let page = await open('&stage=proto&telemetry=1');
console.log(`mechanics: ${await describeBackend(browser, page)}`);
const F = (fn, ...a) => page.evaluate(fn, ...a);
const cell = () => F(() => window.__fold.cell());
const live = () => F(() => window.__fold.live());
const state = () => F(() => ({ ...window.__fold.game.state }));
const queued = (type) => F((t) => window.__fold.game.telemetry.queue.filter((e) => e.type === t), type);
const settle = (sec = 1.2) => F((s) => window.__fold.simulate(s), sec);
const teleport = async (c) => {
  await F((x) => window.__fold.teleport(x), c.split(',').map(Number));
  await settle(0.3);
};
/** Section `index` in `state` (a player walks into it), the player on `c`, the camera at rest behind them, facing east. */
const setup = async (index, st, c) => {
  await F(([i, s]) => window.__fold.scene(i, s), [index, st]);
  await teleport(c);
  await F(() => window.__fold.setYaw(-Math.PI / 2));
  await settle(1.5);
};
/** Wait (polling every frame) until the in-page predicate holds. */
const until = (fn, arg, what, timeout = 30000) =>
  page.waitForFunction(fn, arg, { polling: 'raf', timeout }).catch((e) => { throw new Error(`timed out waiting for: ${what} (${e.message.split('\n')[0]})`); });
const idle = () => until(() => { const l = window.__fold.live(); return !l.swing && !l.turn; }, null, 'the swing or the turn to be over');
const atCentre = async (c, what) => {
  const l = await live();
  const [x, z] = CENTRE(c);
  near(l.pos[0], x, 1e-6, `${what}: x`);
  near(l.pos[2], z, 1e-6, `${what}: z`);
  near(l.pos[1], 12, 1e-6, `${what}: on the floor`);
};
let shotNo = 0;
/** Hold the game's clock and show the moment `body` leads to; `check` looks at it; with MECHANICS_OUT the frame is saved. Then the clock goes on. */
const moment = async (name, body, check = async () => {}) => {
  await F(() => window.__fold.halt(true));
  try {
    await body();
    await check();
    if (OUT) {
      await page.waitForTimeout(300); // (the loop draws the held game a few times)
      const buf = await page.screenshot();
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `${String(++shotNo).padStart(2, '0')}-${name}.png`), buf);
      assert.equal(blankReason(frameStats(decodePng(buf))), null, `${name} is not a blank frame`);
    }
  } finally {
    await F(() => window.__fold.halt(false));
  }
};
/** Walk to one of the cells by keys alone: a key held until the cell changes, a thread crossed with Space (once it is drawn: a thread that ends on the clock's group holds only while it rests). */
const walkTo = async (P, targets, { guard = 400 } = {}) => {
  const goal = [].concat(targets);
  const g = (fn, ...a) => P.evaluate(fn, ...a);
  const waitIdle = () => P.waitForFunction(() => { const l = window.__fold.live(); return !l.swing && !l.turn && !l.fall && !(l.auto && l.auto.ride); }, null, { polling: 'raf', timeout: 60000 });
  for (let n = 0; n < guard; n++) {
    await waitIdle();
    const here = await g(() => window.__fold.cell());
    if (goal.includes(here)) return;
    let route = await g((t) => window.__fold.route(t), goal);
    // (while the clock turns its groups the map has fewer ways: they come back as it stops)
    for (let k = 0; k < 300 && !(route && route.length); k++) {
      await P.waitForTimeout(100);
      route = await g((t) => window.__fold.route(t), goal);
    }
    assert.ok(route && route.length, `there is a route from ${here} to ${goal}`);
    // (the clock may have carried the player meanwhile: a route from where they were is no route from where they are)
    const now = await g(() => window.__fold.cell());
    if (now !== here) continue;
    const dir = dirOf(here, route[0]);
    if (!dir) {
      // a thread: the next cell is not a neighbour; Space swings along it (the camera faces east: the thread going east is taken)
      for (let attempt = 0; attempt < 12; attempt++) {
        await P.waitForFunction(() => window.__fold.live().threads.preview, null, { polling: 'raf', timeout: 60000 });
        await P.keyboard.press('Space');
        const result = await P
          .waitForFunction((c) => { const l = window.__fold.live(); return window.__fold.cell() === c && !l.swing ? 'landed' : !l.swing && !l.threads.preview ? 'missed' : false; }, route[0], { polling: 'raf', timeout: 30000 })
          .then((h) => h.jsonValue());
        if (result === 'landed') break;
      }
      if (goal.includes(route[0])) return; // (the landing may be on a group the clock takes away at once: the player has arrived all the same)
      continue;
    }
    await P.keyboard.down(DIRKEY[dir]);
    try {
      await P.waitForFunction((c) => window.__fold.cell() !== c, here, { polling: 'raf', timeout: 15000 });
    } finally {
      await P.keyboard.up(DIRKEY[dir]);
    }
  }
  assert.fail(`never reached ${goal}`);
};

await F(() => window.__fold.start());
await page.waitForTimeout(300);
await settle(4); // (the establishing view is over)
const initial = await state();
assert.equal(await F(() => window.__fold.section()), 'p_threads');
assert.equal(await cell(), '-17,3,6');

// ---- 0b. a stuck player is hinted at a handle's step as at a console's (the prototype's sections use the default timings) ----
const hint = () => F(() => document.querySelector('.hint.show')?.textContent ?? '');
await settle(38); // (about 42 s since the section began: past the 40 s of the defaults)
assert.match(await hint(), /把手/, 'the first hint points at a handle');
assert.equal(await F(() => window.__fold.game.world.hintedHandle), 'h_ring', 'and the handle the plan starts with pulses');
await settle(60);
assert.match(await hint(), /「輪の把手」のそば（中ほどの足場の上）で\s*Q\s*を押して回してみよう/, 'the second names the handle and the key, and where to stand (the handle is out of reach from the start)');

// ---- 1. a swing: Space at a ring, along the thread, onto the far cell exactly ----
await teleport('-16,3,6');
let l = await live();
assert.equal(l.threads.preview, true, `the thread to the other ring is drawn where the player stands (${JSON.stringify(l)})`);
assert.match(l.prompt, /Space\s*渡る/, 'and the prompt says Space crosses');
const t0 = Date.now();
await page.keyboard.press('Space');
await until(() => !!window.__fold.live().swing, null, 'the swing to begin');
await until(() => window.__fold.live().swing?.k > 0.3 || !window.__fold.live().swing, null, 'the swing to be under way');
l = await live();
if (l.swing) {
  assert.equal(l.threads.hand, true, 'a thread runs from the hand to the far ring');
  assert.equal(l.threads.preview, false, 'and the preview is put away');
  assert.ok(l.swing.seconds > 1 && l.swing.seconds < 1.6, `a swing over four cells takes a second and a bit: a pendulum, not a snap (${l.swing.seconds})`);
}
await until((c) => window.__fold.cell() === c && !window.__fold.live().swing, '-12,3,6', 'the swing to land');
const took = (Date.now() - t0) / 1000;
await atCentre('-12,3,6', 'landed on the far cell');
assert.equal((await live()).threads.hand, false, 'the thread in the hand is gone');
assert.deepEqual((await queued('swing')).map((e) => [e.from, e.to, e.chain]), [['-16,3,6', '-12,3,6', 0]], 'the swing is logged, with its chain index');
console.log(`swing: four cells (${took.toFixed(2)} s of the machine's clock with the frames it drew)`);
await moment('swing-mid-arc', async () => {
  await teleport('-16,3,6');
  await F(() => window.__fold.setYaw(-Math.PI / 2 + 0.5)); // a little to the side, so the arc is seen across
  await settle(1.2);
  await page.keyboard.press('Space');
  await F(() => window.__fold.simulate(0.01));
  await F(() => window.__fold.simulate(0.45)); // (about 40 % of the way: near the pendulum's low point)
}, async () => {
  const s = (await live()).swing;
  assert.ok(s && s.k > 0.3 && s.k < 0.6, `mid-arc (${s?.k})`);
  assert.ok((await live()).pos[1] < 12 - 1, 'below the floor it left, where the pendulum dips');
  assert.equal(s.phase, 'swing', 'on the thread');
});
await F(() => window.__fold.setYaw(-Math.PI / 2));
await idle();

// ---- 2. a chain: Space in the last 40 % of a swing goes on along the next thread without landing ----
let chained = false;
for (let attempt = 1; attempt <= 12 && !chained; attempt++) {
  await teleport('-2,3,6');
  const before = (await queued('swing')).length;
  await page.keyboard.press('Space'); // -2 -> 1
  await until(() => !!window.__fold.live().swing, null, 'the swing to begin');
  const window1 = await page
    .waitForFunction(() => { const s = window.__fold.live().swing; return !s ? 'over' : s.open && !s.chained && s.k < 0.9 ? 'open' : false; }, null, { polling: 'raf', timeout: 10000 })
    .then((h) => h.jsonValue());
  if (window1 !== 'open') continue; // (a slow machine's frame went by the window: again)
  assert.match((await live()).prompt, /Space\s*続けて渡る/, 'the prompt offers the chain');
  await page.keyboard.press('Space');
  const second = await page
    .waitForFunction(() => { const s = window.__fold.live().swing; return !s ? 'over' : s.chain === 1 ? s : false; }, null, { polling: 'raf', timeout: 10000 })
    .then((h) => h.jsonValue());
  if (process.env.MECHANICS_DEBUG) console.log(`chain attempt ${attempt}: before ${before}, second ${JSON.stringify(second)}`);
  if (second === 'over') {
    await idle();
    continue; // (the first swing landed before the key was read)
  }
  chained = true;
  assert.equal(second.from, '1,3,6', 'the second swing leaves from the landing of the first');
  assert.equal(second.to, '4,3,6');
  assert.match((await live()).chain, /×2/, 'the HUD counts the chain');
  await idle();
  await atCentre('4,3,6', 'the chain lands on the far end');
  const log = (await queued('swing')).slice(before);
  assert.deepEqual(log.map((e) => [e.from, e.to, e.chain]), [['-2,3,6', '1,3,6', 0], ['1,3,6', '4,3,6', 1]], 'both swings are logged, the second with chain 1');
}
assert.ok(chained, 'a chain was made (Space in the last 40 % of the swing)');
await moment('chain', async () => {
  await teleport('-2,3,6');
  await F(() => window.__fold.setYaw(-Math.PI / 2 + 0.45));
  await settle(1.2);
  await page.keyboard.press('Space');
  await F(() => window.__fold.simulate(0.01));
  await F(() => window.__fold.simulate(0.75)); // (into the window: about 70 % of the first swing)
  await page.keyboard.press('Space');
  await F(() => window.__fold.simulate(0.01));
  await F(() => window.__fold.simulate(0.45)); // (the first swing touches down and hands over, the second is under way)
}, async () => {
  const s = (await live()).swing;
  assert.ok(s && s.chain === 1 && s.to === '4,3,6', `the second swing of the chain is in the air (${JSON.stringify(s)})`);
  assert.match((await live()).chain, /×2/);
});
await F(() => window.__fold.setYaw(-Math.PI / 2));
await idle();
// without the second Space the same swing lands on the stone
await teleport('-2,3,6');
await page.keyboard.press('Space');
await until((c) => window.__fold.cell() === c && !window.__fold.live().swing, '1,3,6', 'the plain swing to land on the stone');
await atCentre('1,3,6', 'landed on the stone');
assert.match((await live()).prompt, /Space\s*渡る/, 'where two threads leave, Space swings along the one the camera faces');

// ---- 3. a handle: from inside its reach, not from outside it ----
await F((s) => window.__fold.scene(0, s), initial);
await teleport('-16,3,6'); // out of reach of the ring's handle
await page.keyboard.press('KeyQ');
await page.keyboard.press('KeyE');
await settle(0.2);
l = await live();
assert.equal(l.target, null, 'no handle is targeted out of reach');
assert.equal(l.turn, null);
assert.doesNotMatch(l.prompt, /回す/, 'and the prompt does not offer one');
assert.deepEqual(await state(), initial, 'Q and E change nothing');
assert.equal((await queued('handle_step')).length, 0, 'and nothing is logged');

await teleport('-10,3,6'); // inside the reach of the ring's handle
l = await live();
assert.equal(l.target, 'h_ring', 'the handle in reach is targeted');
assert.match(l.prompt, /Q\s*\/\s*E\s*回す/, 'the prompt says Q / E turn it');
assert.match(l.prompt, /北を向いている/, 'with the pose it is in');
await moment('handle-targeted', async () => {
  await F(() => window.__fold.setYaw(-Math.PI / 2 - 0.35));
  await settle(1.4);
}, async () => assert.equal((await live()).target, 'h_ring'));
await F(() => window.__fold.setYaw(-Math.PI / 2));
await settle(0.6);
// the turn plays in real time
await page.keyboard.press('KeyQ'); // the ring faces east after one step back
await until(() => !!window.__fold.live().turn, null, 'the turn to begin');
assert.equal((await live()).turn.handle, 'h_ring');
await idle();
assert.equal((await state()).g_ring, 3, 'the ring now faces east');
assert.deepEqual((await queued('handle_step')).map((e) => [e.handle, e.dir, e.ok]), [['h_ring', -1, true]], 'the step is logged');

// ---- 4. the turned ring joins a thread from its post: swing from there ----
await teleport('-9,3,6');
assert.match((await live()).prompt, /Space\s*渡る/, 'the ring on its post now has a thread');
await page.keyboard.press('Space');
await until((c) => window.__fold.cell() === c && !window.__fold.live().swing, '-3,3,6', 'the long swing to land');
await atCentre('-3,3,6', 'six cells across the gap');

// ---- 5. a group in the middle of a turn: the player walks on meanwhile, but cannot walk onto it; once it is still, they can ----
await F((s) => window.__fold.scene(0, s), initial);
await teleport('4,3,6'); // on the platform next to the bridge, which lies the wrong way
assert.equal((await live()).target, 'h_bridge');
await page.keyboard.down('KeyW'); // east, towards it
await until(() => window.__fold.cell() === '5,3,6', null, 'the walk to the edge of the platform');
await page.keyboard.press('KeyE');
await until(() => window.__fold.live().turn?.progress > 0.3, null, 'the bridge to be well into its turn');
l = await live();
assert.ok(l.turn, 'the bridge is still turning');
assert.equal(await cell(), '5,3,6', 'held back at the edge of the turning bridge, on the last tile before it');
assert.ok(l.pos[0] < 6 * 4, 'not in the cell of the bridge');
await page.keyboard.up('KeyW');
const x5 = l.pos[0];
await page.keyboard.down('KeyS'); // west, back along the platform, while the bridge goes on turning
const walked = await page
  .waitForFunction((x) => { const v = window.__fold.live(); return x - v.pos[0] > 0.5 ? { turning: !!v.turn } : false; }, x5, { polling: 'raf', timeout: 20000 })
  .then((h) => h.jsonValue());
await page.keyboard.up('KeyS');
assert.equal(walked.turning, true, 'the player walked on while the bridge was still turning');
await idle();
assert.equal((await state()).g_bridge, 1, 'the bridge lies across the gap now');
await page.keyboard.down('KeyW');
await until(() => ['6,3,6', '7,3,6'].includes(window.__fold.cell()), null, 'the walk onto the bridge, once it is still', 20000);
await page.keyboard.up('KeyW');

// ---- 6. a step the player blocks: it says so and changes nothing ----
await setup(1, { ...initial, g_street: 1 }, '14,3,2'); // on the street, which lies level
l = await live();
assert.equal(l.target, 'h_street', 'the street handle is in reach');
const stateBefore = await state();
const stepsBefore = (await queued('handle_step')).length;
await page.keyboard.press('KeyQ'); // standing the street up again would take it from under their feet
await until(() => /干渉しています/.test(window.__fold.live().prompt), null, 'the refusal to be said');
l = await live();
assert.match(l.prompt, /干渉しています：.*あなたの立ち位置/, `the prompt says what blocks (${l.prompt})`);
assert.equal(l.turn, null, 'nothing turns');
assert.deepEqual(await state(), stateBefore, 'and the state is as it was');
assert.equal(await cell(), '14,3,2');
assert.equal(await F(() => window.__fold.game.world.glows.length > 0), true, 'the blocker flashes');
assert.deepEqual((await queued('handle_step')).slice(stepsBefore).map((e) => [e.handle, e.dir, e.ok, e.blockedBy.includes('player')]), [['h_street', -1, false, true]], 'the refusal is logged with what blocked');
await moment('blocked-step', async () => {
  await setup(1, { ...initial, g_street: 1 }, '14,3,2');
  await F(() => window.__fold.setYaw(-Math.PI / 2 + 0.3));
  await settle(1.0);
  await page.keyboard.press('KeyQ');
  await F(() => window.__fold.simulate(0.12));
}, async () => assert.match((await live()).prompt, /干渉しています/));

// ---- 7. a ride: on the ferry's end, the handle carries the player to the cell the solver named ----
await setup(1, initial, '11,3,5'); // the ferry's southern end, which is a tile of the group the handle turns
l = await live();
assert.equal(l.target, 'h_ferry');
const outcome = await F(() => {
  const g = window.__fold.game;
  const a = g.cs.handleActions('h_ferry', g.state).find((o) => o.action.dir === 1).action;
  return g.cs.motionOutcome(g.state, a, g.player.cell);
});
assert.equal(outcome.ok && outcome.ride, true, 'the core says this is a ride');
const yaw0 = (await live()).yaw;
await page.keyboard.press('KeyE');
await until(() => !!window.__fold.live().turn?.ride, null, 'the ride to begin');
assert.equal((await live()).turn.ride.to, outcome.cell, 'it is set to land where the core said');
await page.keyboard.down('KeyS'); // the keys do nothing meanwhile: the player is carried
await until(() => window.__fold.live().turn?.progress > 0.35, null, 'the ride to be under way');
const mid = await live();
await page.keyboard.up('KeyS');
assert.ok(Math.hypot(mid.pos[0] - 46, mid.pos[2] - 22) > 0.5, 'the player has been carried away from where they stood');
await idle();
await atCentre(outcome.cell, 'landed on the cell of the outcome');
assert.equal(await cell(), outcome.cell);
let dyaw = (await live()).yaw - yaw0;
dyaw = ((((dyaw + Math.PI) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI)) - Math.PI;
near(Math.abs(dyaw), Math.PI / 2, 0.05, 'and faces the same way to the ferry: turned with it by a quarter');
assert.deepEqual((await queued('ride')).map((e) => [e.handle, e.from, e.to]), [['h_ferry', '11,3,5', outcome.cell]], 'the ride is logged');
// a rider who stood at the edge of the tile comes down at the edge of the other cell, not at its middle
await setup(1, initial, '11,3,5');
await page.keyboard.down('KeyW'); // east, to the edge of the ferry's tile (its sides are closed)
await until(() => window.__fold.live().pos[0] > 11 * 4 + 3.4, null, 'the walk to the edge of the ferry tile');
await page.keyboard.up('KeyW');
await settle(0.3);
const edge = await live();
assert.equal(await cell(), '11,3,5');
await page.keyboard.press('KeyE');
await until(() => !!window.__fold.live().turn?.ride, null, 'the second ride to begin');
await idle();
const down = await live();
assert.equal(await cell(), outcome.cell, 'the second ride lands on the same cell');
const [cx, cz] = CENTRE(outcome.cell);
assert.ok(Math.hypot(down.pos[0] - cx, down.pos[2] - cz) > 1, `at the edge of the cell, not its middle (${down.pos[0].toFixed(2)}, ${down.pos[2].toFixed(2)} against ${cx}, ${cz})`);
assert.ok(Math.abs(down.pos[0] - cx) <= 2 && Math.abs(down.pos[2] - cz) <= 2, 'but inside it');
// (it is where the turn put the place they stood: the quarter turn about the pivot (46, 18) of the offset the player had)
const dx = edge.pos[0] - 46;
const dz = edge.pos[2] - 18;
near(down.pos[0], 46 + dz, 0.15, 'x after the quarter turn');
near(down.pos[2], 18 - dx, 0.15, 'z after the quarter turn');
await moment('ride-mid-turn', async () => {
  await setup(1, initial, '11,3,5');
  await F(() => window.__fold.setYaw(-Math.PI / 2 + 0.6));
  await settle(1.2);
  await page.keyboard.press('KeyE');
  await F(() => window.__fold.simulate(0.01));
  await F(() => window.__fold.simulate(0.85)); // (about half way round)
}, async () => {
  const t = (await live()).turn;
  assert.ok(t && t.ride && t.progress > 0.3 && t.progress < 0.8, `mid-turn (${JSON.stringify(t)})`);
});
await idle();

// ---- 8. which handle Q / E turn: the one nearest the camera's forward direction ----
await setup(1, { ...initial, g_ferry: 1 }, '14,3,4'); // in reach of both the ferry's handle (south) and the street's (east)
assert.equal((await live()).target, 'h_street', 'facing east: the street handle');
const canvas = await page.locator('canvas').first().boundingBox();
await page.mouse.move(canvas.x + 300, canvas.y + 360);
await page.mouse.down();
for (let i = 1; i <= 12; i++) await page.mouse.move(canvas.x + 300 + i * 55, canvas.y + 360); // right: the view turns to the south
await page.mouse.up();
await until(() => window.__fold.live().target === 'h_ferry', null, 'the camera turned to the other handle');

await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
await page.waitForTimeout(300);
await page.close();

// ---- 9. reduceMotion: a shorter, flatter swing and no camera sway ----
{
  const sway = async (settings) => {
    const R = await open('&stage=proto', { width: 640, height: 360 }, settings);
    const r = (fn, ...a) => R.evaluate(fn, ...a);
    await r(() => window.__fold.start());
    await R.waitForTimeout(300);
    await r(() => window.__fold.simulate(4));
    await r(() => window.__fold.teleport([-16, 3, 6]));
    await r(() => window.__fold.simulate(0.3));
    await r(() => {
      window.__low = 99;
      window.__sway = 0;
      window.__secs = null;
      const tick = () => {
        const l = window.__fold.live();
        if (l.swing) {
          window.__secs = l.swing.seconds;
          window.__low = Math.min(window.__low, l.pos[1]);
          window.__sway = Math.max(window.__sway, window.__fold.game.rig.sway);
        }
        requestAnimationFrame(tick);
      };
      tick();
    });
    await R.keyboard.press('Space');
    // (noted by the frame loop above: on a slow runner the swing can be over before a separate read)
    await R.waitForFunction(() => window.__secs !== null, null, { polling: 'raf', timeout: 20000 });
    const seconds = await r(() => window.__secs);
    await R.waitForFunction(() => window.__fold.cell() === '-12,3,6' && !window.__fold.live().swing, null, { polling: 'raf', timeout: 20000 });
    const result = { seconds, low: await r(() => window.__low), sway: await r(() => window.__sway) };
    await R.close();
    return result;
  };
  const plain = await sway(null);
  const calm = await sway({ reduceMotion: true });
  assert.ok(plain.seconds > 1 && plain.seconds < 1.6, `a swing over four cells (${plain.seconds})`);
  assert.ok(calm.seconds < plain.seconds * 1.1, `and no slower with reduceMotion (${calm.seconds})`);
  assert.ok(calm.low > plain.low + 0.5 && calm.low > 12 - 1.6, `the arc is flatter with reduceMotion (lowest ${calm.low.toFixed(2)} m against ${plain.low.toFixed(2)}, the floor at 12)`);
  assert.ok(plain.sway > 0.05, `the camera sways in a swing (${plain.sway.toFixed(2)})`);
  assert.equal(calm.sway, 0, 'and not with reduceMotion');
}

// ---- 11. clockwork (the third section, p_clock): a thread that holds only while the groups rest, a swing late in the rest, the
// ferry's ride, walking while the clock turns, the plank's tip-off and the return, the pause. The game's own clock is held (`halt`) and
// stepped by hand (`simulate`), so a timing is the same on every machine; the input is real (page.keyboard).
{
  page = await open('&stage=proto&telemetry=1');
  await F(() => window.__fold.start());
  await page.waitForTimeout(300);
  await F(() => window.__fold.halt(true));
  await settle(4);
  const clock = () => F(() => window.__fold.clock());
  const ringE = { ...initial, g_kring: 3 }; // the ring on the starting platform faces the gap
  const STUB = '21,3,0'; // the ferry's end where the thread lands (it carries the player to FAR)
  const FAR = '22,3,-1';
  const PLANK = '26,3,-1';
  /** Step the held game by hand until the in-page predicate holds (it throws if that takes longer than `max` game seconds). */
  const stepUntil = async (pred, what, max = 30, arg = null) => {
    for (let t = 0; t <= max; t += 1 / 30) {
      if (await F(pred, arg)) return t;
      await F(() => window.__fold.simulate(1 / 30));
    }
    assert.fail(`never: ${what}`);
  };
  const angle = (g) => F((id) => 2 * Math.acos(Math.min(1, Math.abs(window.__fold.game.world.pivotOf(id).quaternion.w))), g);
  const lookAtFrom = (cx, cz, up, back, side = 0) =>
    F(([x, z, u, b, s]) => {
      const g = window.__fold.game;
      const c = g.player.pos.clone().set(x, 12.4, z);
      g.rig.setFrame(c, 7, g.player.pos, c.clone().add(g.player.pos.clone().set(s, u, b)));
      g.rig.cut();
    }, [cx, cz, up, back, side]);
  const lookBack = () => F(() => { window.__fold.game.rig.setFrame(null); window.__fold.game.rig.cut(); });
  /** A still of the held game (MECHANICS_OUT): the clock is not touched. */
  const still = async (name, body, check = async () => {}) => {
    await body();
    await check();
    if (OUT) {
      await F(() => document.querySelectorAll('.toast, .hint').forEach((e) => e.classList.remove('show'))); // (the card of the first section is no caption for these)
      await page.waitForTimeout(500);
      const buf = await page.screenshot();
      fs.mkdirSync(OUT, { recursive: true });
      fs.writeFileSync(path.join(OUT, `${String(++shotNo).padStart(2, '0')}-${name}.png`), buf);
      assert.equal(blankReason(frameStats(decodePng(buf))), null, `${name} is not a blank frame`);
    }
  };

  // -- the clock's rhythm, and the face on the ferry
  await setup(2, ringE, '15,3,0');
  assert.equal(await F(() => window.__fold.section()), 'p_clock');
  let c = await clock();
  assert.deepEqual([c.groups, c.period, c.dwell, c.move], [['g_kferry', 'g_kplank'], 4, 2, 2], 'one clock for two groups: it rests for 2 s and turns for 2 s');
  console.log(`clockwork: ${c.groups.join(' + ')} on one clock, periodMs 4000, dwellMs 2000 (rest ${c.dwell} s, motion ${c.move} s)`);
  await still('clock-ring-mid-dwell', async () => {
    await teleport('21,3,-1'); // the ferry's middle tile, over its pivot
    await F(() => window.__fold.setClock(0.9));
    await F(() => window.__fold.simulate(0.2));
    await lookAtFrom(86, -2, 6.5, 5.5);
    await F(() => window.__fold.simulate(0.2));
  }, async () => {
    c = await clock();
    assert.equal(c.phase, 'dwell');
    assert.ok(Math.abs(c.fill - (1 - c.t / 2)) < 0.02 && c.fill > 0.3 && c.fill < 0.5, `the arc is a little under half full at t ${c.t.toFixed(2)} (${c.fill})`);
    assert.ok(c.face.every((x) => Math.abs(x - c.fill) < 0.05), `and both clock faces show it (${c.face})`);
  });
  await lookBack();

  // -- a thread that holds only while the groups rest
  await setup(2, ringE, '15,3,0');
  await F(() => window.__fold.setClock(0.3));
  await settle(0.1);
  l = await live();
  assert.equal(l.threads.preview, true, 'in the rest the thread to the ferry is drawn');
  assert.match(l.prompt, /Space\s*渡る/, 'and the prompt says Space crosses');
  c = await clock();
  assert.ok(c.fill > 0.7, `the arc is nearly full at the start of the rest (${c.fill})`);
  await F(() => window.__fold.setClock(1.99)); // the motion is about to begin
  await settle(0.1);
  c = await clock();
  assert.equal(c.phase, 'move');
  l = await live();
  assert.equal(l.threads.preview, false, 'the groups are turning: the thread is gone');
  assert.doesNotMatch(l.prompt, /渡る/, 'and so is the prompt');
  assert.ok(l.auto && !l.auto.ride && !l.auto.tipped, 'a tick is turning the groups, and the player on the platform is left where they are');
  assert.equal(c.fill, 0, 'the arc is empty through the motion');
  await page.keyboard.press('Space');
  await settle(0.3);
  assert.equal((await live()).swing, null, 'Space swings nothing outside the rest');
  assert.equal(await cell(), '15,3,0');
  await settle(1.7); // (the motion is over: the ferry is across)
  c = await clock();
  assert.equal(c.phase, 'dwell');
  assert.equal((await state()).g_kferry, 1);
  l = await live();
  assert.equal(l.threads.preview, false, 'with the ferry across its ring has turned away: no thread in this rest either');
  await page.keyboard.press('Space');
  await settle(0.3);
  assert.equal((await live()).swing, null);
  // a miss costs one more cycle: the thread is back in the next rest of the ferry's first state
  const waited = await stepUntil(() => window.__fold.clock().phase === 'dwell' && window.__fold.game.state.g_kferry === 0, 'the thread to come back', 12);
  assert.ok(waited > 3, `the retry is a whole cycle on (${waited.toFixed(1)} s)`);
  assert.equal((await live()).threads.preview, true, 'the thread is drawn again');
  assert.match((await live()).prompt, /Space\s*渡る/);

  // -- a swing begun at the very end of the rest: the clock waits for it, the swing lands on the ferry, and the ferry carries them over
  await F(() => window.__fold.setClock(1.9));
  await settle(0.02);
  const queuedBefore = (await queued('swing')).length;
  await page.keyboard.press('Space');
  await stepUntil(() => !!window.__fold.live().swing, 'the swing to begin', 2);
  await still('timed-swing', async () => {
    const secs = (await live()).swing.seconds;
    await F((t) => window.__fold.simulate(t), secs * 0.4 - 0.05); // (about 40 % of the way)
    await lookAtFrom(74, 2, 12, 15); // (over the span between the two platforms, with the ferry's face in the picture)
    await F(() => window.__fold.simulate(0.05));
  }, async () => {
    c = await clock();
    const s = (await live()).swing;
    assert.ok(s && s.k > 0.25 && s.k < 0.6, `mid-arc (${s?.k})`);
    assert.equal(c.held, true, 'the rest is over but the clock waits for the swing in the air');
    assert.equal(c.phase, 'held');
    assert.equal(c.fill, 0, 'with the arc empty');
    assert.equal((await state()).g_kferry, 0, 'and the ferry has not moved under the swing');
  });
  await lookBack();
  await F(() => window.__fold.setYaw(-Math.PI / 2));
  await stepUntil((cell) => window.__fold.cell() === cell && !window.__fold.live().swing, 'the swing to land on the ferry', 3, STUB);
  assert.deepEqual((await queued('swing')).slice(queuedBefore).map((e) => [e.from, e.to, e.chain]), [['15,3,0', STUB, 0]]);
  l = await live();
  const landed = l.pos;
  const [lx, lz] = CENTRE(STUB);
  near(landed[0], lx, 0.03, 'landed on the ferry at the middle of its cell: x (the motion begins in the same step: a hair of it)');
  near(landed[2], lz, 0.03, 'z');
  // the motion begins the moment the swing is over, and carries the player
  await stepUntil(() => !!window.__fold.live().auto?.ride, 'the ferry to carry the player', 1);
  assert.equal((await live()).auto.ride, FAR, 'the core says where the ride ends');
  await page.keyboard.down('KeyD'); // the keys do nothing while they are carried
  await settle(1.0);
  l = await live();
  assert.ok(l.auto && l.auto.ride === FAR && l.turn === null, 'a clock ride, not a handle turn');
  const [a1, a2] = [await angle('g_kferry'), await angle('g_kplank')];
  assert.ok(a1 > 0.5 && a2 > 0.5, `both groups are turning at once (${a1.toFixed(2)}, ${a2.toFixed(2)} rad)`);
  assert.ok(Math.hypot(l.pos[0] - landed[0], l.pos[2] - landed[2]) > 1, 'the player has been carried away from where they landed');
  assert.equal((await clock()).face.reduce((a, b) => a + b, 0), 0, 'no arc through the motion');
  await still('ride-on-clockwork', async () => {
    await lookAtFrom(86, -2, 7, 7.5, -3);
    await F(() => window.__fold.simulate(0.15));
  }, async () => assert.ok((await live()).auto?.ride, 'mid-ride'));
  await lookBack();
  await stepUntil(() => !window.__fold.live().auto, 'the ferry to stop', 3);
  await page.keyboard.up('KeyD');
  assert.equal(await cell(), FAR, 'the ride lands on the cell the core named');
  const st = await state();
  assert.deepEqual([st.g_kferry, st.g_kplank, st.g_kring], [1, 1, 3], 'both groups are in the state of the next tick, and the rest of the puzzle as it was');
  assert.deepEqual((await queued('ride')).map((e) => [e.handle, e.from, e.to]), [['clock:g_kferry', STUB, FAR]], 'the ride is logged');
  assert.equal(await F(() => window.__fold.lastSolid()), '15,3,0', 'the last cell on a module that never moves is where the swing began');
  assert.equal((await live()).fall, null, 'and nobody fell');

  // -- walking while the clock turns: the way across opens as it stops, and a held key takes the player over the plank
  await setup(2, { ...ringE, g_kferry: 1, g_kplank: 1 }, '25,3,-1'); // the far platform's east end: the plank is turned over, the ferry across
  await F(() => window.__fold.setClock(1.9));
  await page.keyboard.down('KeyW'); // east, at the plank
  await settle(0.3);
  l = await live();
  assert.ok(l.auto && !l.auto.ride, 'a tick is turning the plank back up');
  assert.equal(await cell(), '25,3,-1', 'held back at the closed edge: a group that is turning is not walked onto');
  await stepUntil(() => !window.__fold.live().auto, 'the plank to come up', 3);
  const crossed = await stepUntil(() => window.__fold.cell() === '27,3,-1', 'the held key to take the player over the plank', 4);
  await page.keyboard.up('KeyW');
  assert.ok(crossed < 1.6, `over the plank within the rest (${crossed.toFixed(2)} s of its 2 s)`);
  assert.equal((await live()).fall, null);
  assert.equal((await queued('respawn')).length, 0, 'in time: nobody was tipped');

  // -- a tip-off and the return: the plank turns over under a player who stays on it
  await setup(2, ringE, '25,3,-1');
  assert.equal(await F(() => window.__fold.lastSolid()), '25,3,-1');
  await F(() => window.__fold.setClock(0)); // (a fresh rest: the plank is face up for two seconds)
  await page.keyboard.down('KeyW');
  await stepUntil(() => window.__fold.cell() === '26,3,-1', 'the walk onto the plank', 3);
  await page.keyboard.up('KeyW');
  await settle(0.3);
  assert.equal(await cell(), PLANK);
  const hintClock = await F(() => window.__fold.game.run.lastProgress);
  const beforeTip = await state();
  await F(() => window.__fold.setClock(1.95));
  await stepUntil(() => !!window.__fold.live().fall, 'the fall to begin', 1);
  l = await live();
  assert.equal(l.auto.tipped, true, 'the core says the rider is tipped off');
  assert.equal(l.fall.part, 'fall');
  const y0 = l.pos[1];
  await settle(0.3);
  l = await live();
  assert.ok(l.pos[1] < y0 - 0.2, `they drop (${(y0 - l.pos[1]).toFixed(2)} m in 0.3 s)`);
  assert.equal(await cell(), PLANK, 'the cell they fall from is still the cell the core knows');
  let dark = 0;
  await still('return-fade', async () => {
    await stepUntil(() => window.__fold.fade() >= 0.55, 'the screen to go dark', 2);
    dark = await F(() => window.__fold.fade());
  }, async () => assert.ok(dark >= 0.55 && dark < 1, `the screen is dark (${dark.toFixed(2)})`));
  let peak = 0;
  await stepUntil(() => { window.__peak = Math.max(window.__peak ?? 0, window.__fold.fade()); return window.__fold.live().fall?.part === 'back' && window.__fold.fade() < 0.6; }, 'the screen to be coming back', 4);
  await still('return-back', async () => {}, async () => {
    assert.equal(await cell(), '25,3,-1', 'they are back on the last solid cell as the screen comes up');
    assert.ok((await live()).fall.placed);
  });
  await stepUntil(() => { window.__peak = Math.max(window.__peak ?? 0, window.__fold.fade()); return !window.__fold.live().fall; }, 'the return to be over', 4);
  peak = await F(() => window.__peak);
  assert.ok(peak > 0.99, `the screen goes fully dark (${peak.toFixed(2)})`);
  assert.equal(await F(() => window.__fold.fade()), 0, 'and comes back');
  assert.equal(await cell(), '25,3,-1', 'they stand on the last solid cell');
  l = await live();
  near(l.pos[1], 12, 0.05, 'on its floor');
  await stepUntil(() => !window.__fold.live().auto, 'the turn that went on without them to end', 3);
  assert.deepEqual(await state(), { ...beforeTip, g_kferry: 1, g_kplank: 1 }, 'the puzzle is as it was, but for the clock\'s own tick');
  assert.equal(await F(() => window.__fold.game.run.lastProgress), hintClock, 'the hint clock was not reset');
  assert.deepEqual((await queued('respawn')).map((e) => [e.section, e.from, e.to, e.reason]), [['p_clock', PLANK, '25,3,-1', 'tip']], 'the return is logged');
  assert.equal(await F(() => window.__fold.section()), 'p_clock');
  assert.equal(await F(() => window.__fold.mode()), 'play');

  // -- the pause: the clock, and the world with it, stand still; a turn under way does not finish behind the dialog
  await setup(2, initial, '15,3,0');
  await F(() => window.__fold.setClock(1.5));
  await settle(1.0); // (half a second into the motion)
  const t1 = await clock();
  const swingAngle = await angle('g_kferry');
  assert.ok(t1.phase === 'move' && swingAngle > 0.1, 'the ferry is turning');
  await page.keyboard.press('Escape');
  await settle(0.1);
  assert.equal(await F(() => window.__fold.mode()), 'pause');
  const t2 = await clock();
  const gameTime = await F(() => window.__fold.game.time);
  await settle(3);
  const t3 = await clock();
  assert.equal(t3.t, t2.t, 'the clock does not run in the pause');
  assert.equal(t3.cycles, t2.cycles);
  near(await angle('g_kferry'), swingAngle, 0.05, 'and the ferry does not go on turning (it was just a little further when the pause took hold)');
  assert.equal(await F(() => window.__fold.game.time), gameTime, 'game time does not run either');
  assert.equal(await F(() => window.__fold.mode()), 'pause');
  await page.keyboard.press('Escape'); // (the dialog closes)
  await settle(0.1);
  assert.equal(await F(() => window.__fold.mode()), 'play');
  await settle(1.0);
  assert.ok((await clock()).t > t3.t + 0.8, 'the clock runs again once the game does');
  // a handle's turn under way is held too (the old bug: it finished behind the dialog and put the game back into play)
  await setup(2, initial, '15,3,0');
  await F(() => window.__fold.setClock(0.1));
  await page.keyboard.press('KeyQ');
  await stepUntil(() => !!window.__fold.live().turn, 'the ring to begin its turn', 1);
  await settle(0.25);
  const p0 = (await live()).turn.progress;
  assert.ok(p0 > 0.05 && p0 < 0.9, `the ring is part of the way round (${p0})`);
  await page.keyboard.press('Escape');
  await settle(0.1);
  await settle(3);
  assert.equal(await F(() => window.__fold.mode()), 'pause', 'still in the pause: the turn did not finish and put the game back into play');
  assert.equal((await state()).g_kring, 0, 'and the state is as it was');
  const p1 = (await live()).turn?.progress;
  near(p1, p0, 0.05, 'the turn stands where it was');
  await page.keyboard.press('Escape');
  await settle(0.1);
  await stepUntil(() => !window.__fold.live().turn, 'the turn to finish once the game runs again', 3);
  assert.equal((await state()).g_kring, 3);
  await F(() => window.__fold.halt(false));
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await page.waitForTimeout(300);
  await page.close();
}

// ---- 12. the clock's cue is a sound, not a movement: reduceMotion keeps the tick and drops the flicker of the arc ----
{
  const cues = async (settings) => {
    const R = await open('&stage=proto', { width: 640, height: 360 }, settings);
    const r = (fn, ...a) => R.evaluate(fn, ...a);
    await r(() => window.__fold.start());
    await R.waitForTimeout(300);
    await r(() => window.__fold.halt(true));
    await r(() => window.__fold.simulate(4));
    const init = await r(() => ({ ...window.__fold.game.state }));
    await r((s) => window.__fold.scene(2, s), init);
    await r(() => {
      window.__ticks = 0;
      window.__glow = [];
      window.__fold.game.sound.tick = () => window.__ticks++;
    });
    await r(() => {
      for (let i = 0; i < 8 * 60; i++) {
        window.__fold.simulate(1 / 60);
        const c = window.__fold.clock();
        if (c.phase === 'dwell' && c.dwellLeft < 0.4 && c.dwellLeft > 0.02) window.__glow.push(Number(window.__fold.game.world.faces.get('g_kferry').material.color.g.toFixed(4)));
      }
    });
    const out = { ticks: await r(() => window.__ticks), glow: await r(() => window.__glow) };
    await R.close();
    return out;
  };
  const plain = await cues(null);
  const calm = await cues({ reduceMotion: true });
  assert.equal(plain.ticks, 2, 'the cue sounds once a cycle: twice in eight seconds');
  assert.equal(calm.ticks, 2, 'and with reduceMotion too: it is sound, not movement');
  assert.ok(new Set(plain.glow).size > 3, 'the arc flickers over the last moments of the rest');
  assert.equal(new Set(calm.glow).size, 1, 'and does not with reduceMotion');
}

// ---- 13. the clear time and its best: shown at the exit, kept in the browser's storage, and a blocked store only means no best ----
{
  const keptOf = (R) => R.evaluate(() => { try { return JSON.parse(localStorage.getItem('fold-city:best') ?? '{}'); } catch { return 'blocked'; } });
  // a fresh browser: the first time is the best
  const R = await open('&stage=proto');
  await R.evaluate(() => { try { localStorage.removeItem('fold-city:best'); } catch { /* */ } });
  await R.evaluate(() => window.__fold.start());
  await R.waitForTimeout(300);
  await R.evaluate(() => window.__fold.halt(true));
  await R.evaluate(() => window.__fold.simulate(4)); // (the establishing view is over: 4 s of it do not count)
  await R.evaluate(() => window.__fold.simulate(12.3)); // twelve seconds of play
  await R.evaluate(() => window.__fold.game.step(0.001));
  const exit1 = await R.evaluate(() => window.__fold.game.section.exit[0].join(','));
  await R.evaluate((c) => window.__fold.teleport(c.split(',').map(Number)), exit1);
  await R.evaluate(() => window.__fold.simulate(0.3));
  const kept = await keptOf(R);
  assert.deepEqual(Object.keys(kept), ['proto/p_threads'], 'the best of the section is stored under its stage and id');
  assert.ok(kept['proto/p_threads'] > 12 && kept['proto/p_threads'] < 20, `it is the time of play (${kept['proto/p_threads']} s): neither the establishing view nor anything else is in it`);
  const card = await R.evaluate(() => window.__fold.lapTime());
  assert.match(card, /0:1\d\.\d/, `the time is shown (${card})`);
  assert.match(card, /ベスト（初めて）/, 'with the best: the first time is the best');
  await R.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await R.close();
  // a blocked store: no best is remembered and the game plays on
  const B = await browser.newPage({ viewport: { width: 640, height: 360 } });
  B.setDefaultTimeout(180000);
  await B.addInitScript(() => {
    const blocked = () => { throw new DOMException('blocked', 'SecurityError'); };
    Object.defineProperty(window, 'localStorage', { configurable: true, get: blocked });
  });
  B.on('pageerror', (e) => errors.push(e.message));
  await B.route('**/api/telemetry', (route) => route.fulfill({ status: 202, body: '{"ok":true}' }));
  await B.goto(`${BASE}?debug=1&q=${QUALITY}&stage=proto`, { waitUntil: 'load' });
  await B.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
  await B.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
  await B.evaluate(() => window.__fold.start());
  await B.waitForTimeout(300);
  await B.evaluate(() => window.__fold.halt(true));
  await B.evaluate(() => window.__fold.simulate(4));
  const exit2 = await B.evaluate(() => window.__fold.game.section.exit[0].join(','));
  await B.evaluate((c) => window.__fold.teleport(c.split(',').map(Number)), exit2);
  await B.evaluate(() => window.__fold.simulate(0.3));
  assert.equal(await B.evaluate(() => window.__fold.section()), 'p_ferry', 'the section is cleared and the game goes on with a blocked store');
  assert.match(await B.evaluate(() => window.__fold.lapTime()), /0:0\d\.\d/, 'and the time is shown');
  await B.close();
}

// ---- 10. the whole prototype from its start, by keys alone, timed (the clockwork section too: its waits are the clock's, not a key's) ----
{
  const P = await open('&stage=proto');
  const g = (fn, ...a) => P.evaluate(fn, ...a);
  await g(() => window.__fold.start());
  await P.waitForTimeout(300);
  await g(() => window.__fold.simulate(4));
  const started = Date.now();
  const log = [];
  let cleared = 0;
  // where a player stands to cross the plank when the clock lets it down: at its edge, holding the key (the way opens as the clock stops)
  const STAND = { p_clock: '25,3,-1' };
  const laps = [];
  for (let n = 0; n < 40; n++) {
    const mode = await g(() => window.__fold.mode());
    if (mode === 'finale' || mode === 'clear') break;
    const section = await g(() => window.__fold.section());
    const moves = await g(() => window.__fold.moves());
    if (process.env.MECHANICS_DEBUG)
      console.log(`solve ${((Date.now() - started) / 1000).toFixed(1)} s: ${section} at ${await g(() => window.__fold.cell())} clock ${JSON.stringify(await g(() => { const c = window.__fold.clock(); return c && [c.phase, +c.t.toFixed(2)]; }))} state ${await g(() => JSON.stringify(window.__fold.game.state))} moves ${moves.map((x) => `${x.key}@${x.at}`).join(' ')}`);
    const leave = (s) => P.waitForFunction((x) => window.__fold.section() !== x || ['finale', 'clear'].includes(window.__fold.mode()), s, { timeout: 60000 });
    const cleared1 = async () => {
      cleared++;
      laps.push(await g(() => window.__fold.lapTime()));
      log.push(`${section} cleared at ${((Date.now() - started) / 1000).toFixed(1)} s`);
    };
    if (!moves.length) {
      const exit = await g(() => window.__fold.game.section.exit.map((c) => c.join(',')));
      await walkTo(P, exit);
      await leave(section);
      await cleared1();
      continue;
    }
    const m = moves[0];
    if (m.action.kind === 'wait') {
      const last = moves.length === 1 && STAND[section];
      await walkTo(P, last ? STAND[section] : m.at);
      if (last) {
        // the last wait lets the plank down: hold the key toward the exit, and the held key takes the player over as the clock stops
        const exit = (await g(() => window.__fold.game.section.exit.map((c) => c.join(','))))[0].split(',').map(Number);
        const here = (await g(() => window.__fold.cell())).split(',').map(Number);
        const dir = exit[0] > here[0] ? 'E' : exit[0] < here[0] ? 'W' : exit[2] > here[2] ? 'S' : 'N';
        await P.keyboard.down(DIRKEY[dir]);
        try {
          await leave(section);
        } finally {
          await P.keyboard.up(DIRKEY[dir]);
        }
        await cleared1();
        continue;
      }
      const before = JSON.stringify(await g(() => window.__fold.game.state));
      await P.waitForFunction((b) => JSON.stringify(window.__fold.game.state) !== b && !window.__fold.live().auto, before, { polling: 'raf', timeout: 60000 });
      log.push(`wait at ${m.at}${m.ride ? ' (a ride)' : ''} at ${((Date.now() - started) / 1000).toFixed(1)} s`);
      assert.equal(await g(() => window.__fold.cell()), m.to, 'after the wait the player stands where the solver said');
      continue;
    }
    await walkTo(P, m.at);
    // the handle Q and E turn is the one the camera faces: look round by the mouse when another one in reach is nearer the view
    const want = m.action.handle;
    let dragged = 0;
    if ((await g(() => window.__fold.live().target)) !== want) {
      const box = await P.locator('canvas').first().boundingBox();
      for (const sign of [1, -1]) {
        await P.mouse.move(box.x + 300, box.y + 360);
        await P.mouse.down();
        for (let i = 1; i <= 12 && (await g(() => window.__fold.live().target)) !== want; i++) {
          await P.mouse.move(box.x + 300 + sign * i * 55, box.y + 360);
          dragged = sign * i * 55;
        }
        await P.mouse.up();
        if ((await g(() => window.__fold.live().target)) === want) break;
        await P.mouse.move(box.x + 300, box.y + 360);
        await P.mouse.down();
        await P.mouse.move(box.x + 300 - dragged, box.y + 360); // (back to where the camera was)
        await P.mouse.up();
        dragged = 0;
      }
    }
    // (a handle is not turned while the clock is turning its groups: the key waits for it to stop)
    await P.waitForFunction(() => !window.__fold.live().auto, null, { polling: 'raf', timeout: 30000 });
    assert.equal(await g(() => window.__fold.live().target), want, `facing the handle ${want} at ${m.at}`);
    await P.keyboard.press(m.action.dir > 0 ? 'KeyE' : 'KeyQ');
    await P.waitForFunction(() => !!window.__fold.live().turn, null, { polling: 'raf', timeout: 10000 });
    if (dragged) {
      const box = await P.locator('canvas').first().boundingBox(); // (the camera back where it was: the keys are world axes again)
      await P.mouse.move(box.x + 300, box.y + 360);
      await P.mouse.down();
      await P.mouse.move(box.x + 300 - dragged, box.y + 360);
      await P.mouse.up();
    }
    await P.waitForFunction(() => { const l = window.__fold.live(); return !l.swing && !l.turn; }, null, { polling: 'raf', timeout: 60000 });
    log.push(`${m.key} from ${m.at}${m.ride ? ' (a ride)' : ''} at ${((Date.now() - started) / 1000).toFixed(1)} s`);
    assert.equal(await g(() => window.__fold.cell()), m.to, `after ${m.key} the player stands where the solver said`);
  }
  const mode = await g(() => window.__fold.mode());
  const total = (Date.now() - started) / 1000;
  assert.ok(mode === 'finale' || mode === 'clear', `the prototype is solved by keys alone (mode ${mode})`);
  assert.equal(cleared, 3, 'all three sections cleared');
  assert.equal(await g(() => window.__fold.game.telemetry.queue.filter((e) => e.type === 'respawn').length), 0, 'and nobody was tipped off on the way');
  const results = await g(() => window.__fold.game.results.map((r) => [r.name, r.actions, r.optimal, r.sec, r.best]));
  for (const r of results) assert.equal(r[1], r[2], `${r[0]}: solved in the optimal ${r[2]} actions`);
  // each clear showed its time and the best (the first time is the best), and the best is kept
  assert.equal(laps.length, 3);
  laps.forEach((card, i) => assert.match(card, /\d:\d\d\.\d.*ベスト（初めて）/, `the card of section ${i + 1} shows its time and best (${card})`));
  for (const r of results) assert.ok(r[3] > 0 && r[4] === r[3], `${r[0]}: a time of play, and it is the best (${r[3]} s)`);
  const kept = await g(() => JSON.parse(localStorage.getItem('fold-city:best')));
  assert.deepEqual(Object.keys(kept).sort(), ['proto/p_clock', 'proto/p_ferry', 'proto/p_threads']);
  console.log(`solve: the prototype solved by real input in ${total.toFixed(1)} s (${log.join('; ')}); times ${results.map((r) => `${r[0]} ${r[3].toFixed(1)} s`).join(', ')}`);
  await P.close();
}

assert.deepEqual(errors, []);
await browser.close();
console.log('e2e mechanics: ok (stage loading, hints at a handle, a swing, a chain, handles in and out of reach, a turning group closed to walkers, a blocked step, a ride, the camera picks the handle, reduceMotion, the whole prototype solved by keys)');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
