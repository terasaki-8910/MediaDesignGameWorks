// The bot routes of the final level (src/open/levels/final.ts): each is a list of `RouteStep`s for `runRoute` (src/open/bot.ts), from the
// spawn to one seal, and from the square up the spire to the gate. tests/open/final.test.ts runs them on the real controller. Deterministic.
import type { RouteStep } from '../../src/open/bot.ts';
import type { V3 } from '../../src/open/types.ts';
import { FINAL_CITY } from '../../src/open/levels/final-city.ts';
import { CORE, CROWN_TOP, GOAL_AT, HUB, LEDGES, LIFT, PADS, SD, SEAL_ROOF, STREET, STREET_LIFT, TURNTABLE, W1, W2 } from '../../src/open/levels/final.ts';
import { resting } from './area3-routes-quarters.ts';

const wait = (group: string, state: number, ms: number): RouteStep => ({ kind: 'waitFor', until: resting(group, state, ms), label: `${group} at rest ${state}`, timeout: 60 });
const mid = (a: number, b: number): number => (a + b) / 2;

/** The spawn deck's top, and the way down its stair to the square. */
export const FROM_SPAWN: RouteStep[] = [
  { kind: 'go', to: [17, HUB + 4, -6], tol: 0.8 },
  { kind: 'go', to: [17, HUB, -23], tol: 0.8 },
];

/** STEP 1: lower the drawbridge, cross to the landing, turn the turntable's stair north, climb it and jump to the seal's deck. */
export function foldRoute(): RouteStep[] {
  const T = TURNTABLE;
  return [
    ...FROM_SPAWN,
    { kind: 'go', to: [-8, HUB, -36], tol: 0.6 },
    { kind: 'go', to: [-8, HUB, -38.4], tol: 0.3, stop: true },
    { kind: 'turn', dir: -1 },
    { kind: 'go', to: [-12, HUB, -36], tol: 0.5 },
    { kind: 'go', to: [mid(W1.x0, W1.x1), HUB, -36], tol: 0.6 },
    { kind: 'go', to: [W1.x0 + 1.6, HUB, W1.z0 + 1.6], tol: 0.3, stop: true },
    { kind: 'turn', dir: 1 },
    // the 2.7 m gap from the landing to the turntable, beside the stair's foot
    { kind: 'go', to: [W1.x0 + 1.5, HUB, -32], tol: 0.4, stop: true },
    { kind: 'jump', toward: [T.cx + 3, HUB, -32], coyote: 1 },
    { kind: 'go', to: [T.cx, HUB, T.cz + T.half - 0.3], tol: 0.4, stop: true },
    // up the stair (rising north), and the 4 m across to the seal's deck at a run
    { kind: 'go', to: [T.cx, HUB + 4, T.cz - 2], tol: 0.4 },
    { kind: 'go', to: [T.cx, HUB + 6, T.cz - T.half + 0.6], tol: 0.4, sprint: true },
    { kind: 'jump', toward: [T.cx, W2.top, W2.z1 - 4], sprint: true, coyote: 1 },
    { kind: 'go', to: [mid(W2.x0, W2.x1), W2.top, W2.z0 + 3], tol: 0.6 },
    { kind: 'expect', objective: 'k_fold' },
  ];
}

/** STEP 2: the three threads, pad to pad, then the clockwork lift to the seal's deck. */
export function threadRoute(): RouteStep[] {
  return [
    ...FROM_SPAWN,
    { kind: 'go', to: [PADS.p0[0], HUB, PADS.p0[2]], tol: 0.5, stop: true },
    { kind: 'tether', from: 't_01' },
    { kind: 'tether', from: 't_12' },
    { kind: 'tether', from: 't_23' },
    { kind: 'go', to: [PADS.p3[0], PADS.p3[1], LIFT.z1 + 1.2], tol: 0.4, stop: true },
    wait('g_lift', 0, 1200),
    { kind: 'go', to: [mid(LIFT.x0, LIFT.x1), LIFT.from, mid(LIFT.z0, LIFT.z1)], tol: 0.4, stop: true },
    wait('g_lift', 1, 800),
    { kind: 'go', to: [SD.x0 + 1, SD.top, mid(LIFT.z0, LIFT.z1)], tol: 0.5 },
    { kind: 'go', to: [0, SD.top, -12], tol: 0.6 },
    { kind: 'expect', objective: 'k_thread' },
  ];
}

/** The hook of building `building` nearest to `near`. */
export function hookNear(building: string, near: V3): string {
  const hs = FINAL_CITY.hooks.filter((h) => h.id.startsWith(`${building}_h`));
  hs.sort((a, b) => Math.hypot(a.at[0] - near[0], a.at[2] - near[2]) - Math.hypot(b.at[0] - near[0], b.at[2] - near[2]));
  if (!hs[0]) throw new Error(`no hooks on ${building}`);
  return hs[0].id;
}

