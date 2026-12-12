// Area 3 with its parts side by side: the rings of one part against the gates of the others. Each part's own tests (area3-nw, -se, -sw, -ne, -spire)
// now run on the whole level, so a neighbour that opens a shortcut fails them; this file asks the question from the other end:
// - which boxes of another part lie within a pumped swing's reach (36 m, PUMPED_REACH) of each ring, and does a pumped swing from every place that takes
//   such a ring land on any of them? (A ring takes a player from 30 m; a swing carries about 36 m on from the ring.)
// - the gates that have no ring-proximity test of their own (the turntable, the SE roofs, the spire's handle and its sections): no ring of another part is near.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { area3, SPIRE, SPIRE_SIDES, spireHeights } from '../../src/open/levels/area3.ts';
import type { AnchorDef, BoxDef, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { PUMPED_REACH, pumpedSwings } from './area3-helpers.ts';
import { spirePoint } from '../../tools/open/area3-routes.ts';

/** The part of the level a box (or a ring) belongs to. */
function partOfBox(id: string): string {
  if (/^(arr|ab_|tw_|tu_|tt_)/.test(id)) return 'arrival';
  if (/^(plaza|hb_)/.test(id)) return 'hub';
  if (/^(spire$|crown$|sp_)/.test(id)) return 'spire';
  const m = /^(nw|se|sw|ne)_/.exec(id);
  if (m) return m[1].toUpperCase();
  throw new Error(`box ${id} belongs to no part`);
}
const PART_OF_RING: Record<string, string> = { a_side: 'arrival', a_arch: 'arrival', a_lamp: 'SE', a_dome: 'SE', a_drum: 'SE', a_canal: 'SW', a_ne1: 'NE', a_ne2: 'NE', a_sp1: 'spire', a_sp2: 'spire', a_crown: 'spire' };
const reach = (p: readonly number[], b: BoxDef): number => Math.hypot(Math.max(b.min[0] - p[0], 0, p[0] - b.max[0]), Math.max(b.min[1] - p[1], 0, p[1] - b.max[1]), Math.max(b.min[2] - p[2], 0, p[2] - b.max[2]));
const ring = (id: string): AnchorDef => {
  const a = area3.anchors.find((x) => x.id === id);
  assert.ok(a, `ring ${id}`);
  return a;
};

// --- rings and their neighbours ----------------------------------------------------------------------------------------------------------

/**
 * The boxes of another part, other than the arrival and the hub (which join the quarters and have no gate), within a pumped swing's reach of a ring.
 * Only the arrival's two teaching rings have any: they hang on the west side of the arrival, 22-36 m from the first steps of the SW quarter and 30 m from
 * the spire's lowest loop. Every other ring has no box of a quarter or of the spire but its own part's within 36 m.
 */
const FOREIGN_NEIGHBOURS: Record<string, string[]> = {
  a_side: ['SW'],
  a_arch: ['SW', 'spire'],
};

test('rings and their neighbours: the only boxes of another quarter or of the spire within a pumped swing\'s reach of a ring are the SW stair and bank (near side of the canal) and the spire\'s lowest loop, near the arrival rings', (t) => {
  const seen: string[] = [];
  for (const a of area3.anchors) {
    const own = PART_OF_RING[a.id];
    assert.ok(own, `ring ${a.id} has a part`);
    const near = new Map<string, { id: string; d: number }>();
    for (const b of area3.boxes) {
      const part = partOfBox(b.id);
      if (part === own || part === 'arrival' || part === 'hub') continue;
      const d = reach(a.at, b);
      if (d <= PUMPED_REACH && (!near.has(part) || d < near.get(part)!.d)) near.set(part, { id: b.id, d });
    }
    assert.deepEqual([...near.keys()].sort(), (FOREIGN_NEIGHBOURS[a.id] ?? []).sort(), `ring ${a.id} (${own}): the parts within ${PUMPED_REACH} m of it that are not its own, the arrival or the hub`);
    for (const [part, n] of near) seen.push(`${a.id} -> ${part} ${n.id} ${n.d.toFixed(1)} m`);
  }
  // what the SW boxes near the arrival rings are: the stair and the bank, which are before the canal (they are walked to from the hub)
  for (const id of ['a_side', 'a_arch'])
    for (const b of area3.boxes.filter((x) => partOfBox(x.id) === 'SW' && reach(ring(id).at, x) <= PUMPED_REACH))
      assert.ok(/^sw_(st_\d\d|bank)$/.test(b.id), `${id} is within reach of ${b.id}, which is beyond the canal's gate`);
  t.diagnostic(seen.join('; '));
});

/** The places a ring can be taken from: samples of the static tops (a grid of about 2 m, 0.5 m inside the edges), each box with its feet positions. */
function takersOf(world: OpenWorld, id: string): { id: string; feet: V3 }[] {
  const out: { id: string; feet: V3 }[] = [];
  for (const b of area3.boxes.filter((x) => x.group === undefined)) {
    const top = b.max[1];
    for (let x = b.min[0] + 0.5; x <= b.max[0] - 0.5 + 1e-9; x += Math.max(2, (b.max[0] - b.min[0] - 1) / 8))
      for (let z = b.min[2] + 0.5; z <= b.max[2] - 0.5 + 1e-9; z += Math.max(2, (b.max[2] - b.min[2] - 1) / 8)) if (world.anchorReach([x, top + 1.3, z], id).ok) out.push({ id: b.id, feet: [x, top, z] });
  }
  return out;
}

/** At most `n` of the takers: the ones nearest any of `targets`, at most three to a box. */
function nearest(takers: { id: string; feet: V3 }[], targets: V3[], n: number): V3[] {
  const d = (f: V3): number => Math.min(...targets.map((x) => Math.hypot(f[0] - x[0], f[1] - x[1], f[2] - x[2])));
  const per = new Map<string, number>();
  return [...takers]
    .sort((a, b) => d(a.feet) - d(b.feet))
    .filter((x) => {
      const k = per.get(x.id) ?? 0;
      per.set(x.id, k + 1);
      return k < 3;
    })
    .slice(0, n)
    .map((x) => x.feet);
}

/** What a swing from the arrival rings may stand on: the arrival, the hub, and the SW stair and bank (before the canal). */
const harmless = (id: string): boolean => partOfBox(id) === 'arrival' || partOfBox(id) === 'hub' || /^sw_(st_\d\d|bank)$/.test(id);

test('pumped swings from a_arch (the full grid: 0-5 reeling taps, 0-5 s of pumping, 11 release times) from the 14 places that take it nearest the spire and the canal land on the arrival, the plaza and the SW bank, never on the helix or beyond the canal', (t) => {
  const w = new OpenWorld(area3);
  const takers = takersOf(w, 'a_arch');
  assert.ok(takers.length >= 100, `${takers.length} places take a_arch`);
  assert.ok(new Set(takers.map((x) => x.id)).has('sw_bank'), 'it is even taken from the SW bank');
  // the helix: the first landing, the folded flight, the west landing of loop 0 and the west side of the third loop; and the canal's bank, the canal, the island
  const targets: V3[] = [[0, 10.5, 6.5], [-3, 10.5, 6.5], [-10, 6, 6.5], [-6.5, 24, 6], [0, 28.5, 6.5], [-45, 2, 30], [-80, 2, 30], [-100, 2, 45]];
  const starts = nearest(takers, targets, 14);
  const r = pumpedSwings(area3, 'a_arch', starts, targets, w, { releases: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10] });
  const bad = [...r.stood].filter(([id]) => !harmless(id));
  assert.deepEqual(bad, [], `a pumped swing from a_arch stood on ${bad.map(([id, how]) => `${id} (${how})`).join('; ')}`);
  assert.ok(r.trials >= 5000, `${r.trials} pumped swings`);
  t.diagnostic(`a_arch: ${r.trials} pumped swings from ${starts.length} places, standing on ${[...r.stood.keys()].sort().join(', ')}`);
});

