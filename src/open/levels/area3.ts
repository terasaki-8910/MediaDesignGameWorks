// Area 3 of FOLD / CITY: the open world. Metres; north is -z, east is +x, y is up. Docs: docs/design/area3.md.
//
// This file is built from parts, one function per place, so a part can be changed without touching the others:
//   arrival()   the spawn deck, the stepped bridge, the teaching pieces beside it            (south, z 24..86)
//   hub()       the plaza round the spire, the four corner bridges, the spire as a landmark   (centre)
//   quarterNW() the fold workshop: drawbridge D, turntable T, tower, arm A, shutter S         (x -112..-30, z -107..-24)
//   quarterSE() the rooftop avenue: roofs, a swing, a sprint gap, two zip-mantles, a spiral   (x 24..110, z 18..92)
//   quarterSW() (area3-sw.ts) the canal and the lock: sliders, lifts, a pusher               (x -125..-30, z 18..92.5)
//   quarterNE() (area3-ne.ts) the folded street: a wall of ledges, one fold                  (x 30..125, z -107.5..-20)
//   spire()     the helix of stair flights round the spire, from the plaza to the crown
// The level has four keystones (k_nw, k_se, k_sw, k_ne), eight paper cranes and one goal on the crown, which asks for all four keystones.
//
// Design rules (src/open/envelope.ts, pinned by tests/open/envelope.test.ts):
//   walk gap <= 4.0 m, sprint gap 5.6-6.6 m at the same height (5.2 m when the far roof is 3 m higher: measured by the sweep in
//   tests/open/area3-se.test.ts), a gap that needs a thread or a fold >= 9.0 m, a climb <= 1.4 m from the ground or
//   <= 3.3 m with a jump, a wall meant to stop the player >= 4.0 m, stair risers <= 0.45 m.
// Placement: a tall mass is a box whose bottom is at y = -40 (the renderer carries it down to the city); a thin deck gets
//   piers from the renderer; a pole or a chimney stands on a roof. The footprint stays within x -125..125, z -107.5..92.5.
// Box coordinates are for state index 0 of their group (every group below starts at index `initial`, which is 0 where noted).
import type { AnchorDef, BoxDef, GoalDef, GroupDef, HandleDef, LevelDef, ObjectiveDef, V3 } from '../types.ts';
import { block, deck, L, mass, part, stairZ, v, type Part } from './area3-kit.ts';
import { quarterNE } from './area3-ne.ts';
import { quarterSW } from './area3-sw.ts';

// =====================================================================================================================
// Arrival (south). The spawn deck (top 10), a stepped bridge down to the hub (top 6), and small optional teaching pieces
// beside it on the west side: a 1.2 m wall, a 3 m gap, a ring over a side gap, an arch with a ring on its top.
// =====================================================================================================================

/** The bridge's steps: step i (1..10) is z -4.6 i + 70 .. -4.6 (i - 1) + 70, top 10 - 0.4 i. */
const BRIDGE = { x0: -3, x1: 3, zStart: 70, n: 10, tread: 4.6, riser: -0.4, top0: 10 };

function arrival(): Part {
  const boxes: BoxDef[] = [];
  boxes.push(deck('arr', -8, 8, 70, 86, 10, 1.5, { label: L('到着の台', 'Arrival deck') }));
  boxes.push(...stairZ({ id: 'ab', x0: BRIDGE.x0, x1: BRIDGE.x1, z: BRIDGE.zStart, dir: -1, n: BRIDGE.n, tread: BRIDGE.tread, from: BRIDGE.top0, riser: BRIDGE.riser }));

  // --- teaching pieces on the west side, a short trail from step 3 (top 8.8) ----------------------------------------
  // tw_1: the side deck, flush with bridge step 3; tw_wall: a 1.2 m wall across it (a jump clears it, or a mantle from the ground).
  boxes.push(deck('tw_1', -12, -3, 56.2, 60.8, 8.8));
  boxes.push(block('tw_wall', -9, -7, 8.8, 10.0, 56.2, 60.8));
  // tw_2: across a 3 m gap (a walking jump).
  boxes.push(deck('tw_2', -21, -15, 56.2, 60.8, 8.8));
  // tw_3: across an 11.2 m gap to the north (needs the ring a_side: a swing, or a zip and a pop).
  boxes.push(deck('tw_3', -24, -14, 35, 45, 8.8));
  // the arch at tw_3's north edge: two piers and a lintel whose top (17) carries the crane; a_arch zips up to it.
  boxes.push(mass('tw_pier_w', -23, -21, 33, 35, 14.8));
  boxes.push(mass('tw_pier_e', -17, -15, 33, 35, 14.8));
  boxes.push(block('tw_lintel', -23, -15, 14.8, 17, 33, 35, { label: L('アーチ', 'Arch') }));

  // --- the crane under the bridge: a ledge 4.8 m below step 7, with a way out (three 1.2 m steps up to the bridge) ----
  boxes.push(deck('tu_ledge', -9, 19, 36, 46, 2.4));
  boxes.push(mass('tu_v1', 10, 13.5, 38, 42, 3.6));
  boxes.push(mass('tu_v2', 6.5, 10, 38, 42, 4.8));
  boxes.push(mass('tu_v3', 3, 6.5, 38, 42, 6.0));

  // the trail's floor, 6.4 m below its decks: it catches a fall, and joins the ledge under the bridge (same level), so the way back up is the three steps
  boxes.push(deck('tt_floor', -26, -9, 30, 64, 2.4, 2));

  const anchors: AnchorDef[] = [
    // a swing over the 11.2 m side gap between tw_2 and tw_3 (teaches the thread; its zip pops across too)
    { id: 'a_side', at: v(-18, 18, 50.6) },
    // a zip-mantle to the arch's top: 0.4 below the lintel's top edge (17), 0.6 out from its south face (z 35)
    { id: 'a_arch', at: v(-19, 16.6, 35.6), face: [0, 0, 1] },
  ];
  const objectives: ObjectiveDef[] = [
    { id: 'c_arch', kind: 'crane', at: v(-19, 18, 34), label: L('折り鶴(アーチ)', 'Crane (arch)') },
    { id: 'c_under', kind: 'crane', at: v(0, 3.4, 41), label: L('折り鶴(橋の下)', 'Crane (under the bridge)') },
  ];
  return part({ boxes, anchors, objectives });
}

