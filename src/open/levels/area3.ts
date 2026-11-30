// Area 3 of FOLD / CITY: the open world. Metres; north is -z, east is +x, y is up. Docs: docs/design/area3.md.
//
// This file is built from parts, one function per place, so a part can be added or changed without touching the others:
//   arrival()  the spawn deck, the stepped bridge, the teaching pieces beside it            (south, z 24..86)
//   hub()      the plaza round the spire, the four corner bridges, the spire as a landmark   (centre)
//   quarterNW() the fold workshop: drawbridge D, turntable T, tower, arm A, shutter S         (x -112..-30, z -107..-24)
//   quarterSE() the rooftop avenue: roofs, a swing, a sprint gap, two zip-mantles, a spiral   (x 24..110, z 18..92)
// The two quarters still to come (SW, NE) and the spire's ascent are marked `TODO(run 2)` where they plug in; the goal
// asks for 4 keystones while only 2 exist, so the level is checked with `checkLevel(area3, { keystones: AREA3_KEYSTONES })`.
//
// Design rules (src/open/envelope.ts, pinned by tests/open/envelope.test.ts):
//   walk gap <= 4.0 m, sprint gap 5.6-6.6 m at the same height (5.2 m when the far roof is 3 m higher: measured by the sweep in
//   tests/open/area3-se.test.ts), a gap that needs a thread or a fold >= 9.0 m, a climb <= 1.4 m from the ground or
//   <= 3.3 m with a jump, a wall meant to stop the player >= 4.0 m, stair risers <= 0.45 m.
// Placement: a tall mass is a box whose bottom is at y = -40 (the renderer carries it down to the city); a thin deck gets
//   piers from the renderer; a pole or a chimney stands on a roof. The footprint stays within x -125..125, z -107.5..92.5.
// Box coordinates are for state index 0 of their group (every group below starts at index `initial`, which is 0 where noted).
import type { AnchorDef, BoxDef, GoalDef, GroupDef, HandleDef, L10n, LevelDef, Look, ObjectiveDef, V3 } from '../types.ts';

/** How many keystones the finished area has. Only k_nw and k_se exist yet (SW and NE come in the second run). */
export const AREA3_KEYSTONES = 4;

/** Where tall masses end at the bottom: the renderer carries them down to the city below. */
const BASE = -40;

interface Part {
  boxes: BoxDef[];
  groups: GroupDef[];
  handles: HandleDef[];
  anchors: AnchorDef[];
  objectives: ObjectiveDef[];
}

const part = (p: Partial<Part> = {}): Part => ({ boxes: [], groups: [], handles: [], anchors: [], objectives: [], ...p });

/** Round away the floating-point noise of sums such as 24 + 0.4444 * 7. */
const q = (n: number): number => Math.round(n * 1e6) / 1e6;
const v = (x: number, y: number, z: number): V3 => [q(x), q(y), q(z)];

interface BoxOpts {
  look?: Look;
  label?: L10n;
  group?: string;
}

/** A tall mass: from the city below up to `top`. */
function mass(id: string, x0: number, x1: number, z0: number, z1: number, top: number, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, BASE, z0), max: v(x1, top, z1), look: o.look ?? 'stone', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

/** A thin deck whose top is at `top` (the renderer gives it piers). */
function deck(id: string, x0: number, x1: number, z0: number, z1: number, top: number, thick = 1.5, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, top - thick, z0), max: v(x1, top, z1), look: o.look ?? 'paving', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

/** A box from `y0` to `y1`, for walls, poles, slabs and beams that stand on something. */
function block(id: string, x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, o: BoxOpts = {}): BoxDef {
  return { id, min: v(x0, y0, z0), max: v(x1, y1, z1), look: o.look ?? 'stone', ...(o.label ? { label: o.label } : {}), ...(o.group ? { group: o.group } : {}) };
}

interface StairZ {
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
function stairZ(s: StairZ): BoxDef[] {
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

const L = (ja: string, en: string): L10n => ({ ja, en });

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
  // the spire: a landmark in this run. Its ascent (TODO(run 2)) comes from rings and small footholds that need 4 keystones.
  boxes.push(mass('spire', -5, 5, -5, 5, 84, { look: 'stone', label: L('尖塔', 'The spire') }));
  boxes.push(block('crown', -8, 8, 84, 85, -8, 8, { look: 'gilt', label: L('尖塔の頂', 'Spire crown') }));
  // NE corner (TODO(run 2): the folded street): a short stub for now.
  boxes.push(deck('hb_ne', 24, 34, -24, -18, 6));
  // SW corner (TODO(run 2): the canal and sluice): a short stub for now.
  boxes.push(deck('hb_sw', -34, -24, 18, 24, 6));
  return part({ boxes });
}

/** The goal stands on the crown. It asks for all four keystones; the level has two so far. */
const GOAL: GoalDef = { at: v(0, 85, 0), radius: 2.5, requires: 4 };

// =====================================================================================================================
// NW: the fold workshop. A yard (top 6) -> drawbridge D over a 12 m void -> landing P_E -> turntable T (a stair up 6 m)
// -> tower ledge L1 (top 12) -> jump + mantle blocks B1..B3 -> arm pillar P (top 24) -> arm A (a quarter turn) -> terrace
// L2 (top 24) -> shutter S (its handle is on L1) -> a 24 m stair up the tower -> the keystone on the tower top (48).
// =====================================================================================================================

/** The turntable T: a 12 m square deck, centre (-78.5, -44), with a 1.4 m wide stair of 15 steps rising 6 m. */
const T = { cx: -78.5, cz: -44, half: 6, steps: 15, tread: 0.8, riser: 0.4, stairW: 1.4 };
/** Where the tower's east face stands, and the x of L1's east edge: 9.9 m from T's centre. */
const TOWER_E = -96.3;
const L1_E = -88.4;
/** The arm A pivots at the top centre of the pillar P. */
const ARM = { px: -93.3, pz: -62, reach: 12.4, back: 1.5, width: 3 };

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
  boxes.push(deck('nw_floor', TOWER_E, -46, -60, -22, 0, 2, { look: 'stone', label: L('工房の床', 'Workshop floor') }));
  boxes.push(mass('nw_c1', -52, -46, -25, -22, 1.2));
  boxes.push(mass('nw_c2', -52, -46, -28, -25, 2.4));
  boxes.push(mass('nw_c3', -52, -46, -31, -28, 3.6));
  boxes.push(mass('nw_c4', -52, -46, -34, -31, 4.8));
  objectives.push({ id: 'c_nw', kind: 'crane', at: v(cx, 1, cz), label: L('折り鶴(回転台の下)', 'Crane (under the turntable)') });

