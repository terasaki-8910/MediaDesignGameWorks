// Review pictures for one build, taken by .github/workflows/review-shots.yml (or by hand: `npm run build && npm run preview`, then
// `REVIEW_OUT=<dir> node tools/review/capture.cjs`). Unlike the e2e scripts this asserts nothing: it saves what each part of the game
// looks like, so a change to the look can be compared before and after in a machine without a browser of its own.
// REVIEW_ONLY=area1,proto,area3,final,swing picks the parts (all by default).
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('../../tests/e2e/browser.cjs');

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.REVIEW_OUT ?? path.resolve(__dirname, '..', '..', 'artifacts', 'review');
const ONLY = new Set((process.env.REVIEW_ONLY ?? 'area1,proto,area3,final,swing').split(',').map((s) => s.trim()));

(async () => {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await launch();
  const log = [];
  const save = async (page, name) => {
    const buf = await page.screenshot({ type: 'jpeg', quality: 82 });
    fs.writeFileSync(path.join(OUT, `${name}.jpg`), buf);
    log.push(name);
    console.log(`  ${name}`);
  };
  const fresh = async () => {
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    page.setDefaultTimeout(240000);
    page.on('pageerror', (e) => console.log(`  page error: ${e.message}`));
    return page;
  };

  // the grid game: its eight review shots, for area 1 and area 2
  for (const [part, stage] of [['area1', null], ['proto', 'proto']]) {
    if (!ONLY.has(part)) continue;
    const page = await fresh();
    try {
      await page.goto(`${BASE}?shots=1${stage ? `&stage=${stage}` : ''}`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__shots && window.__shots.ready(), null, { timeout: 180000 });
      if (part === 'area1') console.log(`review: ${await describeBackend(browser, page)}`);
      for (const { id } of await page.evaluate(() => window.__shots.list())) {
        await page.evaluate((i) => window.__shots.show(i), id);
        await save(page, `${part}-${id}`);
      }
    } catch (e) {
      console.log(`  ${part} failed: ${e.message}`);
    }
    await page.close();
  }

  // the grid game's thread: frames through a swing of area 2 (the debug hook drives it)
  if (ONLY.has('swing')) {
    const page = await fresh();
    try {
      await page.goto(`${BASE}?stage=proto&debug=1&shots=1`, { waitUntil: 'load' });
      await page.waitForFunction(() => window.__shots && window.__shots.ready(), null, { timeout: 180000 });
      const frames = await page.evaluate(() => (window.__fold && window.__fold.swingFrames ? window.__fold.swingFrames.length : -1));
      if (frames < 0) console.log('  swing: no __fold.swingFrames hook in this build');
      else
        for (let i = 0; i < frames; i++) {
          await page.evaluate((k) => window.__fold.swingFrames.show(k), i);
          await save(page, `swing-${String(i).padStart(2, '0')}`);
        }
    } catch (e) {
      console.log(`  swing failed: ${e.message}`);
    }
    await page.close();
  }

  // the open runtime: pinned views of a level (and the views the level itself lists for review, when it has them)
  for (const [part, stage] of [['area3', 'area3'], ['final', 'final']]) {
    if (!ONLY.has(part)) continue;
    const page = await fresh();
    try {
      await page.goto(`${BASE}?stage=${stage}&debug=1&q=high`, { waitUntil: 'load' });
      const known = await page.waitForFunction(() => !!window.__open && window.__open.ready(), null, { timeout: 180000 }).then(() => true, () => false);
      if (!known) {
        console.log(`  ${part}: the level did not load`);
        await page.close();
        continue;
      }
      await page.waitForFunction(() => { const b = document.querySelector('.title .btn.primary'); return !!b && !b.disabled; }, null, { timeout: 180000 });
      await page.evaluate(() => { window.__open.start(); window.__open.halt(true); });
      await page.evaluate(() => window.__open.simulate(4));
      await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
      const settle = async () => {
        await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
        await page.waitForTimeout(1500);
      };
      await settle();
      await save(page, `${part}-start`);
      const o = await page.evaluate(() => window.__open.overview());
      await page.evaluate((v) => window.__open.view(v.pos, v.look), o);
      await settle();
      await save(page, `${part}-overview`);
      const views = await page.evaluate(() => (window.__open.reviewViews ? window.__open.reviewViews() : []));
      for (const v of views) {
        if (v.player) await page.evaluate((x) => { window.__open.view(null); window.__open.teleport(x.player); window.__open.setYaw(x.yaw ?? 0); window.__open.setPitch(x.pitch ?? 0.3); }, v);
        else await page.evaluate((x) => window.__open.view(x.pos, x.look), v);
        await page.evaluate(() => window.__open.simulate(0.8));
        await settle();
        await save(page, `${part}-${v.id}`);
      }
    } catch (e) {
      console.log(`  ${part} failed: ${e.message}`);
    }
    await page.close();
  }

  fs.writeFileSync(path.join(OUT, 'index.txt'), `${log.join('\n')}\n`);
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