// =====================================================================================================================
// Hub (centre). The plaza (top 6) round the spire; a bridge leaves each corner for a quarter.
// =====================================================================================================================

function hub(): Part {
  const boxes: BoxDef[] = [];
  boxes.push(deck('plaza', -24, 24, -24, 24, 6, 1.5, { label: L('尖塔の広場', 'Spire plaza') }));
  // the spire: the shaft (top 84) and the crown (85); its ascent is spire() below
  boxes.push(mass('spire', -5, 5, -5, 5, 84, { look: 'stone', label: L('尖塔', 'The spire') }));
  boxes.push(block('crown', -8, 8, 84, 85, -8, 8, { look: 'paving', label: L('尖塔の頂', 'Spire crown') }));
  // NE corner: the stub the folded street's stair starts on (area3-ne.ts)
  boxes.push(deck('hb_ne', 24, 34, -24, -18, 6));
  // SW corner: the stub the canal's stair starts on (area3-sw.ts)
  boxes.push(deck('hb_sw', -34, -24, 18, 24, 6));
  return part({ boxes });
}

/** The goal stands on the crown. It asks for all four keystones. */
const GOAL: GoalDef = { at: v(0, 85, 0), radius: 2.5, requires: 4 };

// =====================================================================================================================
// NW: the fold workshop. A yard (top 6) -> drawbridge D over a 12 m void -> landing P_E -> turntable T (a stair up 6 m)
// -> tower ledge L1 (top 12) -> jump + mantle blocks B1..B3 -> arm pillar P (top 24) -> arm A (a quarter turn) -> terrace
// L2 (top 24) -> shutter S (its handle is on L1) -> the keep: a hollow tower whose courtyard is climbed by jump + mantle
// columns round two walls, a sprint gap on a narrow ledge, and a last mantle onto the wall-walk -> the keystone (top 48).
//
// The tower stands in a 20 x 24 m footprint, x -108.4..-88.4 and z -65..-41 (every box from L1 up; the arm at rest sticks out west). North is up:
//
//   z -65 +---------------------------+-----------------------------+
//         | L2 (24), 8.4 m deep       |  the keep: base 24, walls to 48, a courtyard of 10 x 14 m;
//   z -56.6 |   (the arm's tip lands here) |  its door (S) is in the west wall, z -59.6..-56.6
//         +---------------------------+                             |
//         | the slot: void, the arm   |                             |
//         | lies in it once turned    |                             |
//   z -47 +---------------------------+-----------------------------+
//         | P 24 | b3 21 | b2 18 | b1 15 |         L1 (12)          |   the south band, 6 m deep: the way up, walking west
//   z -41 +------------------------------------------------------+
//         x -108.4                    -102.4                       -88.4
// ======================================================================================================================

/** The turntable T: a 12 m square deck, centre (-78.5, -44), with a 1.4 m wide stair of 15 steps rising 6 m. */
const T = { cx: -78.5, cz: -44, half: 6, steps: 15, tread: 0.8, riser: 0.4, stairW: 1.4 };
/** The tower's west face (x of the keep's outer west wall), the west edge of L1, and the east edge of L1 and of the keep: 9.9 m from T's centre. */
const TOWER_W = -102.4;
const L1_W = -96.4;
const L1_E = -88.4;
/** The arm A pivots at the top centre of the pillar P; at rest it points west, over nothing; a quarter turn points it north across the slot. */
const ARM = { px: -105.4, pz: -44, reach: 12.4, back: 1.5, width: 3 };
/** The keep: the courtyard's walls (2 m thick) and the door of S. */
const KEEP = { x0: TOWER_W, x1: L1_E, z0: -65, z1: -47, wall: 2, top: 48, floor: 24 };
/** The door in the west wall (z range) and its height. */
const DOOR = { z0: -59.6, z1: -56.6, h: 4.5, slab: 2.7 };