/** The street lift down from the square (its rest at the hub), to the street. */
export function toStreet(): RouteStep[] {
  const L = STREET_LIFT;
  return [
    ...FROM_SPAWN,
    { kind: 'go', to: [mid(L.x0, L.x1), HUB, -50.5], tol: 0.5, stop: true },
    wait('g_street_lift', 1, 1500),
    { kind: 'go', to: [mid(L.x0, L.x1), HUB, mid(L.z0, L.z1)], tol: 0.4, stop: true },
    wait('g_street_lift', 0, 500),
    { kind: 'go', to: [mid(L.x0, L.x1), STREET, L.z0 - 3], tol: 0.6 },
  ];
}

/** STEP 3: down to the street, west under the square, a zip to the low block's eaves, and from there a zip to the tall block's roof. */
export function cityRoute(): RouteStep[] {
  const low = FINAL_CITY.buildings.find((b) => b.id === 'city_1727');
  const roof = FINAL_CITY.buildings.find((b) => b.id === SEAL_ROOF);
  if (!low || !roof) throw new Error('the city has changed: city_1727 / city_1726');
  const lowHook = hookNear(low.id, [low.max[0], 0, low.min[2]]);
  const roofHook = hookNear(roof.id, [mid(roof.min[0], roof.max[0]), 0, roof.max[2]]);
  return [
    ...toStreet(),
    { kind: 'go', to: [-20, STREET, -30], tol: 1.5 },
    { kind: 'go', to: [low.max[0] + 7, STREET, low.min[2] + 6], tol: 0.8, stop: true },
    { kind: 'zip', anchor: lowHook },
    // along the eaves to the low block's north end, under the middle of the tall block's south face
    { kind: 'go', to: [low.max[0] - 1.2, low.eave, low.min[2] + 1.5], tol: 0.6 },
    { kind: 'go', to: [mid(roof.min[0], roof.max[0]), low.eave, low.min[2] + 1.2], tol: 0.4, stop: true },
    { kind: 'zip', anchor: roofHook },
    { kind: 'go', to: [mid(roof.min[0], roof.max[0]), roof.max[1], mid(roof.min[2], roof.max[2])], tol: 0.8 },
    { kind: 'expect', objective: 'k_city' },
  ];
}

/** The spire, with the three seals in hand: the ring under each ledge, then the crown's ring, then the gate. */
export function spireRoute(): RouteStep[] {
  const steps: RouteStep[] = [{ kind: 'go', to: [6, HUB, -22.5], tol: 0.5, stop: true }];
  for (let i = 0; i < LEDGES.length; i++) {
    const l = LEDGES[i];
    steps.push({ kind: 'zip', anchor: `a_${l.id}` });
    const next = LEDGES[i + 1];
    // stand on the ledge's far end, under the next ring
    const at: V3 = next ? [Math.min(Math.max(next.ring[0], l.x0 + 1), l.x1 - 1), l.top, Math.min(Math.max(next.ring[2], l.z0 + 1), l.z1 - 1)] : [12, l.top, -29];
    steps.push({ kind: 'go', to: at, tol: 0.4, stop: true });
  }
  steps.push({ kind: 'zip', anchor: 'a_crown' });
  steps.push({ kind: 'go', to: [GOAL_AT[0], CROWN_TOP, GOAL_AT[2]], tol: 0.6 });
  void CORE;
  return steps;
}

/** Up from the street by its lift, to the square's north strip. */
export function fromStreet(): RouteStep[] {
  const L = STREET_LIFT;
  return [
    { kind: 'go', to: [mid(L.x0, L.x1), STREET, L.z0 - 2.5], tol: 0.5, stop: true },
    wait('g_street_lift', 0, 1500),
    { kind: 'go', to: [mid(L.x0, L.x1), STREET + L.thick, mid(L.z0, L.z1)], tol: 0.4, stop: true },
    wait('g_street_lift', 1, 800),
    { kind: 'go', to: [mid(L.x0, L.x1), HUB, -49], tol: 0.6 },
  ];
}

/**
 * The whole game in one world: STEP 1, then off the seal's deck down to the street; STEP 3, then off the tall roof down to the street; the lift up;
 * STEP 2; off its deck down to the square; and with all three seals in hand, up the spire to the gate.
 */
export function fullGame(): RouteStep[] {
  const fold = foldRoute();
  const city = cityRoute().slice(toStreet().length);
  const thread = threadRoute().slice(FROM_SPAWN.length);
  const roof = FINAL_CITY.buildings.find((b) => b.id === SEAL_ROOF)!;
  const spire = spireRoute();
  return [
    ...fold,
    // off the seal's deck's north edge, down to the street
    { kind: 'go', to: [mid(W2.x0, W2.x1), STREET, W2.z0 - 6], tol: 1.5 },
    ...city,
    // off the tall roof's east edge, down to the street, and back east under the square
    { kind: 'go', to: [roof.max[0] + 6, STREET, mid(roof.min[2], roof.max[2])], tol: 1.5 },
    { kind: 'go', to: [-20, STREET, -40], tol: 1.5 },
    ...fromStreet(),
    { kind: 'go', to: [-2, HUB, -24], tol: 1 },
    ...thread,
    // off the seal's deck's south edge, down to the square (west of the first ledge)
    { kind: 'go', to: [-5, HUB, -25], tol: 1 },
    ...spire,
  ];
}
