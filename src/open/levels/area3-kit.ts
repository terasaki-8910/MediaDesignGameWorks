// The building blocks of area 3's level (area3.ts and the files of its other parts): a part's shape, and the helpers that
// make boxes to the level's conventions. Metres; north is -z, east is +x, y is up. See the header of area3.ts.
import type { AnchorDef, BoxDef, GroupDef, HandleDef, L10n, Look, ObjectiveDef, V3 } from '../types.ts';

/** Where tall masses end at the bottom: the renderer carries them down to the city below. */
export const BASE = -40;

/** One place of the level: what it adds to each list of the LevelDef. */
export interface Part {
  boxes: BoxDef[];
  groups: GroupDef[];
  handles: HandleDef[];
  anchors: AnchorDef[];
  objectives: ObjectiveDef[];
}

export const part = (p: Partial<Part> = {}): Part => ({ boxes: [], groups: [], handles: [], anchors: [], objectives: [], ...p });

/** Round away the floating-point noise of sums such as 24 + 0.4444 * 7. */
export const q = (n: number): number => Math.round(n * 1e6) / 1e6;
export const v = (x: number, y: number, z: number): V3 => [q(x), q(y), q(z)];

export interface BoxOpts {
  look?: Look;
  label?: L10n;
  group?: string;
}

/** A tall mass: from the city below up to `top`. */
export function mass(id: string, x0: number, x1: number, z0: number, z1: number, top: number, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, BASE, z0), max: v(x1, top, z1), look: o.look ?? 'stone', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

/** A thin deck whose top is at `top` (the renderer gives it piers). */
export function deck(id: string, x0: number, x1: number, z0: number, z1: number, top: number, thick = 1.5, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, top - thick, z0), max: v(x1, top, z1), look: o.look ?? 'paving', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

/** A box from `y0` to `y1`, for walls, poles, slabs and beams that stand on something. */
export function block(id: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, y0, z0), max: v(x1, y1, z1), look: o.look ?? 'stone', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

export interface StairZ {
  id: string;
  x0: number;
  x1: number;
  /** The z where the first step starts (its edge nearest the start). */
  z: number;
  /** +1: the steps go to larger z (south), -1: to smaller z (north). */
  dir: 1 | -1;
  n: number;
  tread: number;
  /** The top of the start platform; step k has top `from + k * riser`. */
  from: number;
  riser: number;
  solid?: boolean;
  look?: Look;
}

/** Steps along z: `n` boxes of depth `tread`, each `riser` higher than the one before. Masses when `solid`, else decks. */
export function stairZ(s: StairZ): BoxDef[] {
  const out: BoxDef[] = [];
  for (let k = 1; k <= s.n; k++) {
    const a = s.z + s.dir * s.tread * (k - 1);
    const b = s.z + s.dir * s.tread * k;
    const z0 = Math.min(a, b);
    const z1 = Math.max(a, b);
    const top = s.from + s.riser * k;
    const id = `${s.id}_${String(k).padStart(2, '0')}`;
    out.push(s.solid ? mass(id, s.x0, s.x1, z0, z1, top, { look: s.look }) : deck(id, s.x0, s.x1, z0, z1, top, 1.5, { look: s.look }));
  }
  return out;
}

export const L = (ja: string, en: string): L10n => ({ ja, en });