function quarterNW(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const handles: HandleDef[] = [];
  const objectives: ObjectiveDef[] = [];

  // --- the way in: an L-shaped bridge from the plaza's NW corner to the yard -------------------------------------------
  boxes.push(deck('nw_k1', -40, -24, -24, -18, 6));
  boxes.push(deck('nw_k2', -40, -34, -34, -24, 6));
  boxes.push(deck('nw_yard', -52, -34, -54, -34, 6, 1.5, { label: L('折り工房の庭', 'Workshop yard') }));

  // --- D: the drawbridge, hinged on the yard's west edge (x -52, y 6). Raised: a 12 m deck standing upright. ---------
  boxes.push(block('nw_d', -52.6, -52, 6, 18, -46, -42, { look: 'paving', group: 'g_d', label: L('跳ね橋', 'Drawbridge') }));
  groups.push({
    id: 'g_d',
    kind: 'turn',
    pivot: v(-52, 6, -44),
    axis: 'z',
    states: [0, 1],
    initial: 0,
    durationMs: 1800,
    label: L('跳ね橋', 'Drawbridge'),
    stateLabels: [L('上げた橋', 'Raised'), L('下ろした橋', 'Lowered')],
  });
  handles.push({ id: 'h_d', at: v(-50.5, 7.3, -48.5), controls: 'g_d', label: L('跳ね橋の把手', 'Drawbridge handle') });

  // --- P_E: the landing across the void, and T's ring of platforms ---------------------------------------------------------
  boxes.push(deck('nw_pe', -70, -64, -50, -38, 6, 1.5, { label: L('回転台の前庭', 'Turntable landing') }));
  // T: the deck and, at state 0, a stair whose HIGH end faces east (away from the tower): state 2 turns it to face the tower.
  const { cx, cz, half } = T;
  boxes.push(deck('nw_t', cx - half, cx + half, cz - half, cz + half, 6, 1, { look: 'paving', group: 'g_t', label: L('回転台', 'Turntable') }));
  for (let k = 1; k <= T.steps; k++) {
    const x0 = cx - half + T.tread * (k - 1);
    boxes.push(block(`nw_t_s${String(k).padStart(2, '0')}`, x0, x0 + T.tread, 6, 6 + T.riser * k, cz - T.stairW / 2, cz + T.stairW / 2, { look: 'stone', group: 'g_t' }));
  }
  groups.push({
    id: 'g_t',
    kind: 'turn',
    pivot: v(cx, 5.5, cz),
    axis: 'y',
    states: [0, 1, 2, 3],
    initial: 0,
    durationMs: 1800,
    label: L('回転台', 'Turntable'),
    stateLabels: [L('階段は東向き(橋の側)', 'Stair faces east (the bridge)'), L('階段は北向き', 'Stair faces north'), L('階段は西向き(塔の側)', 'Stair faces west (the tower)'), L('階段は南向き', 'Stair faces south')],
  });
  handles.push({ id: 'h_t', at: v(-66.5, 7.3, -40.5), controls: 'g_t', label: L('回転台の把手', 'Turntable handle') });

  // --- the workshop floor, 6 m below the yard: it catches a fall, holds the crane under T's stair, and its way back up leads to the
  // YARD (the side the player started from), four 1.2 m steps beside the yard's south face. It must not lead to P_E: that would be a way round D.
  boxes.push(deck('nw_floor', L1_W, -46, -60, -22, 0, 2, { look: 'stone', label: L('工房の床', 'Workshop floor') }));
  boxes.push(mass('nw_c1', -52, -46, -25, -22, 1.2));
  boxes.push(mass('nw_c2', -52, -46, -28, -25, 2.4));
  boxes.push(mass('nw_c3', -52, -46, -31, -28, 3.6));
  boxes.push(mass('nw_c4', -52, -46, -34, -31, 4.8));
  objectives.push({ id: 'c_nw', kind: 'crane', at: v(cx, 1, cz), label: L('折り鶴(回転台の下)', 'Crane (under the turntable)') });

  // --- the south band: L1 (top 12) the stair of T reaches, then jump + mantle blocks of 3 m west to the arm pillar P ----------------
  // L1 is 3.9 m from the stair's top. S's handle is on it, 12 m below the shutter.
  boxes.push(mass('nw_l1', L1_W, L1_E, -47, -41, 12, { look: 'paving', label: L('塔の低い張り出し', 'Tower ledge L1') }));
  boxes.push(mass('nw_b1', L1_W - 2, L1_W, -47, -41, 15));
  boxes.push(mass('nw_b2', L1_W - 4, L1_W - 2, -47, -41, 18));
  boxes.push(mass('nw_b3', TOWER_W, TOWER_W + 2, -47, -41, 21));
  boxes.push(mass('nw_p', TOWER_W - 6, TOWER_W, -47, -41, 24, { label: L('腕の柱', 'Arm pillar') }));

  // --- A: the arm on the pillar. State 0 points west over the void; a quarter turn points it north across the slot at L2 -----------
  boxes.push(
    block('nw_arm', ARM.px - ARM.reach, ARM.px + ARM.back, 24, 24.4, ARM.pz - ARM.width / 2, ARM.pz + ARM.width / 2, { look: 'brass', group: 'g_a', label: L('腕', 'Arm') }),
  );
  groups.push({
    id: 'g_a',
    kind: 'turn',
    pivot: v(ARM.px, 24, ARM.pz),
    axis: 'y',
    states: [0, -1],
    initial: 0,
    durationMs: 2200,
    label: L('腕', 'Arm'),
    stateLabels: [L('腕は西向き', 'Arm points west'), L('腕は北向き(テラスへ)', 'Arm points north (to the terrace)')],
  });
  handles.push({ id: 'h_a', at: v(-104.2, 25.3, -46), controls: 'g_a', label: L('腕の把手', 'Arm handle') });

  // --- L2, the keep and S -------------------------------------------------------------------------------------------------------------
  const l2z1 = ARM.pz - ARM.reach - 0.2; // the arm's tip is 0.2 m short of L2's south face
  boxes.push(mass('nw_l2', TOWER_W - 6, TOWER_W, KEEP.z0, l2z1, 24, { look: 'paving', label: L('塔のテラス', 'Upper terrace L2') }));
  // the base of the keep: 14 x 18 m, top 24 (the courtyard's floor); the walls stand on it
  boxes.push(mass('nw_base', KEEP.x0, KEEP.x1, KEEP.z0, KEEP.z1, 24, { label: L('塔の土台', 'Tower base') }));
  const { x0, x1, z0, z1, wall: wt, top: kt } = KEEP;
  boxes.push(block('nw_kw_n', x0, x1, 24, kt, z0, z0 + wt, { label: L('塔の壁(北)', 'Keep wall (north)') }));
  boxes.push(block('nw_kw_s', x0, x1, 24, kt, z1 - wt, z1));
  boxes.push(block('nw_kw_e', x1 - wt, x1, 24, kt, z0 + wt, z1 - wt));
  // the west wall has the door: S's slab fills it (4.5 m high; the lintel above it keeps the wall whole)
  boxes.push(block('nw_kw_w_n', x0, x0 + wt, 24, kt, z0 + wt, DOOR.z0));
  boxes.push(block('nw_kw_w_s', x0, x0 + wt, 24, kt, DOOR.z1, z1 - wt));
  boxes.push(block('nw_kw_w_lin', x0, x0 + wt, 24 + DOOR.h, kt, DOOR.z0, DOOR.z1));
  // S: a 2.7 m slab across the 3 m door (0.3 m of clearance for its sweep, too narrow to pass), flush with the wall's outer face, hinged on the door's north
  // jamb; open (a quarter turn the other way, -1) = lying along the wall over L2, 2.7 m out, at the door's north edge.
  boxes.push(block('nw_s', x0, x0 + 0.6, 24, 24 + DOOR.h, DOOR.z0, DOOR.z0 + DOOR.slab, { look: 'brass', group: 'g_s', label: L('シャッター', 'Shutter') }));
  groups.push({
    id: 'g_s',
    kind: 'turn',
    pivot: v(x0, 24, DOOR.z0),
    axis: 'y',
    states: [0, -1],
    initial: 0,
    durationMs: 1400,
    label: L('シャッター', 'Shutter'),
    stateLabels: [L('閉', 'Closed'), L('開', 'Open')],
  });
  handles.push({ id: 'h_s', at: v(-92, 13.3, -45), controls: 'g_s', label: L('シャッターの把手(下の張り出し)', 'Shutter handle (on the lower ledge)') });

  // --- inside the keep: a courtyard x -100.4..-90.4, z -63..-49, floor 24. Columns of 3 m rises: up the east wall going south (27, 30, 33, 36), then
  // west along the south wall (39, 42); a narrow ledge (1.8 m) north along the west wall with a 6 m sprint gap; a last column (45) against the
  // north wall; the wall-walk (48) and the keystone at its east end.
  const cx0 = x0 + wt; // -100.4
  const cx1 = x1 - wt; // -90.4
  const cz0 = z0 + wt; // -63
  const cz1 = z1 - wt; // -49
  const col = (id: string, ax0: number, ax1: number, az0: number, az1: number, top: number): void => {
    boxes.push(block(id, ax0, ax1, 24, top, az0, az1));
  };
  col('nw_kp_1', cx1 - 2, cx1, cz0, -55.5, 27);
  col('nw_kp_2', cx1 - 2, cx1, -55.5, -53.5, 30);
  col('nw_kp_3', cx1 - 2, cx1, -53.5, -51.5, 33);
  col('nw_kp_4', cx1 - 2, cx1, -51.5, cz1, 36);
  col('nw_kp_5', cx1 - 4, cx1 - 2, -51.5, cz1, 39);
  col('nw_kp_6', cx0, cx1 - 4, -51.5, cz1, 42);
  col('nw_kp_n1', cx0, cx0 + 1.8, -55.5, -51.5, 42); // the narrow ledge: 4 m, then a 6 m gap
  col('nw_kp_n2', cx0, cx0 + 1.8, cz0, -61.5, 42); // 1.5 m beyond the gap, against the north wall
  col('nw_kp_8', cx0 + 1.8, cx0 + 3.8, cz0, -61.5, 45);
  // the keystone stands 2 m above the wall-walk (48), at its east end, so that it shows over the edge from the spawn, 180 m away
  objectives.push({ id: 'k_nw', kind: 'keystone', at: v(-89.4, 50, -64), label: L('要石(工房の塔)', 'Keystone (workshop tower)') });

  return part({ boxes, groups, handles, objectives });
}

