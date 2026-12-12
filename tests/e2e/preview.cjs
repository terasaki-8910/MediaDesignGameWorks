// E2E check of Fold Mode's preview, with real keys and mouse events in the game's own loop: the group the option moves is shown
// at the pose the fold would leave it in (the real group, not a copy; the player, the camera, the state and the walk map stay
// as they are), it returns on Escape or when another option is chosen, the squares lit on the floor are as many as the
// panel's number (and the walk maps' own count), a blocked option shows the blocked state and names what is in the way, the
// drag takes the colours of the nearest stop, and a fold that is executed plays from the pose the puzzle has. It also reads
// every option of every console of the stage in each section's diorama view.
// Needs a running build: `npm run build && npm run preview` (or set BASE_URL to a deployment).
// PREVIEW_OUT=<dir> also saves the pictures the blind-read check looks at: each section's Fold Mode with a possible fold selected,
// a blocked fold, and a drag half way (PREVIEW_ALL=1: every option, for looking at). PREVIEW_Q=high for the look of the game at its best.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { describeBackend, launch } = require('./browser.cjs');
const { blankReason, decodePng, frameStats } = require('./png.cjs');
const { loadStage } = require('./stage.cjs');

(async () => {
const BASE = process.env.BASE_URL ?? 'http://localhost:4173/';
const OUT = process.env.PREVIEW_OUT;
const QUALITY = process.env.PREVIEW_Q ?? 'low';
const S = await loadStage();
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
page.setDefaultTimeout(180000);
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.route('**/api/telemetry', (route) => route.fulfill({ status: 202, body: '{"ok":true}' }));
await page.goto(`${BASE}?debug=1&q=${QUALITY}`, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.__fold, null, { timeout: 60000 });
await page.waitForFunction(() => { const b = document.querySelector('.btn.primary'); return !!b && !b.disabled; }, null, { timeout: 120000 });
console.log(`preview: ${await describeBackend(browser, page)}`);
const F = (fn, ...a) => page.evaluate(fn, ...a);
const mode = () => F(() => window.__fold.mode());
const info = () => F(() => window.__fold.preview());
const panel = () => F(() => document.querySelector('.panel.show')?.textContent ?? '');
const near = (a, b, eps, what) => assert.ok(Math.abs(a - b) <= eps, `${what}: ${a} is not within ${eps} of ${b}`);

// what the page can tell about the poses: how far the group's modules are from where the puzzle (or a fold's end) puts them
await F(() => {
  const g = window.__fold.game;
  const w = g.world;
  const V = w.root.position.constructor;
  const Q = w.root.quaternion.constructor;
  const M4 = w.root.matrix.constructor;
  window.__pv = {
    /** The largest distance (metres) and rotation error (1 - |dot|) between the group's modules in the world and the pose `state` gives them. */
    poseError(group, state) {
      w.root.updateMatrixWorld(true);
      let pos = 0;
      let rot = 0;
      for (const m of g.cs.modules) {
        if (m.group !== group) continue;
        const T = g.cs.moduleTransform(m, state);
        const node = w.root.getObjectByName(m.id);
        const p = node.getWorldPosition(new V());
        const q = node.getWorldQuaternion(new Q());
        pos = Math.max(pos, Math.hypot(p.x - T.t[0], p.y - T.t[1], p.z - T.t[2]));
        const R = T.R;
        const want = new Q().setFromRotationMatrix(new M4().set(R[0], R[1], R[2], 0, R[3], R[4], R[5], 0, R[6], R[7], R[8], 0, 0, 0, 0, 1));
        rot = Math.max(rot, 1 - Math.abs(want.dot(q)));
      }
      return { pos, rot };
    },
    /** The option on view: its group, its blockers, and the state it leads to. */
    on() {
      const f = g.fold;
      const o = f.options[f.index];
      return { console: f.console, index: f.index, count: f.options.length, group: o.action.group, blockedBy: [...o.blockedBy], target: g.cs.apply(g.state, o.action) };
    },
    /** How many tiles join the region of the console's cell when the option is done, by the walk map's own regions. */
    gained(target) {
      const f = g.fold;
      const cell = g.cs.consoles.get(f.console).at.join(',');
      const region = (s) => { const wm = g.cs.walkMap(s); const r = wm.region.get(cell); return new Set([...wm.region].filter(([, v]) => v === r).map(([k]) => k)); };
      const now = region(g.state);
      return [...region(target)].filter((k) => !now.has(k)).length;
    },
    /**
     * What the preview left behind once it is over: meshes of the game (not the preview's own skins and marks) that wear one of the
     * preview's materials (the kit's materials are never touched), skins still shown, and marks still hanging in the world.
     */
    leftover() {
      let wearing = 0;
      let shown = 0;
      const walk = (o) => {
        if (o.name.startsWith('preview-')) { if (o.visible && o.name.startsWith('preview-skin')) shown++; return; }
        if (o.isMesh) for (const m of [o.material].flat()) if (m.name.startsWith('preview-')) wearing++;
        o.children.forEach(walk);
      };
      walk(w.root);
      return { wearing, shown, marks: w.previewRoot.children.length };
    },
    camera: () => g.engine.camera.position.toArray(),
    player: () => [g.player.pos.x, g.player.pos.y, g.player.pos.z, g.player.cell],
    /** Record the preview's ease (its progress at every step) from now on. */
    record() {
      window.__pv.ks = [];
      if (window.__pv.hooked) return;
      window.__pv.hooked = true;
      const update = w.update.bind(w);
      w.update = (dt) => { update(dt); const p = w.previewInfo(); if (p) window.__pv.ks.push(p.k); };
    },
  };
});

let shotNo = 0;
const take = async (name, always = false) => {
  const buf = await page.screenshot();
  if (OUT && (always || process.env.PREVIEW_ALL)) {
    fs.mkdirSync(OUT, { recursive: true });
    fs.writeFileSync(path.join(OUT, `${name}.png`), buf);
  }
  assert.equal(blankReason(frameStats(decodePng(buf))), null, `${name} is not a blank frame`);
  shotNo++;
};

/** Wait (polling, not sleeping) until `pred` holds. */
const until = async (pred, what, ms = 60000) => {
  const t0 = Date.now();
  while (!(await pred())) {
    if (Date.now() - t0 > ms) assert.fail(`timed out waiting for: ${what}`);
    await page.waitForTimeout(40);
  }
};
const arrived = () => page.waitForFunction(() => window.__fold.game.rig.arrived === true, null, { timeout: 120000, polling: 100 });
/** The preview has come to the option's pose and its colours are whole. */
const settled = () => until(async () => { const p = await info(); return !!p && p.k === 1 && p.show >= 0.999 && !p.closing && !p.held; }, 'the preview to settle');
const gone = () => until(async () => (await info()) === null, 'the preview to end');

/** Section `index` in `state` (a player walks into it), the player at the console, Fold Mode opened with the E key. */
const openAt = async (index, state, consoleId) => {
  await F(([i, s, c]) => {
    window.__fold.scene(i, s);
    window.__fold.teleport(window.__fold.game.cs.consoles.get(c).at);
    window.__fold.simulate(0.2);
  }, [index, state, consoleId]);
  await page.keyboard.press('KeyE');
  await page.waitForFunction(() => window.__fold.mode() === 'fold', null, { polling: 50 });
  await arrived();
};
const closeFold = async () => {
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => window.__fold.mode() === 'play', null, { polling: 50 });
};

await F(() => window.__fold.start());
await page.waitForTimeout(300);
await F(() => window.__fold.simulate(4)); // (the establishing view is over)

// the stage's first state where something is blocked (the street, with the tower's arms in the way)
const blocked = await F(() => {
  const g = window.__fold.game;
  const cs = g.cs;
  for (const [index, sec] of cs.stage.sections.entries()) {
    let states = [{ ...cs.initialState() }];
    for (const id of sec.groups) {
      const gr = cs.groups.get(id);
      const n = gr.kind === 'states' ? gr.states.length : 24;
      states = states.flatMap((st) => Array.from({ length: n }, (_, k) => ({ ...st, [id]: k })));
    }
    for (const st of states) for (const c of sec.consoles) if (cs.consoleActions(c, st).some((o) => o.blockedBy.length)) return { index, state: st, console: c };
  }
  return null;
});
assert.ok(blocked, 'the stage has a blocked option somewhere');

/** Captures for the blind-read check: the section's first free option of its first console that opens tiles, the blocked fold, the drag. */
const wanted = new Set(['0:c0:0', '1:c_roll:0', '2:c_t1:0', `${blocked.index}:${blocked.console}:blocked`]);

let checked = 0;
let blockedSeen = 0;
let litTotal = 0;
const variants = [];
for (const [index, sec] of S.sections.entries()) {
  variants.push([index, S.sections[index].start, sec.consoles, '']);
  if (index === blocked.index) variants.push([index, blocked.state, [blocked.console], '-blocked']);
}
for (const [index, start, consoles, tag] of variants) {
  for (const id of consoles) {
    await openAt(index, start, id);
    const count = (await F(() => window.__pv.on())).count;
    await F(() => { window.__pv.wm = window.__fold.game.cs.walkMap(window.__fold.game.state); });
    const at0 = { camera: await F(() => window.__pv.camera()), player: await F(() => window.__pv.player()) };
    const stateBefore = await F(() => ({ ...window.__fold.game.state }));
    for (let k = 0; k < count; k++) {
      if (k > 0) {
        await page.keyboard.press('KeyD');
        await page.waitForFunction((n) => new RegExp(`${n + 1} / `).test(document.querySelector('.panel.show')?.textContent ?? ''), k, { polling: 50 });
      }
      await settled();
      const on = await F(() => window.__pv.on());
      const p = await info();
      const what = `section ${index + 1}, ${id} option ${k + 1} of ${count}${tag}`;
      assert.equal(on.index, k);
      assert.equal(p.group, on.group, `${what}: the preview is on the group the option moves`);

      // 1. the real group stands in the pose the fold leaves it in (and the puzzle has not changed)
      const err = await F(([g, s]) => window.__pv.poseError(g, s), [on.group, on.target]);
      assert.ok(err.pos < 1e-3 && err.rot < 1e-9, `${what}: the group's modules are at the pose the fold ends in (off by ${err.pos.toExponential(1)} m, ${err.rot.toExponential(1)})`);
      const q = p.quaternion;
      const e = p.exact;
      assert.ok(1 - Math.abs(q[0] * e[0] + q[1] * e[1] + q[2] * e[2] + q[3] * e[3]) < 1e-9, `${what}: and its pivot has the option's own pose`);
      assert.deepEqual(await F(() => ({ ...window.__fold.game.state })), stateBefore, `${what}: the puzzle's state has not changed`);
      assert.deepEqual(await F(() => window.__pv.player()), at0.player, `${what}: the player has not moved`);
      assert.deepEqual(await F(() => window.__pv.camera()).then((c) => c.map((x, i) => Math.abs(x - at0.camera[i]) < 1e-3)), [true, true, true], `${what}: the camera has not moved`);
      assert.equal(await F(() => window.__fold.game.cs.walkMap(window.__fold.game.state) === window.__pv.wm), true, `${what}: and the walk map is the one the player walks by`);

      // 2. the colours say whether it can be done, and what is in the way
      const text = await panel();
      if (on.blockedBy.length) {
        blockedSeen++;
        assert.ok(p.blocked && p.skin === 'blocked', `${what}: a blocked option wears the blocked skin`);
        assert.deepEqual([...p.blockers].sort(), [...on.blockedBy].sort(), `${what}: and marks the piece that is in the way, the pieces consoleActions names`);
        assert.ok(/干渉しています/.test(text), `${what}: the panel says it is in the way`);
        assert.equal(p.squares, 0, `${what}: and no floor is lit`);
        assert.ok(p.parts.includes('preview-blocker') && p.parts.includes('preview-rim') && p.parts.includes('preview-outline'), `${what}: the blocker, the rim and the outline are laid`);
      } else {
        assert.ok(!p.blocked && p.skin === 'ok' && p.blockers.length === 0, `${what}: a free option wears the cyan skin`);
        assert.ok(!/干渉/.test(text));
        // 3. the squares on the floor are the panel's number, and the walk maps' own count
        const m = text.match(/新しく行ける場所\s*(\d+)\s*マス/);
        const shown = m ? Number(m[1]) : 0;
        if (!m) assert.ok(/行ける場所は増えません/.test(text), `${what}: the panel says nothing opens`);
        const truth = await F((t) => window.__pv.gained(t), on.target);
        assert.equal(shown, truth, `${what}: the panel's number is what the walk maps give`);
        assert.equal(p.lit, shown, `${what}: ${p.lit} tiles lit, the panel says ${shown}`);
        assert.equal(p.squares, shown, `${what}: and that many squares are laid (${p.squares})`);
        litTotal += shown;
        // ... each seen in the picture, or pointed to from the edge
        const marks = await F(() => window.__fold.edgeMarks());
        assert.equal(marks.lit, shown);
        assert.equal(marks.seen + marks.marks.reduce((s, x) => s + x.n, 0), shown, `${what}: every lit tile is in the picture or in a mark`);
        assert.equal(marks.marks.length, 0, `${what}: none is under the panel or off the window in the diorama view of this size (${JSON.stringify(marks.marks)})`);
        assert.equal(await F(() => document.querySelectorAll('.edge-mark').length), 0, `${what}: no marks on screen`);
      }
      assert.ok(p.parts.includes('preview-rim') && p.parts.includes('preview-outline'), `${what}: the rim and the outline of where it stands now are laid`);
      // 5. the captions say which is which: 実行後の位置 where it will be, 今の位置 at the outline (none for a cube that turns about its own middle)
      const caps = await F(() => [...document.querySelectorAll('.pose-caption')].map((e) => ({ text: e.textContent, blocked: e.classList.contains('blocked') })));
      assert.equal(caps.filter((c) => c.text === '実行後の位置').length, 1, `${what}: one caption where it will be (${JSON.stringify(caps)})`);
      assert.equal(caps.filter((c) => c.text === '今の位置').length, on.group === 'g_cube' ? 0 : caps.filter((c) => c.text === '今の位置').length, `${what}: the cube has no caption for where it is now`);
      if (on.group === 'g_b0' || on.group === 'g_b1') assert.equal(caps.filter((c) => c.text === '今の位置').length, 1, `${what}: a bridge that turns has both captions`);
      assert.equal(caps.some((c) => c.text === '実行後の位置' && c.blocked), on.blockedBy.length > 0, `${what}: the caption is in the blocked colour when it is blocked`);
      checked++;
      const key = `${index}:${id}:${k}`;
      if (wanted.has(key) && !on.blockedBy.length) {
        wanted.delete(key);
        await take(`preview-s${index + 1}-${id}-option${k + 1}`, true);
      } else if (wanted.has(`${index}:${id}:blocked`) && on.blockedBy.length) {
        wanted.delete(`${index}:${id}:blocked`);
        await take(`preview-s${index + 1}-${id}-blocked`, true);
      } else await take(`preview-s${index + 1}-${id}-option${k + 1}${tag}`);
    }

    // 4. Escape: the group goes back to the pose the puzzle has it in, and nothing was left behind
    await page.keyboard.press('Escape');
    await until(async () => (await mode()) === 'play', 'Fold Mode to close');
    await gone();
    assert.equal(await F(() => window.__fold.game.fold === null), true, 'Fold Mode is closed');
    assert.equal(await F(() => document.querySelectorAll('.pose-caption, .edge-mark').length), 0, 'and its captions and marks are gone');
    assert.deepEqual(await F(() => window.__pv.leftover()), { wearing: 0, shown: 0, marks: 0 }, `section ${index + 1}, ${id}: the kit's meshes wear their own materials again, and no skin or mark is left`);
    for (const grp of await F(() => window.__fold.game.cs.stage.groups.map((x) => x.id))) {
      const err = await F(([gr, s]) => window.__pv.poseError(gr, s), [grp, await F(() => ({ ...window.__fold.game.state }))]);
      assert.ok(err.pos < 1e-3 && err.rot < 1e-9, `after Escape every group is where the puzzle has it (${grp}: ${err.pos.toExponential(1)} m)`);
    }
    assert.deepEqual(await F(() => ({ ...window.__fold.game.state })), stateBefore, `section ${index + 1}, ${id}: and the state is as it was`);
    assert.deepEqual(await F(() => window.__pv.player()), at0.player, 'and the player where they were');
  }
}
assert.deepEqual([...wanted], [], 'every picture asked for was taken');
assert.ok(blockedSeen >= 1, 'a blocked option was looked at');
console.log(`  ${checked} options in ${variants.length} console sets: the group at the pose the fold ends in, ${litTotal} tiles lit as many as the panels said, ${blockedSeen} blocked option(s) shown blocked`);

// ---- the ease: the group comes to its pose over a short time (not at a jump), and at once with reduceMotion ----
await openAt(0, S.sections[0].start, 'c0');
await closeFold();
await gone();
await F(() => window.__pv.record());
await page.keyboard.press('KeyE');
await page.waitForFunction(() => window.__fold.mode() === 'fold', null, { polling: 50 });
await settled();
let ks = await F(() => window.__pv.ks);
assert.ok(ks.length > 3 && ks.some((x) => x < 1) && ks.every((x, i) => i === 0 || x >= ks[i - 1]), `the group is eased in (${ks.length} steps, from ${ks[0].toFixed(2)})`);
assert.equal(ks.at(-1), 1);
const eased = ks.filter((x) => x < 1).length;
await closeFold();
await gone();
await F(() => { const g = window.__fold.game; g.settings = { ...g.settings, reduceMotion: true }; });
await F(() => window.__pv.record());
await page.keyboard.press('KeyE');
await page.waitForFunction(() => window.__fold.mode() === 'fold', null, { polling: 50 });
await settled();
ks = await F(() => window.__pv.ks);
assert.ok(ks.length > 0 && ks.every((x) => x === 1), `with reduceMotion the group snaps to its pose (${JSON.stringify(ks)})`);
await closeFold();
await gone();
assert.ok(await F(() => { const w = window.__fold.game.world; return w.pivots.get('g_b0').quaternion.angleTo(w.groupQuaternion('g_b0', window.__fold.game.state)) < 1e-9; }), 'and snaps back');
await F(() => { const g = window.__fold.game; g.settings = { ...g.settings, reduceMotion: false }; });
console.log(`  the ease takes ${eased} steps (of at most 1/60 s); with reduceMotion none`);

// ---- choosing another option moves the group on to that one's pose (the cube has three) ----
await openAt(1, S.sections[1].start, 'c_roll');
await settled();
const first = (await info()).target;
await page.keyboard.press('KeyD');
await until(async () => (await info()).target !== first, 'the next option to come up');
await settled();
const second = await info();
assert.notEqual(second.target, first, 'the second option has its own pose');
assert.ok(second.parts.includes('preview-rim'));
await page.keyboard.press('KeyA');
await until(async () => (await info()).target === first, 'the first option to come back');
await settled();
await closeFold();
await gone();

// ---- a group the player stands on is shown at its pose all the same: the player stays where they are ----
await F(([i, s]) => { window.__fold.scene(i, s); window.__fold.simulate(0.2); }, [0, S.sections[0].start]);
const bridgeCell = await F(() => { const g = window.__fold.game; const m = g.cs.modules.find((x) => x.id === 'm_bridge1'); return m.at; });
await F((c) => { window.__fold.teleport(c); window.__fold.simulate(0.2); }, bridgeCell);
const standing = await F(() => window.__pv.player());
await F(() => window.__fold.openFold('c1'));
await arrived();
await settled();
assert.equal((await info()).group, 'g_b1');
assert.deepEqual(await F(() => window.__pv.player()), standing, 'the player on the bridge does not move while the bridge is previewed');
await closeFold();
await gone();

// ---- E carries the fold out from the pose the puzzle has, with the fold's own curve; the preview is gone ----
await openAt(0, S.sections[0].start, 'c0');
await settled();
const folded = await F(() => { const w = window.__fold.game.world; return JSON.stringify(window.__pv.on().target); });
await page.keyboard.press('KeyE');
await page.waitForFunction(() => window.__fold.mode() === 'anim', null, { polling: 20 });
const during = await F(() => { const w = window.__fold.game.world; const a = w.anim; return { lead: !!a.lead, settle: a.settle, preview: w.previewInfo(), from: a.from, angle: a.angle }; });
assert.ok(during.lead && !during.settle && during.preview === null && during.from === 0, 'the fold plays from the pose the puzzle has (it comes back to it first), and the preview is gone');
await page.waitForFunction(() => window.__fold.mode() === 'play', null, { timeout: 120000, polling: 100 });
assert.equal(await F(() => JSON.stringify(window.__fold.game.state)), folded, 'and the puzzle has the state the preview showed');
const done = await F(() => window.__pv.poseError('g_b0', window.__fold.game.state));
assert.ok(done.pos < 1e-3 && done.rot < 1e-9, 'with the group at the pose the preview showed');

// ---- the drag: the group follows the hand, the colours and the squares are those of the stop that is nearest ----
await openAt(0, S.sections[0].start, 'c0');
await settled();
const rim = (deg) => F((d) => window.__fold.grabPoint('handle', d), deg);
let at = await rim(0);
await page.mouse.move(at.x, at.y);
await page.mouse.down();
for (let i = 1; i <= 9; i++) { at = await rim(-6 * i); await page.mouse.move(at.x, at.y); } // (-54 degrees: nearest the quarter turn)
await until(async () => { const p = await info(); return p && p.held && !p.closing && p.show > 0.99; }, 'the preview to follow the hand');
let p = await info();
const target = await F(() => window.__pv.on().target);
assert.equal(p.skin, 'ok');
assert.equal(p.squares, await F((t) => window.__pv.gained(t), target), 'the squares of the nearest stop are laid while the hand holds the group');
near((await F(() => window.__fold.foldView())).turn, -54, 1.5, 'the group follows the hand, not the previewed pose');
await take('preview-drag-half', true);
for (let i = 8; i >= 0; i--) { at = await rim(-6 * i); await page.mouse.move(at.x, at.y); } // back to the start: nothing is nearest
await until(async () => { const q = await info(); return q && q.closing; }, 'the colours to go while the hand is near the start');
await page.mouse.up();
await until(async () => { const q = await info(); return q && !q.held && !q.closing && q.k === 1 && q.show > 0.999; }, 'the preview to come back once the group is home');
assert.equal(await F(() => window.__fold.game.world.dragging), false);
await closeFold();
await gone();

// ---- a blocked option in a drag wears the blocked skin ----
await openAt(blocked.index, blocked.state, blocked.console);
await settled();
{
  const view = await F(() => window.__fold.foldView());
  const bad = view.blocked.indexOf(true);
  const stop = view.angles[bad];
  let a0 = await F((d) => window.__fold.grabPoint('handle', d), 0);
  await page.mouse.move(a0.x, a0.y);
  await page.mouse.down();
  const n = Math.ceil(Math.abs(stop * 0.9) / 6);
  for (let i = 1; i <= n; i++) { a0 = await F((d) => window.__fold.grabPoint('handle', d), (stop * 0.9 * i) / n); await page.mouse.move(a0.x, a0.y); }
  await until(async () => { const q = await info(); return q && q.held && q.blocked && !q.closing && q.show > 0.99; }, 'the blocked skin while the hand holds the group towards a blocked stop');
  const q = await info();
  assert.equal(q.skin, 'blocked');
  assert.deepEqual(q.blockers, await F(() => window.__pv.on().blockedBy));
  await page.mouse.up();
  await until(async () => { const r = await info(); return r && !r.held && r.k === 1 && r.blocked; }, 'the blocked option to be shown again once the group has gone back');
  assert.ok(/干渉しています/.test(await panel()));
  await closeFold();
  await gone();
}

// ---- a red preview in the sections that never block (the hook forces it): the hatch and the red are drawn; for looking at ----
if (OUT) {
  for (const [index, id, label] of [[0, 'c0', 's1'], [1, 'c_roll', 's2']]) {
    await openAt(index, S.sections[index].start, id);
    await settled();
    const by = index === 0 ? ['m_link'] : ['m_bal_n'];
    assert.ok(await F((b) => window.__fold.blockPreview(b), by));
    await settled();
    assert.equal((await info()).skin, 'blocked');
    await take(`preview-${label}-forced-blocked`, true);
    await closeFold();
    await gone();
  }
}

// ---- a narrow window: the tiles that cannot be seen are pointed to from the edge, and the panel's number is the sum ----
await page.setViewportSize({ width: 360, height: 640 });
let pointedTo = 0;
// (the cube rolled once: its next folds join the walkway beyond the section's exit, which a window this narrow does not frame)
const cubeRolled = { ...S.sections[1].start, g_cube: 1 };
for (const [index, id, state] of [[1, 'c_roll', cubeRolled], [1, 'c_yaw', cubeRolled], [1, 'c_roll', S.sections[1].start], [2, 'c_t1', S.sections[2].start], [0, 'c0', S.sections[0].start]]) {
  await openAt(index, state, id);
  const count = (await F(() => window.__pv.on())).count;
  for (let k = 0; k < count; k++) {
    if (k > 0) {
      await page.keyboard.press('KeyD');
      await page.waitForFunction((n) => new RegExp(`${n + 1} / `).test(document.querySelector('.panel.show')?.textContent ?? ''), k, { polling: 50 });
    }
    await settled();
    const m = await F(() => window.__fold.edgeMarks());
    assert.equal(m.seen + m.marks.reduce((s, x) => s + x.n, 0), m.lit, `narrow window, ${id} option ${k + 1}: the picture and the marks add up to the ${m.lit} lit tiles`);
    const dom = await F(() => [...document.querySelectorAll('.edge-mark')].map((el) => { const r = el.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom, el.textContent]; }));
    assert.equal(dom.length, m.marks.length, `${id} option ${k + 1}: a mark on screen for each`);
    const panelBox = await F(() => { const r = document.querySelector('.panel.show').getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom]; });
    for (const [x0, y0, x1, y1, t] of dom) {
      assert.ok(x0 >= -1 && y0 >= -1 && x1 <= 361 && y1 <= 641, `${id} option ${k + 1}: the mark ${t} is inside the window`);
      assert.ok(!(x1 > panelBox[0] && x0 < panelBox[2] && y1 > panelBox[1] && y0 < panelBox[3]), `${id} option ${k + 1}: and does not stand on the panel`);
    }
    pointedTo += m.marks.reduce((s, x) => s + x.n, 0);
    if (OUT && process.env.PREVIEW_ALL) await take(`preview-narrow-${id}-option${k + 1}`);
  }
  await closeFold();
  await gone();
}
assert.ok(pointedTo > 0, 'a narrow window has tiles that are pointed to');
console.log(`  narrow window: ${pointedTo} lit tiles off the picture are pointed to by edge markers`);
await page.setViewportSize({ width: 1280, height: 720 });

await F(() => window.dispatchEvent(new Event('pagehide')));
await browser.close();
assert.deepEqual(errors, []);
console.log('e2e preview: ok (the real group at the pose of each option, the squares as many as the panel says, blocked in red, the drag, Escape and E)');
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
