// E2E soundness check of the v0.5 movement: random real input never takes the player off the solver's graph.
//
// The solver (src/core/solver.ts) and the validator prove what they prove about a graph of nodes, a puzzle state and the region
// of the walk map the player stands in. The live game moves the player in real time: walking, swinging, being carried by a group,
// a clock that turns on its own. This drives the game on each prototype section with seeded random input (W A S D held for random
// spans, Space, Q and E, the mouse looking round, R now and then), 60 s of game time per section, and every 100 ms asks the page
// for its state and the cell the player stands on: that pair must be a node of `reachableNodes` for the section from its start
// (the state's key, and the region id of the cell in that state's walk map). A sample taken in the middle of a swing, a ride, a
// turn or a return from a fall is a snapshot of what the core knows at the time: the cells are the ends (the cell they left until
// they land; the state before until the turn ends), so it is checked like any other. A sample off the graph prints the seed, the
// section, the sample and every input with the game time it was made at, and fails.
//
// The game's clock is held (`halt`) and stepped by hand (`simulate`), with the page's own animation frames stopped: the same seed
// is the same run on every machine, and the run costs the CPU of the simulation and not of the drawing. The inputs are real
// (page.keyboard, page.mouse): the game reads them through its own event handlers.
// Needs a running build: `npm run build && npm run preview` (or set BASE_URL to a deployment).
// SOUNDNESS_SEEDS=3,5 (the fixed seeds CI runs), SOUNDNESS_SECONDS=60 (game seconds per section and seed).
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { describeBackend, launch } = require('./browser.cjs');

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
// (seeds 3 and 5: between them they walk threads, ride the ferries and the clockwork, and seed 3 is tipped off the plank twice and clears the section)
const SEEDS = (process.env.SOUNDNESS_SEEDS ?? '3,5').split(',').map(Number);
const SECONDS = Number(process.env.SOUNDNESS_SECONDS ?? 60);
const TICK = 0.1; // seconds of game time between two samples
const QUALITY = process.env.SOUNDNESS_Q ?? 'low';

/** A small seeded generator (mulberry32): the same seed, the same run. */
function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