test('pumped swings from a_side (the arrival\'s side ring) land on the arrival, the plaza and the SW bank, never on the helix or beyond the canal', (t) => {
  const w = new OpenWorld(area3);
  const takers = takersOf(w, 'a_side');
  assert.ok(takers.length >= 100, `${takers.length} places take a_side`);
  const targets: V3[] = [[0, 10.5, 6.5], [-10, 6, 6.5], [-45, 2, 30], [-100, 2, 45]];
  const starts = nearest(takers, targets, 10);
  const r = pumpedSwings(area3, 'a_side', starts, targets, w, { taps: [0, 1, 3, 5], pump: [0, 3, 5], releases: [0, 2, 4, 6, 8, 10] });
  const bad = [...r.stood].filter(([id]) => !harmless(id));
  assert.deepEqual(bad, [], `a pumped swing from a_side stood on ${bad.map(([id, how]) => `${id} (${how})`).join('; ')}`);
  t.diagnostic(`a_side: ${r.trials} pumped swings from ${starts.length} places, standing on ${[...r.stood.keys()].sort().join(', ')}`);
});

// --- the gates that have no ring-proximity test of their own ----------------------------------------------------------------------------------

interface Gate {
  name: string;
  near: V3[];
  whitelist: Record<string, string>;
}

/** How far past its range a ring may be from the sampled points of a near side and still count as out of reach of the places on it (the points are samples). */
const RANGE_MARGIN = 2;

/**
 * Every ring within a pumped swing's reach of a near-side point needs a whitelist entry (with its reason), unless it is farther from the point than its own
 * range plus a margin: a ring takes the player only from within its range (30 m unless it has its own), so one that far cannot be taken from the near side.
 */
