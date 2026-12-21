// E2E check of the open runtime (area 3, src/open) on its greybox level, ?stage=playground: it loads, starts with the establishing view,
// walks, jumps, turns a handle (the drawbridge), takes the keystone, aims a ring and swings on its thread, looks up at a ring with the
// camera kept off the floor, remembers the run across a reload, and ends at the goal on the clear screen. It also takes the pictures
// that are looked at (a blank frame fails: png.cjs) and reports the draw calls of the start view (the brief's budget is 300).
// Then the real level, ?stage=area3 (the whole of area 3): it starts, the spire's handle is refused for want of keystones, the four are given
// (`__open.give`, through the game's own handling), the handle turns the first flight down, and the crown fires the goal, the ending and the
// clear screen with a row for each keystone and the cranes; the level's draw calls are reported at the spawn and at the crown too.
// Last, the final area, ?stage=final: it starts, its seals are counted, the drawbridge's handle is offered, the street is a floor, the
// draw calls stay within the budget at the spawn and on the street, and the crown ends the game with no way on.
// The game is stepped by hand (`__open.halt` stops its own clock, `__open.simulate` steps it at 1/60 s), so every number is the same on
// any machine; the pictures are drawn by the frame loop as it runs.
// Needs a running build: `npm run build && npm run preview` (or set BASE_URL to a deployment).
// The e2e job of .github/workflows/ci.yml runs this (Linux, software WebGL); locally, install the browser once with `npx playwright install chromium`.
// SHOTS_OUT=<dir> saves the pictures (open-start, open-course, open-swing, open-overview, open-aim-up, open-bg-south, open-bg-north, open-area3-start, open-area3-flight, open-area3-clear ...) there; they go to artifacts/shots otherwise.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('./browser.cjs');
const { blankReason, decodePng, frameStats } = require('./png.cjs');

const root = path.resolve(__dirname, '..', '..');