// =====================================================================================================================
// SE: the rooftop avenue. Roofs 8, 10.5, 13, 16 -> a 12 m avenue crossed on a swing (ring on a lamp bracket) -> roof 18
// -> a sprint gap with a mantle to roof 21 -> a zip-mantle over a gap of 9+ m to the dome tower (26) -> a second
// zip-mantle to the drum (34) -> a spiral of 1.4 m steps to the lantern (40) with the keystone.
// =====================================================================================================================

/**
 * The x of the lamp ring over the avenue. A swing can be pumped (7 m/s^2 along the stick, up to 28 m/s) and reeled in by tapping, and a
 * pumped swing reaches 25 m or more from its ring. The ring is therefore at the west end of the avenue, 32 m from roof 6 and 28 m from
 * the dome tower, where a pumped swing lands on roof 5 and nowhere beyond it (tests/open/area3-se.test.ts keeps the sweep); with the
 * ring at x 76-82 a pumped swing also reached roof 6 and the dome, and skipped the sprint gap and the first zip.
 */
const LAMP_X = 66.5;

function quarterSE(): Part {
  const boxes: BoxDef[] = [];
  const anchors: AnchorDef[] = [];
  const objectives: ObjectiveDef[] = [];

  // --- the way in: east from the plaza's SE corner, south, then five steps up onto the first roof -------------------
  boxes.push(deck('se_k1', 24, 38, 18, 24, 6));
  boxes.push(deck('se_k2', 32, 38, 24, 40, 6));
  boxes.push(...stairZ({ id: 'se_st', x0: 32, x1: 38, z: 40, dir: 1, n: 5, tread: 1, from: 6, riser: 0.4 }));

  // --- the street, 6 m under roof 1: it catches a fall anywhere in the quarter, and its only way up is four 1.2 m steps to roof 1 ---------------------
  // (every roof is 6 m or more above it, so it is no way round: the way up leads to the first roof, where the quarter starts)
  boxes.push(deck('se_street', 30, 110, 44, 92, 2, 2, { look: 'stone', label: L('大通りの下の街路', 'Street level') }));
  boxes.push(mass('se_sc1', 30, 32.5, 60, 63, 3.2));
  boxes.push(mass('se_sc2', 32.5, 35, 60, 63, 4.4));
  boxes.push(mass('se_sc3', 35, 37.5, 60, 63, 5.6));
  boxes.push(mass('se_sc4', 37.5, 40, 60, 63, 6.8));

  // --- roofs: 8 / 10.5 / 13 / 16 ----------------------------------------------------------------------------------------------
  boxes.push(mass('se_r1', 30, 40, 45, 60, 8, { look: 'paving', label: L('屋根 1', 'Roof 1') }));
  boxes.push(mass('se_r2', 43, 52, 45, 60, 10.5, { look: 'paving', label: L('屋根 2', 'Roof 2') })); // 3.0 m gap, 2.5 m up
  boxes.push(mass('se_r3', 52, 61, 45, 58, 13, { look: 'paving', label: L('屋根 3', 'Roof 3') })); // touching R2: a 2.5 m wall
  boxes.push(mass('se_r4', 63, 77, 45, 62, 16, { look: 'paving', label: L('屋根 4', 'Roof 4') })); // 2.0 m gap, 3.0 m up
  // a chimney on roof 2 (3 m: jump + mantle) carries a crane
  boxes.push(mass('se_chim', 46, 48, 48, 50, 13.5, { look: 'stone', label: L('煙突', 'Chimney') }));
  objectives.push({ id: 'c_chim', kind: 'crane', at: v(47, 14.5, 49), label: L('折り鶴(煙突)', 'Crane (chimney)') });

  // --- the avenue: roof 4's south edge z 62, roof 5's north edge z 74 (12 m). The lamp bracket stands in roof 4's SW corner and reaches over the avenue. ---
  // The ring is 12 m above the roof and 3.6 m out: high enough for a swing that crosses 12 m, near enough that a zip and a pop falls short.
  // The pole is at the corner, not under the ring, so that nothing stands between the ring and a player anywhere on the roof's south part.
  boxes.push(block('se_pole', 63, 63.6, 16, 28.8, 61.4, 62, { look: 'brass', label: L('街灯', 'Lamp') }));
  boxes.push(block('se_arm', 63, 63.6, 28.4, 28.8, 61.4, 66, { look: 'brass' }));
  boxes.push(block('se_arm_e', 63.6, LAMP_X + 0.5, 28.4, 28.8, 65.4, 66, { look: 'brass' }));
  // a_lamp: the one way across the avenue: swing from the bracket and let go on the far side, where a mantle catches roof 5's face (a pumped swing lands on roof 5 too and goes no further)
  anchors.push({ id: 'a_lamp', at: v(LAMP_X, 28, 65.7) });
  // the balcony under the bracket: 1.2 m below roof 4's top (a mantle back up), with a crane; a swing that dips too low lands here
  boxes.push(deck('se_balc', LAMP_X - 3.5, LAMP_X + 2.5, 62, 66, 14.8, 1.5, { look: 'paving' }));
  objectives.push({ id: 'c_balc', kind: 'crane', at: v(LAMP_X, 15.8, 64), label: L('折り鶴(街灯の下)', 'Crane (under the lamp)') });

  boxes.push(mass('se_r5', 60, 94, 74, 90, 18, { look: 'paving', label: L('屋根 5', 'Roof 5') }));
  // a sprint gap of 5.2 m, 3.0 m up (measured: sprint + mantle reaches 5.6 m for a 3 m rise, walking only 3.8 m)
  boxes.push(mass('se_r6', 99.2, 110, 74, 90, 21, { look: 'paving', label: L('屋根 6', 'Roof 6') }));

  // --- the dome tower (26), 9.4 m north of roof 6 ----------------------------------------------------------------------------------
  boxes.push(mass('se_dome', 94, 110, 44, 64.6, 26, { look: 'stone', label: L('ドームの塔', 'Dome tower') }));
  // a_dome: the first zip-mantle, roof 6 over 9.4 m to the dome's roof (0.4 below its edge, 0.6 out); range 12 m, not 30, so roofs 4 and 5 cannot take it and skip the sprint gap; a pumped swing on it also reaches the dome (an expert alternative to the zip, the same place)
  anchors.push({ id: 'a_dome', at: v(105, 25.6, 65.2), face: [0, 0, 1], range: 12 });
  // --- the drum (34) on the dome's roof; its ring is on the north face, hidden from every roof below -----------------------------
  boxes.push(mass('se_drum', 98, 108, 50, 60, 34, { look: 'stone', label: L('太鼓胴', 'Drum') }));
  // a_drum: the second zip-mantle, from the dome's north strip up the drum's north face (0.4 below its edge, 0.6 out); range 12 m, so only the dome roof and the drum take it; a pumped swing on it also reaches the drum (an expert alternative to the zip, the same place)
  anchors.push({ id: 'a_drum', at: v(99.5, 33.6, 49.4), face: [0, 0, -1], range: 12 });

  // --- the lantern (40) and the spiral: four 1.4 m steps round it, then a 0.4 m step up onto the top --------------------
  boxes.push(mass('se_lantern', 101, 105, 53, 57, 40, { look: 'gilt', label: L('頂塔', 'Lantern') }));
  boxes.push(mass('se_sp1', 101, 105, 50, 53, 35.4));
  boxes.push(mass('se_sp2', 105, 108, 50, 56, 36.8));
  boxes.push(mass('se_sp3', 105, 108, 56, 60, 38.2));
  boxes.push(mass('se_sp4', 101, 105, 57, 60, 39.6));
  objectives.push({ id: 'k_se', kind: 'keystone', at: v(103, 41, 55), label: L('要石(頂塔)', 'Keystone (lantern)') });

  return part({ boxes, anchors, objectives });
}