(async () => {
  const core = {
    ...(await import(pathToFileURL(path.join(__dirname, '../../src/core/compile.ts')).href)),
    ...(await import(pathToFileURL(path.join(__dirname, '../../src/core/solver.ts')).href)),
  };
  const stage = JSON.parse(require('node:fs').readFileSync(path.join(__dirname, '../../src/stages/proto.json'), 'utf8'));
  const cs = new core.CompiledStage(stage);
  const init = cs.initialState();
  const graphs = stage.sections.map((sec) => {
    const keys = new Set(core.reachableNodes(cs, sec.id).map((n) => `${cs.stateKey(n.state)}#${n.region}`));
    return { id: sec.id, keys };
  });
  /** The node key of a sample (the same key as the solver's), or null when the cell is not on a walkable tile in that state. */
  const keyOf = (state, cell) => {
    const region = cs.walkMap(state).region.get(cell);
    return region === undefined ? null : `${cs.stateKey(state)}#${region}`;
  };

  const browser = await launch();
  const errors = [];
  const started = Date.now();
  let samples = 0;
  const summary = [];
  try {
    for (const seed of SEEDS) {
      const page = await browser.newPage({ viewport: { width: 320, height: 180 } });
      page.setDefaultTimeout(180000);
      page.on('pageerror', (e) => errors.push(e.message));
      await page.route('**/api/telemetry', (route) => route.fulfill({ status: 202, body: '{"ok":true}' }));
      await page.goto(`${BASE}?debug=1&q=${QUALITY}&stage=proto&telemetry=1`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
      await page.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
      if (seed === SEEDS[0]) console.log(`soundness: ${await describeBackend(browser, page)}`);
      const F = (fn, ...a) => page.evaluate(fn, ...a);
      await F(() => window.__fold.start());
      await page.waitForTimeout(300);
      await F(() => window.__fold.halt(true));
      await F(() => window.__fold.simulate(4)); // (the establishing view of the first section is over)
      // the page draws nothing from here on: the game runs only when `simulate` steps it
      await F(() => { window.requestAnimationFrame = () => 0; });
      // what the run did, counted as the game logs it (its own queue is flushed at every clear)
      await F(() => {
        const t = window.__fold.game.telemetry;
        const log = t.log.bind(t);
        window.__tally = {};
        t.log = (e) => { window.__tally[e.type] = (window.__tally[e.type] ?? 0) + 1; return log(e); };
      });
      const box = await page.locator('canvas').first().boundingBox();
      const KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD'];

      for (let index = 0; index < stage.sections.length; index++) {
        const sec = stage.sections[index];
        const graph = graphs[index];
        const random = rng(seed * 1000 + index);
        const log = [];
        let gameTime = 0;
        const note = (what) => log.push(`${gameTime.toFixed(1)} s  ${what}`);
        const reenter = async () => {
          await F(([i, s]) => window.__fold.scene(i, s), [index, { ...init }]);
          await F(() => window.__fold.setYaw(-Math.PI / 2));
          note(`scene ${sec.id}`);
        };
        await reenter();
        const held = new Map(); // key -> game time it is let go at
        const seen = new Set();
        const cells = new Set();
        const counts = { clears: 0, resets: 0, presses: 0, drags: 0 };
        const before = await F(() => ({ ...window.__tally }));
        const ticks = Math.round(SECONDS / TICK);
        let off = null;
        for (let k = 0; k < ticks && !off; k++) {
          // -- the input of this tick
          for (const [key, until] of [...held]) {
            if (until <= gameTime) {
              await page.keyboard.up(key);
              held.delete(key);
              note(`up ${key}`);
            }
          }
          for (const key of KEYS) {
            // (forward a little more often than the rest: a walker that only wanders in place never reaches the far platforms)
            if (!held.has(key) && random() < (key === 'KeyW' ? 0.18 : 0.08)) {
              await page.keyboard.down(key);
              held.set(key, gameTime + 0.3 + random() * 1.9);
              note(`down ${key}`);
            }
          }
          if (random() < 0.16) {
            await page.keyboard.press('Space');
            note('press Space');
            counts.presses++;
          }
          for (const key of ['KeyQ', 'KeyE']) {
            if (random() < 0.05) {
              await page.keyboard.press(key);
              note(`press ${key}`);
              counts.presses++;
            }
          }
          if (random() < 0.004) {
            await page.keyboard.press('KeyR');
            note('press KeyR');
            counts.resets++;
          }
          const x = box.x + random() * box.width;
          const y = box.y + random() * box.height;
          if (random() < 0.03) {
            // the mouse looks round: a drag across the canvas turns the camera, and with it which way the keys go
            await page.mouse.move(x, y);
            await page.mouse.down();
            const dx = (random() - 0.5) * 200;
            await page.mouse.move(Math.min(box.x + box.width - 1, Math.max(box.x + 1, x + dx)), y, { steps: 3 });
            await page.mouse.up();
            note(`drag ${Math.round(dx)} px`);
            counts.drags++;
          } else if (random() < 0.15) await page.mouse.move(x, y); // (the pointer wanders over the canvas)
          // -- the game steps 100 ms, and the page says where it is
          const s = await F((t) => {
            window.__fold.simulate(t);
            const f = window.__fold;
            const l = f.live();
            return { state: { ...f.game.state }, cell: f.cell(), section: f.section(), mode: f.mode(), falling: !!l.fall && !l.fall.placed };
          }, TICK);
          gameTime += TICK;
          samples++;
          if (s.section !== sec.id || (s.mode !== 'play' && s.mode !== 'fold' && s.mode !== 'anim')) {
            // the player walked over the exit: the next section (or the finale) has begun. Put them back at the start of this one.
            counts.clears++;
            note(`left ${sec.id} (now ${s.section}, ${s.mode})`);
            for (const [key] of held) await page.keyboard.up(key);
            held.clear();
            await reenter();
            continue;
          }
          cells.add(s.cell);
          if (s.falling) continue; // (dropping, before they are put back: the cell is the one they fell from, in the state before the tick)
          const key = keyOf(s.state, s.cell);
          if (key !== null) seen.add(key);
          if (key === null || !graph.keys.has(key)) off = { tick: k, sample: s, key };
        }
        for (const [key] of held) await page.keyboard.up(key);
        const after = await F(() => ({ ...window.__tally }));
        const tally = (type) => (after[type] ?? 0) - (before[type] ?? 0);
        if (off) {
          console.error(`soundness: OFF THE GRAPH. seed ${seed}, section ${sec.id}, game time ${(off.tick * TICK).toFixed(1)} s (sample ${off.tick})`);
          console.error(`  sample: cell ${off.sample.cell}, state ${cs.stateKey(off.sample.state)}, key ${off.key}`);
          console.error(`  the solver's graph for ${sec.id} has ${graph.keys.size} nodes; the states it reaches: ${[...new Set([...graph.keys].map((x) => x.split('#')[0]))].length}`);
          console.error(`  inputs (game time, from the section's start):\n    ${log.join('\n    ')}`);
          assert.fail(`seed ${seed}: a sample in ${sec.id} is off the solver's graph (see above)`);
        }
        assert.ok(cells.size >= 3, `seed ${seed}, ${sec.id}: the walker went somewhere (${cells.size} cells)`);
        summary.push(
          `seed ${seed} ${sec.id}: ${ticks} samples, ${seen.size}/${graph.keys.size} nodes, ${cells.size} cells; ${tally('swing')} swings, ${tally('handle_step')} steps, ` +
            `${tally('ride')} rides, ${tally('respawn')} returns, ${counts.clears} exits, ${counts.resets} resets`,
        );
      }
      await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
      await page.close();
    }
  } finally {
    await browser.close().catch(() => {});
  }
  assert.deepEqual(errors, []);
  const seconds = (Date.now() - started) / 1000;
  console.log(summary.join('\n'));
  console.log(`e2e soundness: ok (${samples} samples on the prototype's ${stage.sections.length} sections, seeds ${SEEDS.join(', ')}, ${SECONDS} s of game time each, in ${seconds.toFixed(0)} s)`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
