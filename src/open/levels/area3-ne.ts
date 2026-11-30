// Area 3, the NE quarter: the folded street (a vertical climb). Metres; north is -z, east is +x, y is up.
// Footprint x 30..125, z -107.5..-20 (the stair starts on the hub's stub hb_ne at z -24..-18).
//
// A street runs north from the hub, comes to a wall 70 m high (x 40..100, z -100..-92: the street folded up) and climbs it. The wall's face
// is to the south (z -92). Sideways buildings stick out of the face as LEDGES, 4-8 m deep and 3 m thick, zig-zagging up:
//   where two ledges overlap in x the rise is a jump and a mantle (2.9-3.2 m, the envelope's limit is 3.61); where they do not, a sideways jump
//   (a 3.5 m walk gap, 1.2 m up; once a 6.0 m sprint gap, 1 m up).
//   The lower half runs east: a doorstep, a ledge, the first zip ring a_ne1 (8 m up, the ring is low so that no pumped swing from it can reach the upper half),
//   a run of ledges to the east end, and the ledge P (top 32.9).
//   The fold R1 (g_r1): a 10 m slab stands upright on P's west end; a quarter turn lays it flat across the 10 m gap to Q (top 33.3, the first ledge of the upper half).
//   The upper half climbs back west to ledge q11 (top 63), with a sideways dome on the way (the crane), and the second zip ring a_ne2 takes the player 7 m up the face to the wall's top (70), with the keystone.
//
// Why the upper half cannot be reached without R1 (tests/open/area3-ne.test.ts proves it by sweeps): P is 10 m from Q; every lower ledge is 4 m or more below
// the upper ledge next to it (a wall the player cannot climb) or 9 m or more away; the rings are too low (a_ne1) or too far (a_ne2).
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

/** P's west end is where the slab R1 is hinged; the slab is this long and so is the gap to Q. */
export const R1 = { length: 10, thick: 0.4, z0: -92, z1: -88, durationMs: 2400 } as const;

/** The ledges, in the order of the climb. The tops: lower half 1.4 .. 32.9, upper half 33.3 .. 63. */
export const NE_LEDGES: NeLedge[] = [
  // --- the lower half (east) ---------------------------------------------------------------------------------------------------------------
  lo('ne_s0', 44, 49, 1.4, 4, L('戸口の段', 'Doorstep')),
  lo('ne_a1', 47, 56, 3.5, 8, L('最初の張り出し', 'First ledge')),
  lo('ne_a2', 52, 61, 11.6, 6, L('輪で登る張り出し', 'Ledge above the first ring')),
  lo('ne_a3', 58, 67, 14.5, 6),
  lo('ne_a4', 73, 82, 15.5, 6, L('全力で跳ぶ張り出し', 'Sprint ledge')), // a 6.0 m gap from a3: a sprint
  lo('ne_a5', 79, 88, 18.4, 6),
  lo('ne_a6', 85, 94, 21.3, 6),
  lo('ne_a7', 89, 98, 24.2, 6),
  lo('ne_a8', 85, 94, 27.1, 6),
  lo('ne_a9', 90, 99, 30.0, 6),
  lo('ne_p', 86, 96, 32.9, 6, L('折りの前の張り出し', 'Ledge before the fold')),
  // --- the upper half (middle and west) ---------------------------------------------------------------------------------------------------------
  hi('ne_q0', 66, 76, 33.3, 6, L('折りの向こうの張り出し', 'Ledge beyond the fold')),
  hi('ne_q1', 58, 68, 36.2, 7),
  hi('ne_q2', 45, 54.5, 37.4, 6), // a 3.5 m gap from q1
  hi('ne_q3', 41.5, 50, 40.4, 7),
  hi('ne_q4', 45, 54, 43.4, 6),
  hi('ne_q5', 51, 60, 46.4, 6),
  hi('ne_q6', 57, 66, 49.4, 7),
  hi('ne_q7', 69.5, 78.5, 50.6, 6), // a 3.5 m gap from q6
  hi('ne_q8', 76, 85, 53.6, 6),
  hi('ne_q9', 69, 78, 56.6, 6),
  hi('ne_q10', 62, 71, 59.8, 6),
  hi('ne_q11', 56, 65, 63.0, 7, L('壁の上端の下の張り出し', 'Last ledge')),
];

/** The sideways dome (a gilt box that stands for it) with the crane on its top: a 3 m gap from q8, 2.7 m up. */
export const NE_DOME = { id: 'ne_dome', x0: 88, x1: 94, top: 56.3, d: 6 };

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

  // --- R1: the slab, upright on P's west end; a quarter turn lays it across the gap to Q ----------------------------------------------------------------
  const p = ledge('ne_p');
  const q0 = ledge('ne_q0');
  boxes.push(block('ne_r1', p.x0, p.x0 + R1.thick, p.top, p.top + R1.length, R1.z0, R1.z1, { look: 'paving', group: 'g_r1', label: L('折れる板', 'The slab') }));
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
  handles.push({ id: 'h_r1', at: v(p.x0 + 5, p.top + 1.3, -89), controls: 'g_r1', label: L('板の把手', 'Slab handle') });
  void q0;

  // --- the rings -------------------------------------------------------------------------------------------------------------------------------------------------
  const a2 = ledge('ne_a2');
  const q11 = ledge('ne_q11');
  anchors.push(
    // a_ne1: the first zip-mantle, up the south face of a2 from a1 (8 m); it is low (11.2) and has a short range so that a pumped swing from it cannot reach the upper half
    { id: 'a_ne1', at: v(56.5, a2.top - 0.4, FACE_Z + a2.d + 0.6), face: [0, 0, 1], range: 9 },
    // a_ne2: the second zip-mantle, up the wall's south face from the last ledge to the wall's top (7 m); range 9 so that only the last ledge takes it
    { id: 'a_ne2', at: v(60.5, WALL.top - 0.4, FACE_Z + 0.6), face: [0, 0, 1], range: 9 },
  );
  void q11;

  // --- the keystone on the wall's top, and the crane on the dome ----------------------------------------------------------------------------------------------
  objectives.push({ id: 'k_ne', kind: 'keystone', at: v(70, WALL.top + 1.5, -93.5), label: L('要石(壁の上端)', 'Keystone (top of the wall)') });
  objectives.push({ id: 'c_ne', kind: 'crane', at: v((NE_DOME.x0 + NE_DOME.x1) / 2, NE_DOME.top + 1, -89), label: L('折り鶴(横向きのドーム)', 'Crane (sideways dome)') });

  return part({ boxes, groups, handles, anchors, objectives });
}