(async () => {
const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.SHOTS_OUT ?? path.join(root, 'artifacts', 'shots');
const MAX_CALLS = 300;

const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(180000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
const F = (fn, ...a) => page.evaluate(fn, ...a);
const text = (sel) => F((s) => document.querySelector(s)?.textContent ?? null, sel);
const buttons = (sel) => F((s) => [...document.querySelectorAll(s)].map((b) => [b.textContent, b.classList.contains('primary')]), sel);
const url = `${BASE}?stage=playground&debug=1&q=low`;
const ready = async () => {
  await page.waitForFunction(() => !!window.__open && window.__open.ready(), null, { timeout: 120000 });
  await page.waitForFunction(() => { const b = document.querySelector('.title .btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
};
/**
 * Save the frame the loop has drawn (a moment after the last change) and check it is a picture. A frame the adaptive resolution
 * was resizing at that moment is an empty canvas for one frame: it is taken again (a scene that is really blank is blank every time).
 * Returns the picture that passed.
 */
const look = async (name) => {
  let why = null;
  for (let attempt = 0; attempt < 3; attempt++) {
    await F(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))); // (a frame drawn after the last change, however slow the machine)
    await page.waitForTimeout(500);
    const buf = await page.screenshot();
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${name}.png`), buf);
    why = blankReason(frameStats(decodePng(buf)));
    if (why === null) return buf;
  }
  assert.equal(why, null, `${name} is not a blank frame`);
};
/** A picture of the map or the background alone: the HUD is taken off for it. */
const bare = (on) => F((h) => { document.getElementById('hud').style.display = h ? 'none' : ''; }, on);
const sim = (s, keys = [], btns = []) => F(([a, b, c]) => window.__open.simulate(a, b, c), [s, keys, btns]);
const player = () => F(() => window.__open.player());
/** Put the player somewhere, facing yaw (0 north, pi/2 west) with the camera at pitch, and let it settle on the floor and the camera arrive. */
const stand = async (at, yaw, pitch = 0.32, seconds = 0.6) => {
  await F(([a, y, p]) => { window.__open.teleport(a); window.__open.setYaw(y); window.__open.setPitch(p); }, [at, yaw, pitch]);
  await sim(seconds);
};
const yawToward = (from, to) => Math.atan2(-(to[0] - from[0]), -(to[2] - from[2])); // the yaw whose forward (-sin, -cos) points at `to`

// ---- the title: the area card of the level ----
await page.goto(url, { waitUntil: 'load' });
await ready();
console.log(`open: ${await describeBackend(browser, page)}`);
assert.equal(await text('.title h1'), '試験場');
assert.equal(await text('.title .sub'), '動きの確かめ');
assert.equal(await F(() => document.querySelectorAll('.title .rev, .title .consent, .title input').length), 0, 'no revision notes and no consent box on the card');
assert.deepEqual(await buttons('.title-actions .btn'), [['歩きはじめる', true], ['操作方法', false], ['設定', false]], 'nothing saved: no start over');
assert.equal(await F(() => window.__open.mode()), 'title');
await page.click('.title-actions .secondary .btn:first-child'); // 操作方法: this runtime's keys, not the grid game's
assert.ok((await text('.modal.show .keys')).includes('左クリック') && !(await text('.modal.show .keys')).includes('Fold Mode'), 'the key list is this runtime\'s');
await page.keyboard.press('Escape');

// ---- start: the establishing view comes down behind the player ----
await F(() => { window.__open.start(); window.__open.halt(true); }); // (in one go: a frame between them would step the game by the clock)
assert.equal(await F(() => window.__open.mode()), 'play');
await page.waitForTimeout(1000); // (the title fades out over 0.8 s of the clock's time, whatever the game's)
await sim(0.05);
const high = await F(() => window.__open.camera());
assert.ok(high.pos[1] > 40, `the establishing view begins high over the level (camera y ${high.pos[1].toFixed(1)})`);
await sim(4.45);
const behind = await F(() => window.__open.camera());
const feet = (await player()).feet;
assert.ok(Math.hypot(behind.pos[0] - feet[0], behind.pos[2] - feet[2]) < 12 && behind.pos[1] - feet[1] < 9, 'after 3 s the camera is behind the player');
assert.equal(await F(() => document.querySelector('.compass') !== null && !document.querySelector('.open-hud').classList.contains('hidden')), true, 'the compass is up');
const calls = await F(() => window.__open.drawCalls());
console.log(`open: draw calls at the start view: ${calls} (budget ${MAX_CALLS}); ${JSON.stringify(await F(() => window.__open.info()))}`);
assert.ok(calls > 0 && calls <= MAX_CALLS, `${calls} draw calls`);
assert.match(await text('.status-bar'), /試験場\s+要石 0 \/ 1 ・ 折り鶴 0 \/ 1/, 'the status: the level, then the counts');
await look('open-start');

// ---- walk north, jump ----
let r = await sim(1, ['KeyW']);
assert.ok(feet[2] - r.feet[2] > 2, `holding W for a second moves north (z ${feet[2]} -> ${r.feet[2].toFixed(2)})`);
await sim(0.6);
const here = (await player()).feet;
r = await sim(1.2, ['Space']);
assert.ok(r.max[1] - here[1] > 1.2, `Space: the feet rise more than 1.2 m (${(r.max[1] - here[1]).toFixed(2)})`);
assert.ok(Math.abs(r.feet[1] - here[1]) < 1e-6 && r.grounded, 'and come back to the floor');

// ---- the course from p1, looking north: the drawbridge's leaf is still up, a wall over w2 ----
await stand([0, 0, -13], 0, 0.2, 1);
const course = await look('open-course');
// the brief's order of brightness, in the picture: the paving of p1 is clearly brighter than the sunlit south face of w1 that rises from it
// (both left of the avatar, out of its shadow). Linear luminance of a 5 x 5 patch; the numbers were 1.3 to 1.5 before the walls in the sun were cut.
{
  const spots = await F(([a, b]) => {
    const cam = window.__open.game.engine.camera;
    cam.updateMatrixWorld(true);
    const V = cam.position.constructor;
    const r = document.querySelector('canvas').getBoundingClientRect();
    return [a, b].map((p) => { const n = new V(p[0], p[1], p[2]).project(cam); return [r.left + (n.x * 0.5 + 0.5) * r.width, r.top + (0.5 - n.y * 0.5) * r.height]; });
  }, [[-2.5, 0, -14.5], [-2.5, 0.7, -16]]);
  const png = decodePng(course); // (the picture `look` checked, not a second one that could be a blank frame of the adaptive resize)
  const lin = (c) => { c /= 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; };
  const patch = ([x, y]) => {
    let sum = 0;
    for (let j = -2; j <= 2; j++) for (let i = -2; i <= 2; i++) {
      const o = ((Math.round(y) + j) * png.width + Math.round(x) + i) * png.channels;
      sum += 0.2126 * lin(png.data[o]) + 0.7152 * lin(png.data[o + 1]) + 0.0722 * lin(png.data[o + 2]);
    }
    return sum / 25;
  };
  const [top, wall] = [patch(spots[0]), patch(spots[1])];
  console.log(`open: paving ${top.toFixed(3)}, wall in the sun ${wall.toFixed(3)} (ratio ${(wall / top).toFixed(2)}, limit 0.75)`);
  assert.ok(top > 0.3 && wall < 0.75 * top, `a wall in the sun is darker than the paving it stands over (wall ${wall.toFixed(3)}, paving ${top.toFixed(3)})`);
}

// ---- the mouse looks round (the pointer is not locked here, so a drag turns the view) ----
const yaw0 = (await F(() => window.__open.camera())).yaw;
await page.mouse.move(640, 360);
await page.mouse.down();
await page.mouse.move(740, 360, { steps: 5 });
await page.mouse.up();
await sim(0.05);
const turned = yaw0 - (await F(() => window.__open.camera())).yaw;
assert.ok(turned > 0.2 && turned < 0.28, `a drag of 100 px to the right turns the view right by 0.24 rad (${turned.toFixed(3)})`);
assert.equal(await F(() => window.__open.player().mode), 'move', 'and a bare click starts no thread');

// ---- the drawbridge: a handle on p3, E turns it ----
const handle = await F(() => window.__open.game.level.handles.find((h) => h.id === 'h_bridge').at);
const onP3 = [2.5, -2, -35];
await stand(onP3, yawToward(onP3, handle));
assert.match(await F(() => window.__open.prompt()), /跳ね橋の把手/, 'the handle in reach is named by the prompt');
assert.equal((await F(() => window.__open.world())).states.g_bridge, 0, 'the bridge is raised');
await F(() => window.__open.press('KeyE'));
r = await sim(2.5);
assert.equal((await F(() => window.__open.world())).states.g_bridge, 1, 'E turned the drawbridge down');
assert.match(await F(() => window.__open.prompt()), /跳ね橋の把手/);
assert.ok((await F(() => window.__open.events())).some((e) => e.type === 'turnStart' && e.handle === 'h_bridge'), 'a turnStart event');
await look('open-bridge');
// a second turn the same way has nowhere to go: refused, and the prompt says so
await F(() => window.__open.press('KeyE'));
await sim(0.1);
assert.ok((await F(() => window.__open.events())).some((e) => e.type === 'refused' && e.reason === 'end'), 'a refusal at the end of the steps');
assert.match(await F(() => window.__open.prompt()), /これ以上は回せません/);
await sim(2.3);
assert.doesNotMatch(await F(() => window.__open.prompt()), /これ以上は回せません/, 'the note goes after 2.2 s');

// ---- the thread: aim the ring from the west edge of p0, swing across ----
const swingAt = [-5.5, 0, 0];
await stand(swingAt, Math.PI / 2, -0.6, 1);
assert.equal(await F(() => window.__open.aim()), 'a_swing', 'the ring is aimed');
assert.equal(await F(() => document.querySelector('.crosshair').classList.contains('on')), true, 'the crosshair marks it');
assert.match(await F(() => window.__open.prompt()), /振る/);
r = await sim(2, ['KeyW'], ['left']);
assert.ok(r.byMode.swing, 'the player swung');
assert.ok(r.byMode.swing.min[0] < -10, `crossed towards s1 while swinging (min x ${r.byMode.swing.min[0].toFixed(1)})`);
assert.ok((await F(() => window.__open.events())).some((e) => e.type === 'swingStart' && e.anchor === 'a_swing'));
// mid-swing, for the picture
await stand(swingAt, Math.PI / 2, -0.6, 1);
r = await sim(0.8, ['KeyW'], ['left']);
assert.equal(r.mode, 'swing', 'still in the swing');
await look('open-swing');

// ---- the zip: the right button pulls to the ring on the pillar and climbs onto it ----
const zipFrom = [-23, 0, -3];
const zipRing = await F(() => window.__open.game.level.anchors.find((a) => a.id === 'a_zip').at);
await stand(zipFrom, yawToward(zipFrom, zipRing), -0.45, 1);
assert.equal(await F(() => window.__open.aim()), 'a_zip', 'the ring of the pillar is aimed');
r = await sim(2, [], ['right']);
assert.ok(r.byMode.zip, 'the right button zipped');
assert.ok((await F(() => window.__open.events())).some((e) => e.type === 'zipStart' && e.anchor === 'a_zip'));
assert.ok(r.feet[1] > 8.9 && r.feet[0] < -26 && r.grounded, `and climbed onto the pillar (${r.feet.map((x) => x.toFixed(1))})`);

// ---- the overview ----
const ov = await F(() => window.__open.overview());
await bare(true);
await F(([p, l]) => window.__open.view(p, l), [ov.pos, ov.look]);
await look('open-overview');
await F(() => window.__open.view(null));
await bare(false);

// ---- looking up at a ring: the camera stays above the floor and out of the avatar ----
const up = [-5, 0, 0];
await stand(up, Math.PI / 2, -0.66, 1.5);
const cam = await F(() => window.__open.camera());
const me = (await player()).feet;
assert.equal(await F(() => window.__open.aim()), 'a_swing', 'looking up, the ring is aimed');
assert.equal(await F(() => document.querySelector('.crosshair').classList.contains('on')), true);
assert.ok(cam.pos[1] > 0.1, `the camera is above the floor (y ${cam.pos[1].toFixed(2)}; p0's top is 0)`);
assert.ok(Math.hypot(cam.pos[0] - me[0], cam.pos[2] - me[2]) > 1.5 || cam.pos[1] - me[1] > 2.2, 'and not in the avatar');
assert.ok(cam.forward[1] > 0.5, `looking up (${(Math.asin(cam.forward[1]) * 180 / Math.PI).toFixed(0)} degrees)`);
await look('open-aim-up');

// ---- the background under the level, both sides ----
await bare(true);
await F(() => window.__open.view([0, 60, 85], [0, 40, 200]));
await look('open-bg-south');
await F(() => window.__open.view([0, 60, -100], [0, 40, -220]));
await look('open-bg-north');
await F(() => window.__open.view(null));
await bare(false);

// ---- the keystone ----
const k1 = await F(() => window.__open.game.level.objectives.find((o) => o.id === 'k1').at);
await stand([k1[0], k1[1] - 1, k1[2]], 0, 0.32, 0.3);
assert.deepEqual((await F(() => window.__open.world())).collected, ['k1'], 'the keystone is collected');
assert.equal(await text('.toast.show .t1'), '要石 1 / 1', 'the toast says so');
assert.match(await text('.status-bar'), /要石 1 \/ 1/);
assert.equal(await F(() => window.__open.mode()), 'play', 'the goal is not reached by the keystone alone');
assert.deepEqual(await F(() => JSON.parse(localStorage.getItem('fold-city:open:playground')).collected), ['k1'], 'and saved');
await look('open-keystone');

// ---- the crane: the optional one, on top of the pillar ----
await stand([-28, 9, -12], 0, 0.32, 0.3);
assert.deepEqual((await F(() => window.__open.world())).collected.sort(), ['c1', 'k1']);
assert.equal(await text('.toast.show .t1'), '折り鶴 1 / 1');
assert.equal(await text('.toast.show .t2'), 'PAPER CRANE');
assert.match(await text('.status-bar'), /要石 1 \/ 1 ・ 折り鶴 1 \/ 1/);

// ---- falling: the screen goes dark, and the player is put back on the last safe floor ----
const safe = (await player()).feet;
await F(() => window.__open.teleport([40, -19.5, 0], true));
await sim(0.4);
assert.ok(Number(await F(() => document.querySelector('.fade').style.opacity || 0)) > 0.3, 'dark while the respawn is under way');
await sim(1.5);
const back2 = await player();
assert.ok(Math.hypot(back2.feet[0] - safe[0], back2.feet[2] - safe[2]) < 0.5 && Math.abs(back2.feet[1] - safe[1]) < 0.1 && back2.mode === 'move', `back on the last safe floor (${back2.feet.map((x) => x.toFixed(1))})`);
assert.deepEqual((await F(() => window.__open.events())).filter((e) => e.type === 'respawn' || e.type === 'respawned').slice(-2).map((e) => e.type === 'respawn' ? e.reason : e.type), ['fall', 'respawned']);
assert.equal(Number(await F(() => document.querySelector('.fade').style.opacity || 0)), 0, 'and the screen is back');

// ---- pause: the settings, no play data row, and the world stands still ----
await F(() => window.__open.press('Escape'));
await sim(0.05);
assert.equal(await F(() => window.__open.mode()), 'pause');
assert.equal(await text('.modal.show h2'), 'PAUSE');
assert.equal(await F(() => [...document.querySelectorAll('.modal.show .row')].some((r) => r.textContent.includes('プレイデータ'))), false, 'this area sends no play data: no switch for it');
const still = await player();
await sim(1, ['KeyW']);
assert.deepEqual((await player()).feet, still.feet, 'paused: nothing moves');
await page.click('.modal.show .btn.primary');
assert.equal(await F(() => window.__open.mode()), 'play');

// ---- the run is remembered: a reload offers to start over, with the keystone kept ----
await page.reload({ waitUntil: 'load' });
await ready();
assert.deepEqual(await buttons('.title-actions .btn'), [['歩きはじめる', true], ['はじめからやり直す', false], ['操作方法', false], ['設定', false]], 'the saved run offers a start over');
assert.deepEqual((await F(() => window.__open.world())).collected.sort(), ['c1', 'k1'], 'both are still collected');
assert.match(await text('.status-bar'), /要石 1 \/ 1 ・ 折り鶴 1 \/ 1/);

// ---- the goal: six seconds round it, then the clear screen ----
await F(() => { window.__open.start(); window.__open.halt(true); }); // (in one go: a frame between them would step the game by the clock)
const goal = await F(() => window.__open.game.level.goal.at);
await stand([goal[0], goal[1], goal[2]], 0, 0.32, 0.2);
assert.equal(await F(() => window.__open.mode()), 'ending', 'the goal starts the ending');
assert.equal(await text('.toast.show .t1'), '試験場 踏破');
assert.equal(await F(() => localStorage.getItem('fold-city:open:playground')), null, 'the saved run is cleared');
assert.equal(await F(() => localStorage.getItem('fold-city:progress')), null, 'and only an area (area3) is marked cleared');
await sim(7);
assert.equal(await F(() => window.__open.mode()), 'clear');
assert.equal(await text('.modal.show h2'), '試験場 踏破');
const rows = await F(() => [...document.querySelectorAll('.modal.show table.rows tr')].map((tr) => [...tr.children].map((c) => c.textContent)));
assert.equal(rows.length, 3, '合計, one keystone, 折り鶴');
assert.deepEqual([rows[0][0], rows[1][0], rows[2]], ['合計', '要石', ['折り鶴', '1 / 1']]);
assert.match(rows[1][1], /^\d+:\d\d\.\d$/, 'with the time it was collected');
assert.equal(await F(() => document.querySelectorAll('.modal.show textarea, .modal.show .rating').length), 0, 'no feedback form: this area sends no telemetry');
assert.deepEqual(await buttons('.modal.show .actions .btn'), [['もう一度遊ぶ', true], ['タイトルへ', false]]);
await look('open-clear');
await page.click('.modal.show .actions .btn:last-child');
await page.waitForFunction(() => !new URL(location.href).searchParams.has('stage'));
const back = new URL(page.url());
assert.deepEqual([back.searchParams.get('debug'), back.searchParams.get('q')], ['1', 'low'], 'タイトルへ keeps the other parameters, drops stage and from');

// ================= area 3, the real level: ?stage=area3 =================
await page.goto(`${BASE}?stage=area3&debug=1&q=low`, { waitUntil: 'load' });
await ready();
assert.equal(await text('.title h1'), '第三区画');
assert.equal(await text('.title .sub'), '折り畳まれた街を自由に登る');
assert.deepEqual(await buttons('.title-actions .btn'), [['歩きはじめる', true], ['操作方法', false], ['設定', false]], 'nothing saved: no start over');
await F(() => { window.__open.start(); window.__open.halt(true); });
assert.equal(await F(() => window.__open.mode()), 'play', 'Start plays the real level');
await page.waitForTimeout(1000);
await sim(5);
const a3 = await F(() => window.__open.game.level);
assert.equal(a3.id, 'area3');
assert.deepEqual([a3.objectives.filter((o) => o.kind === 'keystone').length, a3.objectives.filter((o) => o.kind === 'crane').length, a3.goal.requires], [4, 8, 4], 'four keystones, eight cranes, a gate that asks for four');
assert.match(await text('.status-bar'), /第三区画\s+要石 0 \/ 4 ・ 折り鶴 0 \/ 8/, 'the status: the area, then the counts');
assert.deepEqual((await player()).feet.map((x) => +x.toFixed(2)), [0, 10, 80], 'the player is still at the spawn once the camera has come down');
const calls3 = await F(() => window.__open.drawCalls());
await look('open-area3-start');
console.log(`open: area3 draw calls at the spawn: ${calls3} (budget ${MAX_CALLS})`);
assert.ok(calls3 > 0 && calls3 <= MAX_CALLS, `${calls3} draw calls at the spawn`);

// the spire's handle at the plaza: without the keystones it is refused as locked, and the prompt says how many are missing
const hSp = a3.handles.find((h) => h.id === 'h_sp');
const atHandle = [-9.5, 6, 10.6];
await stand(atHandle, yawToward(atHandle, hSp.at), 0.32, 0.6);
assert.match(await F(() => window.__open.prompt()), /尖塔の把手.*要石があと 4 個要る/, 'the handle in reach names what it needs');
await F(() => window.__open.press('KeyQ'));
await sim(0.1);
assert.ok((await F(() => window.__open.events())).some((e) => e.type === 'refused' && e.reason === 'locked' && e.handle === 'h_sp'), 'refused: locked');
assert.match(await F(() => window.__open.prompt()), /要石があと 4 個要る/);
assert.equal((await F(() => window.__open.world())).states.g_sp, 1, 'the first flight is still folded');
await sim(2.4);

// the four keystones, given through the game's own handling
const given = await F(() => window.__open.give(['k_nw', 'k_se', 'k_sw', 'k_ne']));
assert.deepEqual(given.sort(), ['k_ne', 'k_nw', 'k_se', 'k_sw']);
assert.equal((await F(() => window.__open.world())).keystones, 4);
assert.equal(await text('.toast.show .t1'), '要石 4 / 4');
assert.match(await text('.status-bar'), /要石 4 \/ 4 ・ 折り鶴 0 \/ 8/);
assert.deepEqual(await F(() => JSON.parse(localStorage.getItem('fold-city:open:area3')).collected.sort()), ['k_ne', 'k_nw', 'k_se', 'k_sw'], 'and saved');
// the handle is no longer refused: it lowers the flight (Q turns the one way it can go; E would be refused as the end of the steps)
const refusedBefore = (await F(() => window.__open.events())).filter((e) => e.type === 'refused').length;
await sim(0.1);
assert.match(await F(() => window.__open.prompt()), /Q.*E.*回す.*尖塔の把手/, 'the handle is offered, not locked');
await F(() => window.__open.press('KeyQ'));
await sim(2.5);
const evs = await F(() => window.__open.events());
assert.equal(evs.filter((e) => e.type === 'refused').length, refusedBefore, 'no new refusal');
assert.ok(evs.some((e) => e.type === 'turnStart' && e.handle === 'h_sp'), 'the turn started');
assert.equal((await F(() => window.__open.world())).states.g_sp, 0, 'the first flight is down');
await look('open-area3-flight');

// the crown: the goal, the ending, the clear screen with the keystones and the cranes
assert.equal(await F(() => localStorage.getItem('fold-city:progress')), null, 'the area is not cleared yet');
await stand(a3.goal.at, 0, 0.32, 0.2);
assert.equal(await F(() => window.__open.mode()), 'ending', 'the goal starts the ending');
assert.equal(await text('.toast.show .t1'), '第三区画 踏破');
assert.deepEqual(await F(() => JSON.parse(localStorage.getItem('fold-city:progress'))), { v: 1, cleared: ['area3'] }, 'the area is marked cleared');
assert.equal(await F(() => localStorage.getItem('fold-city:open:area3')), null, 'and the saved run is cleared');
const calls3c = await F(() => window.__open.drawCalls());
console.log(`open: area3 draw calls at the crown: ${calls3c} (budget ${MAX_CALLS})`);
assert.ok(calls3c > 0 && calls3c <= MAX_CALLS, `${calls3c} draw calls at the crown`);
await sim(7);
assert.equal(await F(() => window.__open.mode()), 'clear');
assert.equal(await text('.modal.show h2'), '第三区画 踏破');
const rows3 = await F(() => [...document.querySelectorAll('.modal.show table.rows tr')].map((tr) => [...tr.children].map((c) => c.textContent)));
assert.equal(rows3.length, 6, '合計, the four keystones, 折り鶴');
assert.equal(rows3[0][0], '合計');
assert.deepEqual(rows3.slice(1, 5).map((r) => r[0]).sort(), a3.objectives.filter((o) => o.kind === 'keystone').map((o) => o.label.ja).sort(), 'a row for each keystone, by its name');
for (const r of rows3.slice(1, 5)) assert.match(r[1], /^\d+:\d\d\.\d$/, 'with the time it was collected');
assert.deepEqual(rows3[5], ['折り鶴', '0 / 8'], 'and the cranes');
assert.deepEqual(await buttons('.modal.show .actions .btn'), [['最終区画へ進む', true], ['もう一度遊ぶ', false], ['タイトルへ', false]], 'the way on is the final area');
await look('open-area3-clear');

// ================= the final area: ?stage=final =================
await page.goto(`${BASE}?stage=final&debug=1&q=low`, { waitUntil: 'load' });
await ready();
assert.equal(await text('.title h1'), '最終区画');
await F(() => { window.__open.start(); window.__open.halt(true); });
await page.waitForTimeout(1000);
await sim(5);
const fin = await F(() => window.__open.game.level);
assert.equal(fin.id, 'final');
assert.deepEqual([fin.objectives.filter((o) => o.kind === 'keystone').length, fin.goal.requires], [3, 3], 'three seals, a gate that asks for three');
assert.match(await text('.status-bar'), /最終区画\s+印 0 \/ 3/, 'the seals are called 印');
const callsF = await F(() => window.__open.drawCalls());
await look('open-final-start');
console.log(`open: final draw calls at the spawn: ${callsF} (budget ${MAX_CALLS})`);
assert.ok(callsF > 0 && callsF <= MAX_CALLS, `${callsF} draw calls at the spawn`);
// the drawbridge's handle: the fold preview is shown while it is in reach
const hD = fin.handles.find((h) => h.id === 'h_d');
const atD = [-8, -60, -37];
await stand(atD, yawToward(atD, hD.at), 0.32, 0.6);
assert.match(await F(() => window.__open.prompt()), /跳ね橋の把手/, 'the drawbridge handle is offered');
await look('open-final-preview');
// the street: walked among the city's buildings, with a hook in reach
const atStreet = [-100, -96, -25];
await stand(atStreet, Math.PI / 2, 0.1, 0.8);
assert.equal((await player()).feet[1].toFixed(1), '-96.0', 'the street is a floor');
const callsS = await F(() => window.__open.drawCalls());
console.log(`open: final draw calls on the street: ${callsS} (budget ${MAX_CALLS})`);
assert.ok(callsS > 0 && callsS <= MAX_CALLS, `${callsS} draw calls on the street`);
await look('open-final-street');
// the three seals given, the crown: the ending and the clear screen, with no way on
await F(() => window.__open.give(['k_fold', 'k_thread', 'k_city']));
await stand(fin.goal.at, 0, 0.32, 0.2);
assert.equal(await F(() => window.__open.mode()), 'ending', 'the goal starts the ending');
await sim(7);
assert.equal(await text('.modal.show h2'), '最終区画 踏破');
assert.deepEqual(await buttons('.modal.show .actions .btn'), [['もう一度遊ぶ', true], ['タイトルへ', false]], 'the last area leads nowhere');

assert.deepEqual(errors, []);
await browser.close();
console.log(`e2e open: ok (${calls} draw calls at the playground's start view, ${calls3} at area 3's spawn and ${calls3c} at its crown, ${callsF} at the final area's spawn and ${callsS} on its street; pictures in ${OUT})`);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