function audit(t: { diagnostic: (s: string) => void }, gates: Gate[], rings: AnchorDef[]): void {
  for (const g of gates) {
    let nearest = Infinity;
    let nearestRing = '';
    for (const a of rings)
      for (const pt of g.near) {
        const d = Math.hypot(a.at[0] - pt[0], a.at[1] - pt[1], a.at[2] - pt[2]);
        const takeable = d <= (a.range ?? 30) + RANGE_MARGIN;
        if (d <= PUMPED_REACH && takeable) assert.ok(g.whitelist[a.id], `ring ${a.id} is ${d.toFixed(1)} m from the near side of ${g.name}, and takes a player from there (range ${a.range ?? 30} m)`);
        else if (!g.whitelist[a.id] && d < nearest) {
          nearest = d;
          nearestRing = a.id;
        }
      }
    t.diagnostic(`${g.name}: ${Object.keys(g.whitelist).join(', ') || 'no ring'} within ${PUMPED_REACH} m; the nearest other ring is ${nearestRing || 'none'} at ${nearest.toFixed(1)} m`);
  }
}

test('ring proximity of the turntable and of the SE gates: no ring within 36 m of their near sides, except the whitelisted', (t) => {
  const gates: Gate[] = [
    // the landing P_E, where the player stands before T
    { name: 'T (the turntable)', near: [[-67, 6, -44], [-67, 6, -41.6], [-67, 6, -48], [-69.4, 6, -44]], whitelist: {} },
    // roof 5's east end, before the sprint gap to roof 6 (5.2 m, 3 m up)
    {
      name: 'the sprint gap (roof 5 to roof 6)',
      near: [[92, 18, 82], [88, 18, 82], [92, 18, 76], [92, 18, 88]],
      whitelist: {
        a_lamp: '32 m away on the avenue: a pumped swing from it stands on roof 5 and nowhere past it (tests/open/area3-se.test.ts, the sweep of the lamp ring)',
        a_dome: 'range 12 m: taken only from roof 6, the dome and the drum, which are beyond this gate; a pumped swing from it reaches only its own next level',
        a_drum: 'range 12 m: 32 m away, taken only from the dome roof, the drum and the spiral, beyond this gate; a pumped swing from it reaches only its own next level',
      },
    },
    // roof 4's south edge, before the avenue (12 m)
    { name: 'the avenue (roof 4 to roof 5)', near: [[64.5, 16, 60.8], [67, 16, 60.8], [70, 16, 58], [76, 16, 60.8]], whitelist: { a_lamp: 'the intended way across: the swing' } },
    // roof 6, before the zip to the dome (9.4 m)
    { name: 'the dome zip (roof 6)', near: [[105, 21, 75.5], [103, 21, 80], [108, 21, 76]], whitelist: { a_dome: 'the zip itself', a_lamp: 'a pumped swing from the lamp does not reach roof 6 (area3-se.test.ts)' } },
    // the dome's north strip, before the zip to the drum
    { name: 'the drum zip (the dome roof)', near: [[99.5, 26, 47.2], [103, 26, 46], [96, 26, 50]], whitelist: { a_drum: 'the zip itself', a_dome: 'taken from the dome roof as well: a pumped swing from it reaches the dome and nothing higher (area3-se.test.ts)' } },
  ];
  audit(t, gates, area3.anchors);
});

test('ring proximity of the spire: no ring but the spire\'s own is within 36 m of the near side of its handle or of any section of the helix, except a_arch at the handle and the first loop (proved above)', (t) => {
  const hs = spireHeights();
  const near: V3[] = [];
  const gates: Gate[] = [];
  const GATES = new Set(['W', 'S', 'K', 'X']); // the sections that are gates (a plain side is a stair)
  // the handle: on the plaza, 1 m from it
  gates.push({ name: 'the spire handle (the first flight)', near: [[-9.5, 6, 10.6], [-12, 6, 8], [-6, 6, 12]], whitelist: { a_arch: 'taken only from the arrival (and the SW bank); a pumped swing from every such place stands on the arrival, the plaza and the SW bank, never on the helix (the test of a_arch above)' } });
  SPIRE_SIDES.forEach((sec, s) => {
    const before = s === 0 ? SPIRE.plaza : hs[s - 1];
    const pts: V3[] = [spirePoint(s % 4, -5.6, SPIRE.lo + 1.5, before), spirePoint(s % 4, 0, SPIRE.lo + 1.5, before)];
    near.push(...pts);
    if (GATES.has(sec)) gates.push({ name: `spire side ${s} (${sec})`, near: pts, whitelist: s <= 4 ? { a_arch: 'on the first loop and the start of the second: see the handle' } : {} });
  });
  // the spire's own rings are checked by area3-spire.test.ts (each skips only its own section, even pumped)
  const foreign = area3.anchors.filter((a) => !/^a_(sp\d|crown)$/.test(a.id));
  audit(t, gates, foreign);
  assert.equal(gates.length, 1 + SPIRE_SIDES.filter((s) => GATES.has(s)).length, 'the handle and every gate of the helix');
});