// =====================================================================================================================
// The spire's ascent (the finale): a square helix of stair flights and landings round the shaft, from the plaza (6) to the crown (85).
//
// The helix lies in a ring 3 m wide round the shaft (the shaft is 5 m from the axis, the ring ends at 8 m). It has 20 SIDES, five loops of
// four (south going east, east going north, north going west, west going south); each side is 16 m long with its end corner, and is one
// of the SECTIONS of SPIRE_SIDES:
//   p   plain: a flight of 10 steps (0.45 m rise, 0.5 m tread: 4.5 m up) in the first half and a landing in the second, the corner included
//   W   a walk gap: the landing has a 3.5 m gap before the corner (a walking jump crosses 4.0 m)
//   S   a sprint gap on narrow treads: no flight, treads 1.6 m wide, a 6 m gap in the middle of the side (6 m at the same height: sprint only)
//   K   a clock: no flight; a block slides along the side and lifts 4.5 m (10 m between the corners: nothing else crosses)
//   X   a swing: no flight; the 10 m between the corners are missing, and a ring hangs from an outrigger over the middle of the gap
//       (a pendulum cannot turn the 90 degrees round the shaft's corner, so the swing runs straight along a side)
// Only the first flight (side 0) is a turn group, folded up against the plaza until the handle at the base is turned (it needs the four
// keystones): without it the first landing is 4.5 m above the plaza, and nothing else lets the player onto the helix. A fall from a broken
// section lands on the loop below, which is solid under every gap (tests/open/area3-spire.test.ts drops the player from every gap).
// The crown (85) is above the last landing (78): a zip-mantle on the crown's face takes the player up.
// =====================================================================================================================

