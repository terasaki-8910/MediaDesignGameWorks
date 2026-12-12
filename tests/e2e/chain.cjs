// E2E check of the way on from one area to the next (v0.6, docs/design/area3.md section 5.5): clearing the first area offers the
// second one as the one primary action of the clear screen, pressing it opens ?stage=proto&from=area1 with every other URL
// parameter kept, that page shows the second area's card instead of the title (no revision notes, no consent box) and Start plays
// it from its first checkpoint, and the way on is saved, so the title offers 続きから：第二区画 next time. The same goes on from the second
// area to the third (v0.6, the open runtime of src/open): clearing the second offers 第三区画へ進む as its one primary action, it opens
// ?stage=area3&from=proto with the rest of the query kept, the page shows the third area's card, and Start plays it at the spawn.
// The first and the second area are not played: each section's exit cell is teleported onto (the debug hook only places the player; the game's own
// loop does the clearing), which is what chain.cjs is about; walk.cjs, playthrough.cjs and mechanics.cjs play the puzzles.
// Needs a running build: `npm run build && npm run preview` (or set BASE_URL to a deployment).
// The e2e job of .github/workflows/ci.yml runs this (Linux, software WebGL); locally, install the browser once with `npx playwright install chromium`.
// SHOTS_OUT=<dir> saves the pictures (chain-clear.png, chain-card.png, chain-title.png, chain-proto-clear.png, chain-area3-card.png) there; they go to artifacts/shots otherwise.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('./browser.cjs');
const { blankReason, decodePng, frameStats } = require('./png.cjs');
const { loadStage } = require('./stage.cjs');

const root = path.resolve(__dirname, '..', '..');

