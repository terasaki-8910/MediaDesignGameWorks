// Two full games of area 3: a bot drives the real controller from the spawn through all four quarters, takes the four keystones, turns the spire's first
// flight down and climbs the helix to the goal on the crown. The routes are the parts' own (area3-routes.ts, area3-routes-quarters.ts) with legs that come back
// down to the plaza from each keystone (tools/open/area3-routes-full.ts): walking, dropping, and a jump onto a lower level; a respawn would fail the run.
//   A: SW, SE, NE, NW, then the spire;   B: NW, NE, SE, SW, then the spire.
// The whole level is one world: the folds stay as a quarter left them and the clocks run on, and every wait is for the clock of that moment. The two games
// take the same time to the end because the last wait, for the spire's sliding block, puts both on the same beat of its 4 s cycle.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { runRoute, type RouteResult, type RouteStep } from '../../src/open/bot.ts';
import { area3 } from '../../src/open/levels/area3.ts';
import { GAME_ORDER, fullGameA, fullGameB, trackGame, type Place } from '../../tools/open/area3-routes-full.ts';

const count = (events: { type: string }[], type: string): number => events.filter((e) => e.type === type).length;

function play(steps: RouteStep[]): { r: RouteResult; order: string[]; maxIn: Record<Place, number> } {
  const tr = trackGame();
  const r = runRoute(area3, steps, { maxSeconds: 1500, observe: tr.observe });
  return { r, order: tr.order(r.events), maxIn: tr.maxIn };
}

for (const [name, steps, order] of [
  ['A', fullGameA, GAME_ORDER.A],
  ['B', fullGameB, GAME_ORDER.B],
] as const)
  test(`full game ${name}: ${order.map((k) => k.slice(2).toUpperCase()).join(', ')}, then the spire: four keystones, the helix, the goal on the crown, no respawn`, (t) => {
    const { r, order: got, maxIn } = play(steps());
    assert.equal(r.ok, true, r.reason);
    assert.deepEqual(got, [...order], 'the keystones in the order of the game');
    assert.deepEqual([...r.collected].filter((id) => id.startsWith('k_')).sort(), ['k_ne', 'k_nw', 'k_se', 'k_sw']);
    assert.equal(r.world.keystones, 4);
    assert.equal(r.world.goalReached, true, 'the goal on the crown');
    assert.equal(count(r.events, 'goal'), 1);
    assert.equal(count(r.events, 'respawn'), 0, 'every way down was honest: walking, dropping, a jump');
    assert.equal(r.world.groupIndex('g_sp'), 0, "the spire's first flight was turned down");
    // the heights
    assert.ok(r.maxY >= 85 - 1e-9, `maxY ${r.maxY}`);
    assert.ok(r.minY >= -1e-9 && r.minY <= 0.01, `minY ${r.minY}: the lowest floors are the folded street and the workshop floor`);
    const above = (['SW', 'SE', 'NW', 'NE'] as const).filter((q) => maxIn[q] > 30);
    assert.ok(above.length >= 3, `above 30 m in ${above.length} quarters: ${JSON.stringify(maxIn)}`);
    assert.ok(maxIn.spire >= 85 - 1e-9, 'and the helix reaches the crown');
    // every fold of the whole level was used once, or as often as its part's route uses it
    const folds = r.events.filter((e) => e.type === 'turnStart').map((e) => (e.type === 'turnStart' ? e.group : ''));
    const by = (g: string): number => folds.filter((x) => x === g).length;
    assert.deepEqual(['g_d', 'g_t', 'g_s', 'g_a', 'g_r1', 'g_sp'].map(by), [1, 2, 1, 1, 1, 1], 'D, T twice, S, A, the slab and the spire flight');
    // the thread: the avenue's swing, the spire's two swings, and five zip-mantles (the dome, the drum, the two of the folded street, the crown)
    assert.deepEqual(r.events.flatMap((e) => (e.type === 'swingStart' ? [e.anchor] : [])).sort(), ['a_lamp', 'a_sp1', 'a_sp2']);
    assert.deepEqual(r.events.flatMap((e) => (e.type === 'zipEnd' ? [`${e.anchor}:${e.how}`] : [])).sort(), ['a_crown:mantle', 'a_dome:mantle', 'a_drum:mantle', 'a_ne1:mantle', 'a_ne2:mantle']);
    t.diagnostic(
      `game ${name}: ${r.seconds.toFixed(1)} s (${Math.floor(r.seconds / 60)}:${String(Math.round(r.seconds % 60)).padStart(2, '0')}), minY ${r.minY.toFixed(2)}, maxY ${r.maxY.toFixed(2)}, keystones ${got.join(' > ')}; ` +
        `highest feet by place: ${(['SW', 'SE', 'NW', 'NE', 'spire'] as const).map((q) => `${q} ${maxIn[q].toFixed(1)}`).join(', ')}; ${count(r.events, 'mantle')} mantles, ${count(r.events, 'jump')} jumps, ${folds.length} folds`,
    );
  });

test('the two games are two orders: B is A turned round, so no keystone is taken in the same place in both', () => {
  assert.deepEqual([...GAME_ORDER.A].reverse(), [...GAME_ORDER.B]);
  GAME_ORDER.A.forEach((k, i) => assert.notEqual(k === GAME_ORDER.B[i], true, `${k} is taken at the same place of the order in both games`));
});
