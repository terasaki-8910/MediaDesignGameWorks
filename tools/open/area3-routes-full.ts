// The two full games of area 3: a bot from the spawn takes all four keystones, one quarter after the other, and climbs the spire to the goal on the crown.
//   A: SW, SE, NE, NW, then the spire;   B: NW, NE, SE, SW, then the spire.
// Each is the parts' own routes (area3-routes.ts, area3-routes-quarters.ts) joined by legs that come back down to the plaza from each keystone, by any honest way:
// walking, dropping off an edge onto something lower, or a jump onto a lower level (a respawn is a failure). The world is not reset between the parts: the folds stay
// as the quarter left them and the clocks run on, so each leg that meets a clock waits for it. The tests (tests/open/area3-full.test.ts) and the map tool
// (tools/open/mapshot.ts) both import these, so the route that is drawn is the route that is proved. Deterministic.
import type { RouteStep } from '../../src/open/bot.ts';
import { SW } from '../../src/open/levels/area3-sw.ts';
import type { OpenEvent, V3 } from '../../src/open/types.ts';
import type { OpenWorld } from '../../src/open/world.ts';
import type { PlayerState } from '../../src/open/physics.ts';
import { nwRoute, seBack, seRoute, spireRoute, toHub } from './area3-routes.ts';
import { neRoute, resting, swRoute } from './area3-routes-quarters.ts';
import type { MapRoute } from './mapshot.ts';

/** The plaza's four corners (the plaza is 48 m square, top 6): the bridge to each quarter leaves from its corner. A walk along an edge is always on the deck. */
export const CORNER = { nw: [-22, 6, -22], ne: [22, 6, -22], se: [22, 6, 22], sw: [-22, 6, 22] } as const satisfies Record<string, V3>;
const at = (p: V3, tol = 1.5): RouteStep => ({ kind: 'go', to: [...p] as V3, tol });
const wait = (group: string, state: number, ms: number): RouteStep => ({ kind: 'waitFor', until: resting(group, state, ms), label: `${group} at rest ${state}`, timeout: 60 });

// --- the ways back down -------------------------------------------------------------------------------------------------------------

/**
 * SW, from the keystone on the lock tower (30): east across the top and off its edge, a drop of 28 m past the terrace onto the island; along the island to the
 * sliders; B (waiting for its rest at the island) to the middle, the 2 m jump to A, A back to the bank; the bank, the stair of nine 0.4 m steps up to the hub's stub, the plaza's SW corner.
 */
export function swBack(): RouteStep[] {
  const { islandE, bankW, travel, sliderLen } = SW;
  return [
    { kind: 'go', to: [-92, 2, 70], tol: 1.5, timeout: 40 },
    { kind: 'go', to: [-93, 2, 45], tol: 1.5 },
    { kind: 'go', to: [islandE - 4, 2, 30], tol: 0.8 },
    // B rests at the island's edge for 2.2 s: step on and ride it
    wait('g_sb', 0, 1300),
    { kind: 'go', to: [islandE + sliderLen / 2, 2, 30], tol: 0.4 },
    wait('g_sb', 1, 1200),
    // the 2 m gap, mirrored from the way over: B's west end for the run-up (B stands at islandE + travel .. + sliderLen), then east to A (bankW - sliderLen - travel .. bankW - travel)
    { kind: 'go', to: [islandE + travel + 0.5, 2, 30], tol: 0.4 },
    { kind: 'jump', toward: [bankW - travel - sliderLen / 2, 2, 30], coyote: 1 },
    // A takes the player back to the bank
    wait('g_sa', 0, 1300),
    { kind: 'go', to: [bankW + 1.5, 2, 30], tol: 0.5 },
    { kind: 'go', to: [-50, 2, 28], tol: 1.2 },
    { kind: 'go', to: [-45, 2, 22], tol: 1 },
    { kind: 'go', to: [-40, 3.6, 22], tol: 1.2 },
    { kind: 'go', to: [-30, 6, 21], tol: 1 },
    at(CORNER.sw),
  ];
}

/** NE, from the keystone on the wall's top (70): off its south edge and down the ledges (a drop of 70 m), along the street and its approach, the stair of fourteen 0.4 m steps to the hub's stub, the plaza's NE corner. */
export function neBack(): RouteStep[] {
  return [
    { kind: 'go', to: [80, 0, -80], tol: 1.5, timeout: 40 },
    { kind: 'go', to: [52, 0, -80], tol: 1.2 },
    { kind: 'go', to: [51, 0, -70], tol: 1.5 },
    { kind: 'go', to: [51, 0, -24], tol: 1.2 },
    { kind: 'go', to: [40, 3.6, -22], tol: 1.5 },
    { kind: 'go', to: [30, 6, -21], tol: 1 },
    at(CORNER.ne),
  ];
}

