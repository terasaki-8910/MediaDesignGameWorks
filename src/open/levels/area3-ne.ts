// Area 3, the NE quarter: the folded street (a vertical climb). Metres; north is -z, east is +x, y is up.
// Footprint x 30..125, z -107.5..-20 (the stair starts on the hub's stub hb_ne at z -24..-18).
//
// A street runs north from the hub, comes to a wall 70 m high (x 40..100, z -100..-92: the street folded up) and climbs it. The wall's face
// is to the south (z -92). Sideways buildings stick out of the face as LEDGES, 4-8 m deep and 3 m thick, zig-zagging up in three runs:
//   run 1 (east, lower half): a doorstep, the first ledge, the zip ring a_ne1 (8 m up the face of a2), then six ledges 3.0 m apart, each a jump and a
//     mantle from the one before, east to a8; one more climb back west onto P (top 32.6), the ledge before the fold.
//   the fold R1 (g_r1): a 10 m slab stands upright on P's west end; a quarter turn lays it flat across the 10 m gap to Q (top 33.0).
//   run 2 (west, upper half): Q, then four ledges 3.0 m apart to the west end; run 3 (east): three climbs, a 3.5 m gap jump with a 2.2 m rise, three climbs,
//     to r6 (top 62.2), with the sideways dome (the crane) a 3.5 m jump off its east end. The second zip ring a_ne2 takes the player up the wall's face to its top (70).
//
// Mantle rule that shapes the layout (src/open/physics.ts planMantle): the player mantles onto the HIGHEST box in a thin column in front of them, from their
// feet up to 8 m, so a ledge overhead in that column spoils the climb. Hence the depths: the ledges of the lower run are 6-8 m deep and the player climbs them
// 3-4 m out of the face; every ledge above them that is near in x is 4 m deep and lies within the first 4 m. The same holds between run 2 and run 3.
//
// Why the upper half cannot be reached without R1 (tests/open/area3-ne.test.ts proves it by sweeps): P is 10 m from Q; every lower ledge is 4 m or more below
// the upper ledge near it (a wall the player cannot climb) or 9 m or more away; a_ne1 is low and its range short, a_ne2 is 38 m above and far from P.
import type { AnchorDef, BoxDef, GroupDef, HandleDef, L10n, Look, ObjectiveDef } from '../types.ts';
import { block, deck, L, mass, part, v, type Part } from './area3-kit.ts';

/** The face of the wall: ledges stand out of it towards the south (+z). */
export const FACE_Z = -92;
/** A ledge is a box this thick (y), hanging on the face. */
export const LEDGE_THICK = 3;

export interface NeLedge {
  id: string;
  x0: number;
  x1: number;
  top: number;
  /** How far it sticks out of the face (m). */
  d: number;
  /** Which half of the climb it belongs to ('low': before R1, 'high': beyond it). */
  half: 'low' | 'high';
  look?: Look;
  label?: L10n;
}

const lo = (id: string, x0: number, x1: number, top: number, d: number, label?: L10n): NeLedge => ({ id, x0, x1, top, d, half: 'low', label });
const hi = (id: string, x0: number, x1: number, top: number, d: number, label?: L10n): NeLedge => ({ id, x0, x1, top, d, half: 'high', label });

/** The slab R1: hinged on P's west end, this long (and so is the gap to Q) and this thick; it is as deep as P (z). */
export const R1 = { length: 10, thick: 0.4, z0: -92, z1: -88, durationMs: 2400 } as const;

/** The ledges, in the order of the climb. The tops: lower half 1.4 .. 32.6, upper half 33.0 .. 62.2. */
export const NE_LEDGES: NeLedge[] = [
  // --- run 1: the lower half, east ----------------------------------------------------------------------------------------------------------
  lo('ne_s0', 44, 49, 1.4, 4, L('戸口の段', 'Doorstep')),
  lo('ne_a1', 47, 56, 3.5, 8, L('最初の張り出し', 'First ledge')),
  lo('ne_a2', 52, 61.4, 11.6, 6, L('輪で登る張り出し', 'Ledge above the first ring')),
  lo('ne_a3', 58, 67.4, 14.6, 7),
  lo('ne_a4', 63.8, 73.2, 17.6, 7),
  lo('ne_a5', 69.6, 79, 20.6, 7),
  lo('ne_a6', 75.4, 84.8, 23.6, 7),
  lo('ne_a7', 81.2, 90.6, 26.6, 7),
  lo('ne_a8', 87, 96.4, 29.6, 7, L('東の端の張り出し', 'East-end ledge')),
  lo('ne_p', 82, 92, 32.6, 4, L('折りの前の張り出し', 'Ledge before the fold')),
  // --- run 2: the upper half, west -------------------------------------------------------------------------------------------------------------
  hi('ne_q0', 62, 72, 33.0, 4, L('折りの向こうの張り出し', 'Ledge beyond the fold')),
  hi('ne_q1', 57.6, 66.4, 36.0, 7),
  hi('ne_q2', 53.2, 62, 39.0, 7),
  hi('ne_q3', 48.8, 57.6, 42.0, 7),
  hi('ne_q4', 44.4, 53.2, 45.0, 7),
  // --- run 3: east again, above run 2 ------------------------------------------------------------------------------------------------------------
  hi('ne_r1', 49.6, 58.4, 48.0, 4),
  hi('ne_r2', 55, 63.8, 51.0, 4),
  hi('ne_r3', 67.3, 76.1, 53.2, 4), // a 3.5 m gap from r2, 2.2 m up
  hi('ne_r4', 72.5, 81.3, 56.2, 4),
  hi('ne_r5', 77.7, 86.5, 59.2, 4),
  hi('ne_r6', 82.9, 91.7, 62.2, 4, L('壁の上端の下の張り出し', 'Last ledge')),
];