(async () => {
const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.SHOTS_OUT ?? path.join(root, 'artifacts', 'shots');
const st = await loadStage();
const proto = JSON.parse(fs.readFileSync(path.join(root, 'src/stages/proto.json'), 'utf8'));
const cp1 = proto.checkpoints.find((c) => c.id === 'cp_1');
const cp1Cell = cp1.at.join(',');

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(180000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const F = (fn, ...a) => page.evaluate(fn, ...a);
const text = (sel) => F((s) => document.querySelector(s)?.textContent ?? null, sel);
const urlOf = () => new URL(page.url());
/** Wait until the game of the page that is now open is up and Start is available (the title of the old page does not count: callers wait for the URL first). */
const ready = async () => {
  await page.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
  await page.waitForFunction(() => { const b = document.querySelector('.title .btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
};
/** Save the frame and check it is drawn (after the buttons' own colour transition, which a frame taken at once would catch half way). */
const look = async (name) => {
  await page.waitForTimeout(600);
  const buf = await page.screenshot();
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${name}.png`), buf);
  assert.equal(blankReason(frameStats(decodePng(buf))), null, `${name} is not a blank frame`);
};

// ---- the first area, from a title that has no progress to offer ----
await page.goto(`${BASE}?debug=1&q=low`, { waitUntil: 'load' });
await ready();
console.log(`chain: ${await describeBackend(browser, page)}`);
assert.deepEqual(
  await F(() => [...document.querySelectorAll('.title-actions .btn')].map((b) => b.textContent)),
  ['歩きはじめる', '操作方法', '設定'],
  'with nothing cleared the title offers no way on',
);
assert.equal(await F(() => localStorage.getItem('fold-city:progress')), null, 'and nothing is saved');
await F(() => window.__fold.start());
assert.equal(await F(() => window.__fold.mode()), 'play');

// each section in turn: the player is put on its exit cell and the game's own loop clears it
const sections = st.sections;
assert.equal(sections.length, 3, 'the first area has three sections');
for (const [i, s] of sections.entries()) {
  assert.equal(await F(() => window.__fold.section()), s.id, `in ${s.id}`);
  await F((c) => window.__fold.teleport(c), s.exit.split(',').map(Number));
  let r;
  for (let k = 0; k < 40; k++) {
    r = await F(() => window.__fold.simulate(0.25));
    if (r.section !== s.id || r.mode !== 'play') break;
  }
  if (i + 1 < sections.length) assert.equal(r.section, sections[i + 1].id, `the exit of ${s.id} leads to ${sections[i + 1].id} (mode ${r.mode})`);
  else assert.equal(r.mode, 'finale', `the exit of ${s.id} starts the finale`);
}
// the finale runs for about six seconds of game time, then the clear screen comes
for (let k = 0; k < 30 && (await F(() => window.__fold.mode())) !== 'clear'; k++) await F(() => window.__fold.simulate(1));
assert.equal(await F(() => window.__fold.mode()), 'clear', 'the first area is cleared');

// ---- the clear screen: the way on is the one primary action ----
assert.equal(await text('.modal.show h2'), '第一区画 踏破', 'the heading names the first area');
assert.deepEqual(await F(() => [...document.querySelectorAll('.modal.show .actions .btn')].map((b) => b.textContent)), ['もう一度遊ぶ', '送信して終える', '第二区画へ進む']);
assert.deepEqual(await F(() => [...document.querySelectorAll('.modal.show .btn.primary')].map((b) => b.textContent)), ['第二区画へ進む'], 'the way on is the only primary button');
assert.deepEqual(await F(() => JSON.parse(localStorage.getItem('fold-city:progress'))), { v: 1, cleared: ['area1'] }, 'the first area is saved as cleared');
await look('chain-clear');

// ---- the way on: ?stage=proto&from=area1, the rest of the query kept ----
await page.click('.modal.show .btn.primary');
await page.waitForURL((u) => u.searchParams.get('stage') === 'proto');
const arrived = urlOf();
assert.equal(arrived.origin + arrived.pathname, new URL(BASE).origin + new URL(BASE).pathname, 'the same page');
assert.deepEqual(
  [arrived.searchParams.get('stage'), arrived.searchParams.get('from'), arrived.searchParams.get('debug'), arrived.searchParams.get('q')],
  ['proto', 'area1', '1', 'low'],
);
await ready();
assert.equal(await F(() => window.__fold.game.cs.stage.stageId), 'proto');
assert.equal(await F(() => window.__fold.mode()), 'title', 'the card is the title of the page');
assert.equal(await text('.title h1'), '第二区画', 'the card says which area this is');
assert.equal(await text('.title .sub'), '糸と時計仕掛け');
assert.equal(await F(() => document.querySelectorAll('.title .rev, .title .consent, .title input').length), 0, 'no revision notes and no consent box on the card');
assert.deepEqual(
  await F(() => [...document.querySelectorAll('.title-actions .btn')].map((b) => [b.textContent, b.classList.contains('primary')])),
  [['歩きはじめる', true], ['操作方法', false], ['設定', false]],
  'the same Start button, with 操作方法 and 設定',
);
await look('chain-card');
await page.click('.title .btn.primary');
await page.waitForFunction(() => window.__fold.mode() === 'play');
assert.equal(await F(() => window.__fold.section()), 'p_threads');
assert.equal(await F(() => window.__fold.cell()), cp1Cell, 'the player stands on the first checkpoint of the second area');

// ---- the title offers to go on where the player stopped ----
await page.goto(`${BASE}?debug=1&q=low`, { waitUntil: 'load' });
await ready();
assert.equal(await text('.title h1'), 'FOLD / CITY', 'with no from the title is the title');
const actions = await F(() => [...document.querySelectorAll('.title-actions .btn')].map((b) => [b.textContent, b.classList.contains('primary')]));
assert.deepEqual(actions, [['歩きはじめる', true], ['続きから：第二区画', false], ['操作方法', false], ['設定', false]], 'the way on sits right under Start, quiet');
await look('chain-title');
await page.getByRole('button', { name: '続きから：第二区画' }).click();
await page.waitForURL((u) => u.searchParams.get('stage') === 'proto');
assert.deepEqual(
  [urlOf().searchParams.get('stage'), urlOf().searchParams.get('from'), urlOf().searchParams.get('debug'), urlOf().searchParams.get('q')],
  ['proto', 'title', '1', 'low'],
);

// ---- the second area, cleared without playing it (the same teleport onto each exit as for the first): the way on is the third area ----
await ready();
await page.click('.title .btn.primary');
await page.waitForFunction(() => window.__fold.mode() === 'play');
assert.equal(proto.sections.length, 3, 'the second area has three sections');
for (const [i, s] of proto.sections.entries()) {
  assert.equal(await F(() => window.__fold.section()), s.id, `in ${s.id}`);
  await F((c) => window.__fold.teleport(c), s.exit[0]);
  let r;
  for (let k = 0; k < 40; k++) {
    r = await F(() => window.__fold.simulate(0.25));
    if (r.section !== s.id || r.mode !== 'play') break;
  }
  if (i + 1 < proto.sections.length) assert.equal(r.section, proto.sections[i + 1].id, `the exit of ${s.id} leads to ${proto.sections[i + 1].id} (mode ${r.mode})`);
  else assert.equal(r.mode, 'finale', `the exit of ${s.id} starts the finale`);
}
for (let k = 0; k < 30 && (await F(() => window.__fold.mode())) !== 'clear'; k++) await F(() => window.__fold.simulate(1));
assert.equal(await F(() => window.__fold.mode()), 'clear', 'the second area is cleared');
assert.equal(await text('.modal.show h2'), '第二区画 踏破');
assert.deepEqual(await F(() => [...document.querySelectorAll('.modal.show .actions .btn')].map((b) => b.textContent)), ['もう一度遊ぶ', '送信して終える', '第三区画へ進む']);
assert.deepEqual(await F(() => [...document.querySelectorAll('.modal.show .btn.primary')].map((b) => b.textContent)), ['第三区画へ進む'], 'the way on to the third area is the only primary button');
assert.deepEqual(await F(() => JSON.parse(localStorage.getItem('fold-city:progress'))), { v: 1, cleared: ['area1', 'proto'] }, 'both areas are saved as cleared');
await look('chain-proto-clear');

// ---- the way on: ?stage=area3&from=proto, the rest of the query kept ----
await page.click('.modal.show .btn.primary');
await page.waitForURL((u) => u.searchParams.get('stage') === 'area3');
assert.deepEqual(
  [urlOf().searchParams.get('stage'), urlOf().searchParams.get('from'), urlOf().searchParams.get('debug'), urlOf().searchParams.get('q')],
  ['area3', 'proto', '1', 'low'],
);
// the third area is another runtime (src/open): the page loads it, and its card names the area
await page.waitForFunction(() => !!window.__open && window.__open.ready(), null, { timeout: 120000 });
await page.waitForFunction(() => { const b = document.querySelector('.title .btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
assert.equal(await F(() => window.__open.mode()), 'title', 'the card is the title of the page');
assert.equal(await text('.title h1'), '第三区画', 'the card says which area this is');
assert.equal(await text('.title .sub'), '折り畳まれた街を自由に登る');
assert.equal(await F(() => window.__open.game.level.id), 'area3');
await look('chain-area3-card');
await page.click('.title .btn.primary');
await page.waitForFunction(() => window.__open.mode() === 'play');
assert.equal(await F(() => window.__open.mode()), 'play', 'Start plays the third area');
const spawn = await F(() => window.__open.game.level.spawn.at);
const feet = await F(() => window.__open.player().feet);
assert.deepEqual(spawn, [0, 10, 80], 'the spawn is on the arrival deck');
assert.ok(Math.hypot(feet[0] - spawn[0], feet[2] - spawn[2]) < 0.05 && Math.abs(feet[1] - spawn[1]) < 0.05, `the player stands at the spawn (feet ${feet.map((x) => x.toFixed(2))})`);

// ---- the title now offers to go on in the third area, once the second is cleared ----
await page.goto(`${BASE}?debug=1&q=low`, { waitUntil: 'load' });
await ready();
assert.deepEqual(
  await F(() => [...document.querySelectorAll('.title-actions .btn')].map((b) => [b.textContent, b.classList.contains('primary')])),
  [['歩きはじめる', true], ['続きから：第三区画', false], ['操作方法', false], ['設定', false]],
  'with the first two areas cleared the title offers the third',
);
await page.getByRole('button', { name: '続きから：第三区画' }).click();
await page.waitForURL((u) => u.searchParams.get('stage') === 'area3');
assert.deepEqual(
  [urlOf().searchParams.get('stage'), urlOf().searchParams.get('from'), urlOf().searchParams.get('debug'), urlOf().searchParams.get('q')],
  ['area3', 'title', '1', 'low'],
);

assert.deepEqual(errors, []);
await browser.close();
console.log(`e2e chain: ok (area1 cleared -> 第二区画へ進む -> ${arrived.search} -> card -> Start at cp_1 ${cp1Cell}; 続きから：第二区画; proto cleared -> 第三区画へ進む -> area3 card -> Start at the spawn; pictures in ${OUT})`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