  // --- the tower: a 16 m wide spine, top 48, along the whole east side of the workshop ----------------------------------
  boxes.push(mass('nw_tower', -112.4, TOWER_E, -107, -36, 48, { look: 'stone', label: L('工房の塔', 'Workshop tower') }));
  // L1: the ledge T's stair reaches (top 12), 9.9 m from T's centre: a 3.9 m walk gap from the stair's top.
  boxes.push(mass('nw_l1', TOWER_E, L1_E, -50, -38, 12, { look: 'paving', label: L('塔の低い張り出し', 'Tower ledge L1') }));
  // S's handle is here, on L1, 12 m below the shutter.
  // three blocks of 3.0 m rises (jump + mantle) up to the arm pillar P
  boxes.push(mass('nw_b1', TOWER_E, -90.3, -53, -50, 15));
  boxes.push(mass('nw_b2', TOWER_E, -90.3, -56, -53, 18));
  boxes.push(mass('nw_b3', TOWER_E, -90.3, -59, -56, 21));
  boxes.push(mass('nw_p', TOWER_E, -90.3, -65, -59, 24, { label: L('腕の柱', 'Arm pillar') }));

  // --- A: the arm on the pillar. State 0 points east over the void; a quarter turn points it north at L2 ---------------
  boxes.push(
    block('nw_arm', ARM.px - ARM.back, ARM.px + ARM.reach, 24, 24.4, ARM.pz - ARM.width / 2, ARM.pz + ARM.width / 2, { look: 'brass', group: 'g_a', label: L('腕', 'Arm') }),
  );
  groups.push({
    id: 'g_a',
    kind: 'turn',
    pivot: v(ARM.px, 24, ARM.pz),
    axis: 'y',
    states: [0, 1],
    initial: 0,
    durationMs: 2200,
    label: L('腕', 'Arm'),
    stateLabels: [L('腕は東向き', 'Arm points east'), L('腕は北向き(テラスへ)', 'Arm points north (to the terrace)')],
  });
  handles.push({ id: 'h_a', at: v(-91.5, 25.3, -59.8), controls: 'g_a', label: L('腕の把手', 'Arm handle') });

  // --- L2, S and the stair ----------------------------------------------------------------------------------------------------
  const l2z1 = ARM.pz - ARM.reach - 0.2; // the arm's tip is 0.2 m short of L2's south face
  const l2z0 = l2z1 - 5;
  boxes.push(mass('nw_l2', TOWER_E, -90.3, l2z0, l2z1, 24, { look: 'paving', label: L('塔のテラス', 'Upper terrace L2') }));
  // S: a 4.5 m slab across the stair's foot, hinged on the tower side; open (a quarter turn the other way, -1) = lying along the tower face over L2.
  const sz = l2z0 + 0.4; // the slab's north face, 0.4 m inside L2's north edge
  boxes.push(block('nw_s', TOWER_E, TOWER_E + 2.7, 24, 28.5, sz, sz + 0.6, { look: 'brass', group: 'g_s', label: L('シャッター', 'Shutter') }));
  groups.push({
    id: 'g_s',
    kind: 'turn',
    pivot: v(TOWER_E, 24, sz + 0.6), // the slab's NW-most corner on its south face: it swings away from the tower, over L2
    axis: 'y',
    states: [0, -1],
    initial: 0,
    durationMs: 1400,
    label: L('シャッター', 'Shutter'),
    stateLabels: [L('閉', 'Closed'), L('開', 'Open')],
  });
  handles.push({ id: 'h_s', at: v(-92, 13.3, -45), controls: 'g_s', label: L('シャッターの把手(下の張り出し)', 'Shutter handle (on the lower ledge)') });
  // the wall that closes the stair's open side beside S (a mass, 4.5 m above L2); 0.3 m of clearance for the slab's sweep, too narrow to pass
  boxes.push(mass('nw_s_wall', TOWER_E + 3, TOWER_E + 3.6, l2z0 - 8.4, sz + 0.6, 28.5));
  boxes.push(...stairZ({ id: 'nw_st', x0: TOWER_E, x1: TOWER_E + 3, z: l2z0, dir: -1, n: 54, tread: 0.5, from: 24, riser: 24 / 54, solid: true }));
  // the keystone stands 2 m above the tower top (48), near its east edge, so that it shows over the edge from the spawn, 180 m away
  objectives.push({ id: 'k_nw', kind: 'keystone', at: v(-99, 50, -100), label: L('要石(工房の塔)', 'Keystone (workshop tower)') });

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
// The level
// =====================================================================================================================

function build(): LevelDef {
  const parts = [arrival(), hub(), quarterNW(), quarterSE()];
  // TODO(run 2): quarterSW() (the canal and sluice, a clockwork quarter) and quarterNE() (the folded street), then the spire's ascent.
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