/** The sideways dome (a gilt box that stands for it) with the crane on its top: a 3.5 m gap from r6, 1.2 m down. */
export const NE_DOME = { id: 'ne_dome', x0: 95.2, x1: 99.5, top: 61.0, d: 4 };

/** The wall. */
export const WALL = { x0: 40, x1: 100, z0: -100, z1: FACE_Z, top: 70 };

export const ledge = (id: string): NeLedge => {
  const l = NE_LEDGES.find((x) => x.id === id);
  if (!l) throw new Error(`no ledge ${id}`);
  return l;
};

/** The stair from the stub: 14 steps of 0.4 m going east from x 34, then the street's approach (top 0). */
const STAIR = { x0: 34, n: 14, z0: -24, z1: -20 };

export function quarterNE(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const handles: HandleDef[] = [];
  const anchors: AnchorDef[] = [];
  const objectives: ObjectiveDef[] = [];

  // --- the way in: east from the hub's stub, down 5.6 m, then north along the approach to the street at the wall's foot -----------------------
  for (let k = 1; k <= STAIR.n; k++) {
    const x0 = STAIR.x0 + (k - 1);
    boxes.push(deck(`ne_st_${String(k).padStart(2, '0')}`, x0, x0 + 1, STAIR.z0, STAIR.z1, 6 - 0.4 * k, 1.5));
  }
  boxes.push(deck('ne_walk', 48, 54, -80, STAIR.z1, 0, 1.5, { label: L('街路の取り付け', 'Street approach') }));
  boxes.push(deck('ne_street', 42, 100, FACE_Z, -78, 0, 1.5, { label: L('折れた街路', 'The folded street') }));

  // --- the wall: a street folded up ------------------------------------------------------------------------------------------------------------------
  boxes.push(mass('ne_wall', WALL.x0, WALL.x1, WALL.z0, WALL.z1, WALL.top, { look: 'stone', label: L('立ち上がった街路の壁', 'The wall (the street folded up)') }));

  // --- the ledges -------------------------------------------------------------------------------------------------------------------------------------------------
  for (const l of NE_LEDGES) boxes.push(block(l.id, l.x0, l.x1, l.top - LEDGE_THICK, l.top, FACE_Z, FACE_Z + l.d, { look: l.look ?? 'stone', ...(l.label ? { label: l.label } : {}) }));
  boxes.push(block(NE_DOME.id, NE_DOME.x0, NE_DOME.x1, NE_DOME.top - LEDGE_THICK, NE_DOME.top, FACE_Z, FACE_Z + NE_DOME.d, { look: 'gilt', label: L('横向きのドーム', 'Sideways dome') }));

  // --- R1: the slab, upright on P's west end; a quarter turn (+1: the top falls to the west) lays it across the gap to Q ----------------------------------
  const p = ledge('ne_p');
  boxes.push(block('ne_slab', p.x0, p.x0 + R1.thick, p.top, p.top + R1.length, R1.z0, R1.z1, { look: 'paving', group: 'g_r1', label: L('折れる板', 'The slab') }));
  groups.push({
    id: 'g_r1',
    kind: 'turn',
    pivot: v(p.x0, p.top, (R1.z0 + R1.z1) / 2),
    axis: 'z',
    states: [0, 1],
    initial: 0,
    durationMs: R1.durationMs,
    label: L('折れる板', 'The slab'),
    stateLabels: [L('立てた板', 'Upright'), L('渡した板', 'Laid across the gap')],
  });
  // the handle is on P, 5 m from the slab's foot, at chest height over P's top
  handles.push({ id: 'h_r1', at: v(p.x0 + 5, p.top + 1.3, -90), controls: 'g_r1', label: L('板の把手', 'Slab handle') });

  // --- the rings -------------------------------------------------------------------------------------------------------------------------------------------------
  const a2 = ledge('ne_a2');
  const r6 = ledge('ne_r6');
  anchors.push(
    // a_ne1: the first zip-mantle, up the south face of a2 from a1 (8 m); it is low (11.2) and has a short range so that a pumped swing from it cannot reach the upper half
    { id: 'a_ne1', at: v(57, a2.top - 0.4, FACE_Z + a2.d + 0.6), face: [0, 0, 1], range: 9 },
    // a_ne2: the second zip-mantle, up the wall's south face from the last ledge to the wall's top (7.8 m); range 9 so that only the last ledge takes it
    { id: 'a_ne2', at: v((r6.x0 + r6.x1) / 2, WALL.top - 0.4, FACE_Z + 0.6), face: [0, 0, 1], range: 9 },
  );

  // --- the keystone on the wall's top, and the crane on the dome ----------------------------------------------------------------------------------------------
  objectives.push({ id: 'k_ne', kind: 'keystone', at: v(80, WALL.top + 1.5, -93.5), label: L('要石(壁の上端)', 'Keystone (top of the wall)') });
  objectives.push({ id: 'c_ne', kind: 'crane', at: v((NE_DOME.x0 + NE_DOME.x1) / 2, NE_DOME.top + 1, -90), label: L('折り鶴(横向きのドーム)', 'Crane (sideways dome)') });

  return part({ boxes, groups, handles, anchors, objectives });
}