/** NW, from the keystone on the wall-walk (48): off its east edge, a drop of 48 m onto the workshop floor, along it and up the four 1.2 m steps to the yard, the two bridges, the plaza's NW corner. */
export function nwBack(): RouteStep[] {
  return [
    { kind: 'go', to: [-84, 0, -58], tol: 1.5, timeout: 40 },
    { kind: 'go', to: [-56, 0, -23.5], tol: 1 },
    { kind: 'go', to: [-50.6, 1.2, -23.5], tol: 0.4 },
    { kind: 'go', to: [-49, 2.4, -26.5], tol: 0.4 },
    { kind: 'go', to: [-49, 3.6, -29.5], tol: 0.4 },
    { kind: 'go', to: [-49, 4.8, -32.5], tol: 0.4 },
    { kind: 'go', to: [-49, 6, -37], tol: 0.6 },
    { kind: 'go', to: [-37, 6, -32], tol: 1 },
    { kind: 'go', to: [-36, 6, -21], tol: 1 },
    at(CORNER.nw),
  ];
}

/** SE: the way back is the part's own (area3-routes.ts `seBack`): it ends on the bridge by the plaza's SE corner. */
const seBackToCorner = (): RouteStep[] => [...seBack(), at(CORNER.se)];

/** Round the west side of the plaza to the spire's handle: the first flight is folded up against the plaza's south-west of the shaft, so the walk keeps clear of it. */
const toSpire: RouteStep[] = [at([-20, 6, 14]), ...spireRoute()];

// --- the two games --------------------------------------------------------------------------------------------------------------------

/** A: SW, SE, NE, NW, then the spire. */
export function fullGameA(): RouteStep[] {
  return [
    ...toHub, at(CORNER.sw), ...swRoute(), ...swBack(),
    at(CORNER.se), ...seRoute(), ...seBackToCorner(),
    at(CORNER.ne), ...neRoute(), ...neBack(),
    at(CORNER.nw), ...nwRoute(), ...nwBack(),
    ...toSpire,
  ];
}

/** B: NW, NE, SE, SW, then the spire. */
export function fullGameB(): RouteStep[] {
  return [
    ...toHub, at(CORNER.sw), at(CORNER.nw), ...nwRoute(), ...nwBack(),
    at(CORNER.ne), ...neRoute(), ...neBack(),
    at(CORNER.se), ...seRoute(), ...seBackToCorner(),
    at(CORNER.sw), ...swRoute(), ...swBack(),
    ...toSpire,
  ];
}

export const GAME_KEYSTONES = ['k_nw', 'k_se', 'k_sw', 'k_ne'] as const;
/** The order of the keystones of each game. */
export const GAME_ORDER = { A: ['k_sw', 'k_se', 'k_ne', 'k_nw'], B: ['k_nw', 'k_ne', 'k_se', 'k_sw'] } as const;

// --- what a game reports -----------------------------------------------------------------------------------------------------------

export type Place = 'SW' | 'SE' | 'NW' | 'NE' | 'spire' | 'hub';

/** Which part of the map a point is over: a quarter beyond its bridge, the spire's footprint, or the hub and the arrival. */
export function placeOf(p: readonly number[]): Place {
  const [x, , z] = p;
  if (Math.abs(x) <= 10 && Math.abs(z) <= 10) return 'spire';
  if (x < -30 && z > 10) return 'SW';
  if (x > 30 && z > 10) return 'SE';
  if (x < -30 && z < -10) return 'NW';
  if (x > 30 && z < -10) return 'NE';
  return 'hub';
}

/** Watches a game: the highest the feet got in each place, and the keystones in the order they were taken. Pass `observe` and the run's events. */
export function trackGame(): { observe: (w: OpenWorld, p: PlayerState) => void; maxIn: Record<Place, number>; order: (events: OpenEvent[]) => string[] } {
  const maxIn: Record<Place, number> = { SW: -Infinity, SE: -Infinity, NW: -Infinity, NE: -Infinity, spire: -Infinity, hub: -Infinity };
  return {
    observe: (_w, p) => {
      const place = placeOf(p.feet);
      if (p.feet[1] > maxIn[place]) maxIn[place] = p.feet[1];
    },
    maxIn,
    order: (events) => events.flatMap((e) => (e.type === 'collect' && e.kind === 'keystone' ? [e.id] : [])),
  };
}

export const routes: MapRoute[] = [
  { id: 'full game A: SW, SE, NE, NW, spire', steps: fullGameA(), maxSeconds: 1500 },
  { id: 'full game B: NW, NE, SE, SW, spire', steps: fullGameB(), maxSeconds: 1500 },
];
