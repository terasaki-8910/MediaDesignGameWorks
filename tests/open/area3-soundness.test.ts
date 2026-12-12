// Random input against the real controller on the whole of area 3: no NaN, no sinking into boxes, no getting stuck, no exceptions.
// The same assertions as tests/open/soundness.test.ts (see area3-helpers.ts), from the six starts of the integration (the spawn, the hub, one in each of SW, SE
// and NE, one on the helix with the four keystones in hand) and a seventh in NW's yard (by the drawbridge handle, so that the folds are turned), two seeds
// each, 60 s each. The seeds are fixed: seed * 1000 + 7 + the index of the start. The runs pick rings, handles and directions at random, so a change of the level
// changes them; the coverage test below needs turns, mantles, swings and zips among them, and the base 7 is the one that gave them on this level (the
// first half of the level needed 7 as well; nothing else was re-rolled here).
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { area3, spireHeights } from '../../src/open/levels/area3.ts';
import type { V3 } from '../../src/open/types.ts';
import { soundnessRun } from './area3-helpers.ts';
import { spirePoint } from '../../tools/open/area3-routes.ts';

interface Start {
  name: string;
  at: V3 | null;
  keystones?: number;
}

const starts: Start[] = [
  { name: 'the spawn', at: null },
  { name: 'the hub', at: [12, 6, 14] },
  { name: "SW's bank, by the sliders and the canal ring", at: [-50, 2, 28] },
  { name: "SE's first roof, by roof 2's wall", at: [43, 8, 52] },
  { name: "NE's ledge a2, by a3 and the first zip ring", at: [57.4, 11.6, -87.2] },
  { name: 'the helix, the first swing corner (side 6, 28.5 m), four keystones in hand', at: spirePoint(2, -6.5, 6.5, spireHeights()[5]), keystones: 4 },
  { name: "NW's yard, by the drawbridge handle", at: [-50, 6, -46.5] },
];

const total = { respawns: 0, probes: 0, runs: 0, events: {} as Record<string, number> };

starts.forEach((s, index) => {
  for (const seed of [1, 2])
    test(`soundness: seed ${seed}, 60 s of random input from ${s.name}`, (t) => {
      const r = soundnessRun(area3, seed * 1000 + 7 + index, s.at, 60, `${s.name} seed ${seed}`, s.keystones ? { keystones: s.keystones } : {});
      t.diagnostic(`${s.name} seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} not-stuck probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}${r.refusals.length ? `, refused ${r.refusals.join(' ')}` : ''}`);
      assert.ok(r.probes >= 1, 'at least one stuck probe ran');
      total.respawns += r.respawns;
      total.probes += r.probes;
      total.runs++;
      for (const [k, v] of Object.entries(r.events)) total.events[k] = (total.events[k] ?? 0) + v;
    });
});

test('soundness: the random input exercised turns, mantles, swings and zips on this map', (t) => {
  t.diagnostic(`${total.runs} runs of 60 s: ${total.respawns} respawns, ${total.probes} probes, events ${JSON.stringify(total.events)}`);
  assert.equal(total.runs, starts.length * 2, 'the runs above ran first');
  assert.ok((total.events.turnStart ?? 0) > 0 && (total.events.mantle ?? 0) > 0 && (total.events.swingStart ?? 0) > 0 && (total.events.zipStart ?? 0) > 0, `the random input exercised turns, mantles, swings and zips: ${JSON.stringify(total.events)}`);
});
