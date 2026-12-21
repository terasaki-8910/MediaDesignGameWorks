// Review pictures for one build, taken by .github/workflows/review-shots.yml (or by hand: `npm run build && npm run preview`, then
// `REVIEW_OUT=<dir> node tools/review/capture.cjs`). Unlike the e2e scripts this asserts nothing: it saves what each part of the game
// looks like, so a change to the look can be compared before and after in a machine without a browser of its own.
// REVIEW_ONLY=area1,proto,area3,final,swing,close,tone picks the parts (all by default). `tone` takes area 1's shots at 1600 x 900 in PNG for
// tools/tone.py and tools/walls.py: as built, with the atmosphere before the 2026-12 aerial perspective (?bgtune=), and the facing masks.
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('../../tests/e2e/browser.cjs');

const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.REVIEW_OUT ?? path.resolve(__dirname, '..', '..', 'artifacts', 'review');
const ONLY = new Set((process.env.REVIEW_ONLY ?? 'area1,proto,area3,final,swing,close,tone').split(',').map((s) => s.trim()));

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

  // the grid game's thread: frames through a swing of area 2 (the long thread from -16,3,6 to -12,3,6), seen from the side
  if (ONLY.has('swing')) {
    const page = await fresh();
    try {
      await page.goto(`${BASE}?stage=proto&debug=1&q=high`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__fold, null, { timeout: 120000 });
      await page.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 180000 });
      await page.evaluate(() => window.__fold.start());
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__fold.simulate(4));
      await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
      const FRAMES = 9;
      let seconds = null;
      for (let i = 0; i < FRAMES; i++) {
        await page.evaluate(() => window.__fold.halt(true));
        await page.evaluate(() => { window.__fold.teleport([-16, 3, 6]); window.__fold.setYaw(-Math.PI / 2 + 0.55); });
        await page.evaluate(() => window.__fold.simulate(1.2));
        await page.keyboard.press('Space');
        await page.evaluate(() => window.__fold.simulate(0.01));
        if (seconds === null) seconds = await page.evaluate(() => window.__fold.live().swing?.seconds ?? null);
        if (seconds === null) {
          console.log('  swing: Space did not start a swing');
          break;
        }
        const at = (seconds * i) / (FRAMES - 1);
        if (at > 0) await page.evaluate((s) => window.__fold.simulate(s), Math.min(at, seconds - 0.02));
        const l = await page.evaluate(() => window.__fold.live().swing);
        await page.waitForTimeout(400);
        await save(page, `swing-${String(i).padStart(2, '0')}${l ? `-${l.phase ?? ''}` : ''}`);
        await page.evaluate(() => window.__fold.halt(false));
        await page.evaluate(() => window.__fold.simulate(3));
      }
    } catch (e) {
      console.log(`  swing failed: ${e.message}`);
    }
    await page.close();
  }

  // the grid game close up: the follow camera at a spread of walkable cells of each section, looking four ways (seams, joints, edges)
  for (const [part, stage] of [['close1', null], ['close2', 'proto']]) {
    if (!ONLY.has('close')) continue;
    const page = await fresh();
    try {
      await page.goto(`${BASE}?debug=1&q=high${stage ? `&stage=${stage}` : ''}`, { waitUntil: 'load' });
      await page.waitForFunction(() => !!window.__fold, null, { timeout: 120000 });
      await page.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 180000 });
      await page.evaluate(() => window.__fold.start());
      await page.waitForTimeout(500);
      await page.evaluate(() => window.__fold.simulate(4));
      await page.evaluate(() => { document.getElementById('hud').style.display = 'none'; });
      for (let sec = 0; sec < 3; sec++) {
        const ok = await page.evaluate((i) => { try { window.__fold.scene(i, {}); return true; } catch { return false; } }, sec);
        if (!ok) break;
        const cells = await page.evaluate(() => window.__fold.walkCells());
        const pick = [0.15, 0.5, 0.85].map((f) => cells[Math.floor(f * (cells.length - 1))]).filter((c, i, a) => c && a.indexOf(c) === i);
        for (const [n, key] of pick.entries()) {
          const yaw = (n * Math.PI) / 2 + 0.6;
          await page.evaluate(([k, y]) => { window.__fold.halt(true); window.__fold.teleport(k.split(',').map(Number)); window.__fold.setYaw(y); }, [key, yaw]);
          await page.evaluate(() => window.__fold.simulate(1.5));
          await page.waitForTimeout(400);
          await save(page, `${part}-s${sec + 1}-${n}`);
          await page.evaluate(() => window.__fold.halt(false));
        }
      }
    } catch (e) {
      console.log(`  ${part} failed: ${e.message}`);
    }
    await page.close();
  }

  // the open runtime: the start, and the views the level itself lists for review (its overview pose looks from outside the folded city)
  const extraOpen = (process.env.REVIEW_OPEN_EXTRA ?? '').split(',').filter(Boolean).map((t) => [`final-${t.split('=')[0]}`, 'final', `&${t.replace(/;/g, ',')}`]);
  for (const [part, stage, extra = ''] of [['area3', 'area3'], ['final', 'final'], ...extraOpen]) {
    if (!ONLY.has(part) && !(part.startsWith('final-') && ONLY.has('final'))) continue;
    const page = await fresh();
    try {
      await page.goto(`${BASE}?stage=${stage}&debug=1${extra.includes('q=') ? '' : '&q=high'}${extra}`, { waitUntil: 'load' });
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
      if (process.env.REVIEW_START_AGAIN) {
        await page.evaluate(() => window.__open.simulate(1));
        await settle();
        await save(page, `${part}-start-again`);
      }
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

  // the measures' shots: area 1's ten (with the character's two), as tools/tone.py and tools/walls.py read them
  if (ONLY.has('tone')) {
    const tunes = (process.env.REVIEW_TUNES ?? 'a:aerialDark:0.2').split(',').filter(Boolean).map((t) => {
      const [name, ...kv] = t.split(':');
      return [`tune-${name}`, `&bgtune=${kv.join(':').replace(/;/g, ',')}`];
    });
    for (const [dir, extra] of [['now', ''], ['before', '&bgtune=sink:0.12,aerial:0'], ...tunes, ['facing', '&bgdebug=facing']]) {
      const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
      page.setDefaultTimeout(240000);
      try {
        await page.goto(`${BASE}?shots=1&char=1${extra}`, { waitUntil: 'load' });
        await page.waitForFunction(() => window.__shots && window.__shots.ready(), null, { timeout: 180000 });
        const ids = await page.evaluate(() => window.__shots.list().map((x) => x.id));
        fs.mkdirSync(path.join(OUT, 'tone', dir), { recursive: true });
        for (let i = 0; i < ids.length; i++) {
          await page.evaluate((id) => window.__shots.show(id), ids[i]);
          fs.writeFileSync(path.join(OUT, 'tone', dir, `${String(i + 1).padStart(2, '0')}-${ids[i]}.png`), await page.screenshot());
        }
        log.push(`tone/${dir} (${ids.length})`);
        console.log(`  tone/${dir}: ${ids.length}`);
      } catch (e) {
        console.log(`  tone/${dir} failed: ${e.message}`);
      }
      await page.close();
    }
  }

  fs.writeFileSync(path.join(OUT, 'index.txt'), `${log.join('\n')}\n`);
  await browser.close();
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
