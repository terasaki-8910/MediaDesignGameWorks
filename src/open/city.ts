// The background city as ground to walk on (the final level): where the city's own plan (src/game/foldcity/morphplan.ts) puts
// its buildings on the canyon's flat floor (structure 'horizon', at rest), as boxes for the physics, and the hooks a thread can
// take on their corners. The city draws them; these boxes are never drawn ('none').
//
// The plan is the same one the background makes from the same seed and the same keep-out squares, so a box stands where its
// building is drawn. A building fills the box of its model (morphplan's `boxAt`), sunk by its seat and EXTRA_SINK; its roof is
// a mansard on most of the rows, so a row is two boxes: the walls to the eaves over the whole footprint, and the roof's ridge
// over the middle of it (a player on a roof stands on one of the two, a little above the slates at the edge of the ridge).
import { MODELS } from '../game/foldcity/models.ts';
import { boxAt, planMorph, shownSurface, type KeepOut } from '../game/foldcity/morphplan.ts';
import { GROUND_Y, SHEET_SIGN, W0, Z0, restState } from '../game/foldcity/sheet.ts';
import { frameAt, makeFrame } from '../game/foldcity/surfaces.ts';
import type { AnchorDef, BoxDef, V3 } from './types.ts';

/** How far the background sinks every building under its seat (morphcity.ts). */
export const EXTRA_SINK = 1.4;
/** The street: the sheet's ground. */
export const STREET_Y = GROUND_Y;
/** The flat floor of the canyon reaches this far either side of the play axis (sheet.ts W0), from z = Z0. */
export const FLAT_HALF = W0;
/** The share of a row's height that is its walls (to the eaves); the ridge box covers the middle RIDGE_SHARE of the footprint. */
export const EAVE_SHARE = 0.78;
export const RIDGE_SHARE = 0.55;
/** Hooks: on a long face, this far below the eaves, out from the face and in from the corner. */
export const HOOK_BELOW = 0.4;
export const HOOK_OUT = 0.6;
export const HOOK_IN = 1.5;
/** The reach of a hook's thread: the streets are wide and the eaves high. */
export const HOOK_RANGE = 42;

export interface CityBuilding {
  /** `city_<n>`: n is the building's index in the plan. */
  id: string;
  model: string;
  /** The building's whole box (as drawn), and the boxes for the physics. */
  min: V3;
  max: V3;
  eave: number;
  boxes: BoxDef[];
}

/** How far in from the region's edge a building's footprint must stand (metres). */
const REGION_PAD = 2;

const FLAT_ROOF = /^deco_|^tower_house|^belfry/;

/**
 * The buildings of the city (seed `seed`, keep-out `keepOut`) that stand on the canyon's flat floor wholly inside `region` (x and
 * z, world metres), upright, as the physics sees them.
 */