export type SpireSection = 'p' | 'W' | 'S' | 'K' | 'X';
/** The 20 sides, in the order they are climbed. */
export const SPIRE_SIDES: SpireSection[] = ['p', 'W', 'p', 'p', 'S', 'p', 'X', 'p', 'p', 'p', 'p', 'W', 'p', 'K', 'S', 'p', 'X', 'p', 'p', 'p'];
/** The ring, the flights and the decks of the helix (metres). */
export const SPIRE = { lo: 5, hi: 8, rise: 4.5, steps: 10, tread: 0.5, plaza: 6, stepThick: 1.2, deckThick: 1.5, narrow: 1.6, walkGap: 3.5, sprintGap: 6, shuttle: 3, dock: 0.3 };
/** Which way the helix goes along side k (a unit step in x, z). */
export const SPIRE_DIR: [number, number][] = [[1, 0], [0, -1], [-1, 0], [0, 1]];
/** The height of the helix after each side (the first flight rises from the plaza). */
export function spireHeights(): number[] {
  const out: number[] = [];
  let h = SPIRE.plaza;
  for (const s of SPIRE_SIDES) {
    if (s === 'p' || s === 'W' || s === 'K') h += SPIRE.rise;
    out.push(Math.round(h * 1e6) / 1e6);
  }
  return out;
}

