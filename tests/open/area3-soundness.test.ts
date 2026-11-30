// Random input against the real controller on the map of area 3: no NaN, no sinking into boxes, no getting stuck, no exceptions.
// The same assertions as tests/open/soundness.test.ts (see area3-helpers.ts), from the four starts of the spec (the spawn, the hub, the NW
// yard, the first SE roof) and two more by handles, two seeds each, 60 s each.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { area3 } from '../../src/open/levels/area3.ts';
import type { V3 } from '../../src/open/types.ts';
import { soundnessRun } from './area3-helpers.ts';

const starts: [string, V3 | null][] = [
  ['the spawn', null],
  ['the hub', [12, 6, 14]],
  ["NW's yard", [-50, 6, -46.5]], // by the drawbridge handle
  ["SE's first roof", [43, 8, 52]], // by roof 2's wall, so it mantles
  // two more starts, by handles that turn either way (the drawbridge has two states, so half of its presses are refused at an end)
  ['the turntable landing', [-67, 6, -41.6]],
  ['the tower ledge L1', [-91.8, 12, -45.5]],
];

const total = { respawns: 0, probes: 0, runs: 0, events: {} as Record<string, number> };

for (const [name, at] of starts)
  for (const seed of [1, 2])
    test(`soundness: seed ${seed}, 60 s of random input from ${name}`, (t) => {
      // (the seed base 7 is a re-roll: the runs pick rings at random, so adding rings changes them, and the coverage test below needs a mantle among them)
      const r = soundnessRun(area3, seed * 1000 + 7 + starts.findIndex((s) => s[0] === name), at, 60, `${name} seed ${seed}`);
      t.diagnostic(`${name} seed ${seed}: ${r.frames} frames, ${r.respawns} respawns, ${r.probes} not-stuck probes, modes ${JSON.stringify(r.modes)}, events ${JSON.stringify(r.events)}${r.refusals.length ? `, refused ${r.refusals.join(' ')}` : ''}`);
      assert.ok(r.probes >= 1, 'at least one stuck probe ran');
      total.respawns += r.respawns;
      total.probes += r.probes;
      total.runs++;
      for (const [k, v] of Object.entries(r.events)) total.events[k] = (total.events[k] ?? 0) + v;
    });

test('soundness: the random input exercised turns, mantles, swings and zips on this map', (t) => {
  t.diagnostic(`${total.runs} runs of 60 s: ${total.respawns} respawns, ${total.probes} probes, events ${JSON.stringify(total.events)}`);
  assert.equal(total.runs, starts.length * 2, 'the runs above ran first');
  assert.ok((total.events.turnStart ?? 0) > 0 && (total.events.mantle ?? 0) > 0 && (total.events.swingStart ?? 0) > 0 && (total.events.zipStart ?? 0) > 0, `the random input exercised turns, mantles, swings and zips: ${JSON.stringify(total.events)}`);
});