export function cityBuildings(seed: number, keepOut: readonly KeepOut[], region: { x: [number, number]; z: [number, number] }): CityBuilding[] {
  const plan = planMorph(seed, keepOut);
  const surface = shownSurface(restState('horizon'), 'horizon', plan.lattice);
  const f = makeFrame();
  const out: CityBuilding[] = [];
  plan.buildings.forEach((b, i) => {
    if (!b.alive[0] || b.prop) return;
    frameAt(surface, SHEET_SIGN, b.lot.u, b.lot.v, f);
    if (Math.abs(f.n.y - 1) > 1e-6) return; // (only the flat floor: the walls of the canyon are not walked)
    const o = boxAt(b.lot, f, b.sy[0]);
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity, y1 = -Infinity;
    for (const sx of [-1, 1])
      for (const sy of [-1, 1])
        for (const sz of [-1, 1]) {
          const px = o.c.x + o.a[0].x * sx * o.h[0] + o.a[1].x * sy * o.h[1] + o.a[2].x * sz * o.h[2];
          const py = o.c.y + o.a[0].y * sx * o.h[0] + o.a[1].y * sy * o.h[1] + o.a[2].y * sz * o.h[2];
          const pz = o.c.z + o.a[0].z * sx * o.h[0] + o.a[1].z * sy * o.h[1] + o.a[2].z * sz * o.h[2];
          x0 = Math.min(x0, px);
          x1 = Math.max(x1, px);
          z0 = Math.min(z0, pz);
          z1 = Math.max(z1, pz);
          y1 = Math.max(y1, py);
        }
    // (whole footprints only, a step in from the region's edge: a building cut by the street's walls would be neither)
    if (x0 < region.x[0] + REGION_PAD || x1 > region.x[1] - REGION_PAD || z0 < region.z[0] + REGION_PAD || z1 > region.z[1] - REGION_PAD) return;
    const r = (v: number) => Math.round(v * 100) / 100;
    const top = r(y1 - b.sink[0] - EXTRA_SINK);
    const base = STREET_Y - 2;
    const model = MODELS[b.model].name;
    const id = `city_${i}`;
    const flat = FLAT_ROOF.test(model);
    const eave = flat ? top : r(STREET_Y + (top - STREET_Y) * EAVE_SHARE);
    const boxes: BoxDef[] = [{ id: `${id}_w`, min: [r(x0), base, r(z0)], max: [r(x1), eave, r(z1)], look: 'none' }];
    if (!flat) {
      const ix = ((x1 - x0) * (1 - RIDGE_SHARE)) / 2;
      const iz = ((z1 - z0) * (1 - RIDGE_SHARE)) / 2;
      boxes.push({ id: `${id}_r`, min: [r(x0 + ix), eave, r(z0 + iz)], max: [r(x1 - ix), top, r(z1 - iz)], look: 'none' });
    }
    out.push({ id, model, min: [r(x0), STREET_Y, r(z0)], max: [r(x1), top, r(z1)], eave, boxes });
  });
  return out;
}

/** The hooks on a building's eaves: on each of its two long faces near both ends, and in the middle of each short face, out from the face (as area 3's zip rings are). */
export function cityHooks(b: CityBuilding): AnchorDef[] {
  const y = b.eave - HOOK_BELOW;
  const out: AnchorDef[] = [];
  const alongX = b.max[0] - b.min[0] >= b.max[2] - b.min[2];
  let k = 0;
  for (const side of [-1, 1] as const)
    for (const end of [0, 1] as const) {
      if (alongX) {
        const x = end === 0 ? b.min[0] + HOOK_IN : b.max[0] - HOOK_IN;
        const z = side < 0 ? b.min[2] - HOOK_OUT : b.max[2] + HOOK_OUT;
        out.push({ id: `${b.id}_h${k++}`, at: [x, y, z], face: [0, 0, side], range: HOOK_RANGE, kind: 'hook' });
      } else {
        const z = end === 0 ? b.min[2] + HOOK_IN : b.max[2] - HOOK_IN;
        const x = side < 0 ? b.min[0] - HOOK_OUT : b.max[0] + HOOK_OUT;
        out.push({ id: `${b.id}_h${k++}`, at: [x, y, z], face: [side, 0, 0], range: HOOK_RANGE, kind: 'hook' });
      }
    }
  // and one in the middle of each short face
  for (const side of [-1, 1] as const) {
    if (alongX) out.push({ id: `${b.id}_h${k++}`, at: [side < 0 ? b.min[0] - HOOK_OUT : b.max[0] + HOOK_OUT, y, (b.min[2] + b.max[2]) / 2], face: [side, 0, 0], range: HOOK_RANGE, kind: 'hook' });
    else out.push({ id: `${b.id}_h${k++}`, at: [(b.min[0] + b.max[0]) / 2, y, side < 0 ? b.min[2] - HOOK_OUT : b.max[2] + HOOK_OUT], face: [0, 0, side], range: HOOK_RANGE, kind: 'hook' });
  }
  return out;
}

/** The canyon's flat floor along z (world): the walls of the city begin past these. */
export const FLAT_Z: readonly [number, number] = [Z0 - FLAT_HALF, Z0 + FLAT_HALF];