/** The x/z rectangle of a piece on side `side` (0 south, 1 east, 2 north, 3 west): `t` runs along the way up (-8 to 8), `w` across the ring (5 to 8). */
export function spireRect(side: number, t0: number, t1: number, w0 = SPIRE.lo, w1 = SPIRE.hi): { x0: number; x1: number; z0: number; z1: number } {
  switch (((side % 4) + 4) % 4) {
    case 0:
      return { x0: t0, x1: t1, z0: w0, z1: w1 };
    case 1:
      return { x0: w0, x1: w1, z0: -t1, z1: -t0 };
    case 2:
      return { x0: -t1, x1: -t0, z0: -w1, z1: -w0 };
    default:
      return { x0: -w1, x1: -w0, z0: t0, z1: t1 };
  }
}

/** The plaza-level pivot of the first flight (the low end of its lowest step) and the handle that turns it. */
const SP_PIVOT = v(-8, 6, 6.5);
/** How high over the landing the swing rings hang (the beam of the outrigger is 0.5 m above). */
const RING_UP = 6.5;
/** The height of the rails along the outer edge of the helix (m). */
const RAIL = 1.7;

function spire(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const handles: HandleDef[] = [];
  const anchors: AnchorDef[] = [];
  const objectives: ObjectiveDef[] = [];
  const { rise, steps, tread, stepThick, deckThick, narrow } = SPIRE;
  const riser = rise / steps;
  const id2 = (n: number): string => String(n).padStart(2, '0');

  let h = SPIRE.plaza;
  SPIRE_SIDES.forEach((sec, s) => {
    const side = s % 4;
    let rails = 0;
    /** A rail along the outer edge (a 0.3 m wall of 1.7 m: above the 1.55 m a walking player mantles, so that nobody leaves the helix by accident), from loop 1 up. */
    const rail = (t0: number, t1: number, y0: number, y1: number, w0 = SPIRE.hi - 0.3): void => {
      if (s < 4) return;
      const r = spireRect(side, t0, t1, w0, SPIRE.hi + 0.02); // 2 cm proud of the deck, so that the two faces do not fight
      boxes.push(block(`sp_${id2(s)}_r${++rails}`, r.x0, r.x1, y0, y1, r.z0, r.z1, { look: 'stone' }));
    };
    /** A landing piece at the current height. */
    const piece = (name: string, t0: number, t1: number, w1 = SPIRE.hi, railed = true): void => {
      const r = spireRect(side, t0, t1, SPIRE.lo, w1);
      boxes.push(block(`sp_${id2(s)}_${name}`, r.x0, r.x1, h - deckThick, h, r.z0, r.z1, { look: 'stone' }));
      if (w1 === SPIRE.hi && railed) {
        rail(t0, t1, h, h + RAIL);
        if (t1 === 8) rail(8 - 0.3, 8.02, h, h + RAIL, SPIRE.lo); // the corner's far edge
      }
    };
    /** A flight of `steps` steps from t0 along the way up; the first flight is the turn group. */
    const flight = (t0: number): void => {
      for (let i = 1; i <= steps; i++) {
        const r = spireRect(side, t0 + tread * (i - 1), t0 + tread * i);
        const top = h + riser * i;
        const first = s === 0;
        boxes.push(block(`sp_${id2(s)}_f${id2(i)}`, r.x0, r.x1, first ? SPIRE.plaza : top - stepThick, top, r.z0, r.z1, { look: 'stone', ...(first ? { group: 'g_sp' } : {}) }));
      }
      // the rail along the outside of the flight: three walls, each as high as its steps
      for (const [a, b] of [[1, 4], [5, 7], [8, 10]]) rail(t0 + tread * (a - 1), t0 + tread * b, h + riser * a, h + riser * b + RAIL);
      h += rise;
    };
    switch (sec) {
      case 'p':
        flight(s === 0 ? -8 : -5);
        if (s === SPIRE_SIDES.length - 1) {
          // the last landing: its corner has no rail, because the zip to the crown leaves over it, and a balcony 2 m out beyond the crown's edge (a zip from under
          // the crown's overhang would clip its face): the ring hangs over the balcony, so the zip arrives from outside, like the others
          piece('a', 0, 8, SPIRE.hi, false);
          rail(0, 5, h, h + RAIL);
          boxes.push(block('sp_19_bal', -8, -5, h - deckThick, h, 8, 10, { look: 'stone', label: L('尖塔のバルコニー', 'Spire balcony') }));
          boxes.push(block('sp_19_balr1', -8, -7.7, h, h + RAIL, 8, 10, { look: 'stone' }));
          boxes.push(block('sp_19_balr2', -5.3, -5, h, h + RAIL, 8, 10, { look: 'stone' }));
          boxes.push(block('sp_19_balr3', -7.7, -5.3, h, h + RAIL, 9.7, 10, { look: 'stone' }));
        } else piece('a', s === 0 ? -3 : 0, 8);
        if (s === 8) {
          // the crane on an outrigger: a shelf (1.2 m deep) out of the shaft's south face, 2 m over the landing (head room) and 3 m up: a jump + mantle from the landing
          const r = spireRect(side, 2, 4.5, SPIRE.lo, SPIRE.lo + 1.2);
          boxes.push(block('sp_08_shelf', r.x0, r.x1, h + 2, h + 3, r.z0, r.z1, { look: 'brass', label: L('張り出し', 'Outrigger') }));
          objectives.push({ id: 'c_spire', kind: 'crane', at: v(3.25, h + 4.2, 5.7), label: L('折り鶴(尖塔の張り出し)', 'Crane (spire outrigger)') });
        }
        break;
      case 'W':
        flight(-5);
        piece('a', 0, 1.5);
        piece('b', 5, 8);
        break;
      case 'S':
        piece('a', -5, -3, SPIRE.lo + narrow);
        piece('b', 3, 5, SPIRE.lo + narrow);
        piece('c', 5, 8);
        break;
      case 'K': {
        // the shuttle: it starts 0.3 m from the first corner, its top flush with it, and ends 0.3 m from the last corner, 4.5 m higher
        const r = spireRect(side, -5 + SPIRE.dock, -5 + SPIRE.dock + SPIRE.shuttle);
        boxes.push(block(`sp_${id2(s)}_k`, r.x0, r.x1, h - 0.8, h, r.z0, r.z1, { look: 'brass', group: 'g_k', label: L('滑る足場', 'Sliding block') }));
        const travel = 10 - 2 * SPIRE.dock - SPIRE.shuttle;
        const [dx, dz] = SPIRE_DIR[side];
        groups.push({ id: 'g_k', kind: 'clock', offsets: [v(0, 0, 0), v(dx * travel, rise, dz * travel)], initial: 0, periodMs: 4000, dwellMs: 2000, label: L('滑る足場', 'Sliding block') });
        h += rise;
        piece('c', 5, 8); // the last corner is 4.5 m higher than the first
        break;
      }
      case 'X': {
        piece('c', 5, 8);
        // the outrigger: a beam out of the shaft's face over the middle of the gap, and the ring hung under its end (0.5 m below it)
        const b = spireRect(side, -0.8, 0.8, SPIRE.lo, 7.4);
        boxes.push(block(`sp_${id2(s)}_o`, b.x0, b.x1, h + RING_UP + 0.5, h + RING_UP + 1.5, b.z0, b.z1, { look: 'brass', label: L('張り出し', 'Outrigger') }));
        break;
      }
    }
  });

  // --- the first flight is folded up: a quarter turn about its low end lays it down. Written lowered (state 0), it starts folded (state 1). ----------------------------
  groups.push({
    id: 'g_sp',
    kind: 'turn',
    pivot: SP_PIVOT,
    axis: 'z',
    states: [0, 1],
    initial: 1,
    durationMs: 2000,
    label: L('尖塔の第一の階段', 'The spire\'s first flight'),
    stateLabels: [L('下ろした階段', 'Lowered'), L('折り上げた階段', 'Folded up')],
  });
  // the swing rings hang under the outriggers, over the middle of the 10 m gap of side 6 and of side 16 (the 1.9 m is 0.4 m inside the end of the beam)
  const ringAt = (s: number): V3 => {
    const c = spireRect(s % 4, 0, 0, SPIRE.lo + 1.9, SPIRE.lo + 1.9);
    return v(c.x0, spireHeights()[s - 1] + RING_UP, c.z0);
  };
  // a_sp1: the swing over the 10 m gap of side 6, from its first corner to its last (28.5); range 11 m, so that the flights of the loop below cannot take it and swing over the sprint gap of side 4
  anchors.push({ id: 'a_sp1', at: ringAt(6), range: 11, requires: 4 });
  // a_sp2: the swing over the 10 m gap of side 16 (64.5); range 11 m, so that the landings of the loop below cannot take it and swing over the clock and the sprint gap of sides 13 and 14
  anchors.push({ id: 'a_sp2', at: ringAt(16), range: 11, requires: 4 });
  // a_crown: the zip-mantle onto the crown from the last landing's balcony (78): 0.4 m below the crown's edge, 0.6 m out from its south face; range 12 m, so only the last landing takes it
  anchors.push({ id: 'a_crown', at: v(-6.5, 84.6, 8.6), face: [0, 0, 1], range: 12, requires: 4 });
  handles.push({ id: 'h_sp', at: v(-9.5, 7.3, 9.5), controls: 'g_sp', requires: 4, label: L('尖塔の把手(要石4つ)', 'Spire handle (four keystones)') });

  return part({ boxes, groups, handles, anchors, objectives });
}

// =====================================================================================================================
// The level
// =====================================================================================================================

function build(): LevelDef {
  const parts = [arrival(), hub(), quarterNW(), quarterSE(), quarterSW(), quarterNE(), spire()];
  return {
    id: 'area3',
    title: L('第三区画', 'Area 3'),
    spawn: { at: v(0, 10, 80), yaw: 0 },
    killY: -25,
    bounds: { min: [-125, -45, -108], max: [125, 100, 93] },
    boxes: parts.flatMap((p) => p.boxes),
    groups: parts.flatMap((p) => p.groups),
    handles: parts.flatMap((p) => p.handles),
    anchors: parts.flatMap((p) => p.anchors),
    objectives: parts.flatMap((p) => p.objectives),
    goal: GOAL,
  };
}

export const area3: LevelDef = build();
