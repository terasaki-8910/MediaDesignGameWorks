// Area 3, the SW quarter: the canal and the lock (a timing quarter). Metres; north is -z, east is +x, y is up.
// Footprint x -125..-30, z 20..92.5 (the stair starts on the hub's stub hb_sw at z 18..24).
//
// The way: hb_sw (top 6) -> a stair of nine 0.4 m steps down west -> the BANK (top 2) -> the CANAL, a 28 m void -> the ISLAND (top 2),
// which carries the LOCK TOWER: a lower block (top 14) whose 2 m TERRACE runs round an upper block (top 30) -> the keystone on the top.
//
//   Crossing the canal: two sliders (clock groups g_sa and g_sb, translating along x in opposite directions) meet in the middle.
//     A rests at the bank, B at the island; they move towards each other, rest 2.2 s two metres apart, and move back. The player rides A to
//     the middle, jumps the 2 m gap to B, and rides B to the island. The optional ring a_canal is the other way: a pumped swing (reel in with taps,
//     pump along the velocity, let go over the island). The ring is at the bank's north end, 28 m up: a pumped swing reaches about 36 m from its ring
//     (measured by the sweeps in tests/open/area3-sw.test.ts), the island's near edge is 18 m away and the tower's east face 45 m, so it lands on the island and
//     nowhere beyond it.
//   The lock tower: lift L1 (g_l1) rises 12 m from the island (2) to the terrace (14), in a well in the island, beside the tower's east face.
//     On the terrace a pusher (g_pusher) slides out of a slot in the upper block, covers the east strip of the terrace for 2.2 s at a time and hangs 0.5 m over
//     its edge: it pushes whoever stands there clear of the edge (the fall lands on the island 12 m below). Lift L2 (g_l2) rises 16 m from the terrace
//     to 30 on the tower's south face, and its upper rest is 2 m from the upper block: a walk jump to the top.
//
// Every clock rests 2.0-2.5 s at each end (dwellMs 2200). Every clock box stands on something in its lowest pose (the bank, the well's floor,
// the tower's face), and no clock path crosses a static box (checkLevel's 'clock' rule). The clocks start at world time 0 with every group at its first
// offset (A at the bank, B at the island, both lifts down, the pusher in its slot).
import type { AnchorDef, BoxDef, GroupDef, ObjectiveDef } from '../types.ts';
import { block, deck, L, mass, part, v, type Part } from './area3-kit.ts';

/** The edges that matter: the bank's west edge, the island's east edge (a 28 m canal) and the sliders' lane. */
export const SW = {
  bankW: -62,
  islandW: -125,
  islandE: -90,
  laneZ0: 27.5,
  laneZ1: 32.5,
  /** The slider's length along x and how far each slider travels. */
  sliderLen: 5,
  travel: 8,
  /** The clocks. All rests are 2.2 s. */
  dwellMs: 2200,
  sliderPeriodMs: 6000,
  l1PeriodMs: 8000,
  l2PeriodMs: 9000,
  pusherPeriodMs: 5500,
  /** L1: the lift well (x, z), the rise; L2 hangs on the tower's south face; the lock tower's blocks. */
  l1: { x0: -101, x1: -97, z0: 53, z1: 57, rise: 12 },
  l2: { x0: -111, x1: -107, z0: 76, z1: 80, rise: 16 },
  lower: { x0: -117, x1: -101, z0: 50, z1: 76, top: 14 },
  upper: { x0: -115, x1: -103, z0: 52, z1: 74, top: 30 },
  pusher: { z0: 62, z1: 66, stroke: 2.5 },
} as const;

const STAIR = { x: -34, z0: 20, z1: 24, n: 9, tread: 1, top0: 6, riser: 0.4 };

/** The shortcut's gantry: a pole on the bank and an arm over the canal, with the ring under the arm's tip. */
export const CANAL_RING = { x: -72, y: 28, z: 24 };

export function quarterSW(): Part {
  const boxes: BoxDef[] = [];
  const groups: GroupDef[] = [];
  const anchors: AnchorDef[] = [];
  const objectives: ObjectiveDef[] = [];
  const { lower, upper, l1, l2, pusher } = SW;

  // --- the stair down from the hub's stub (west end), and the bank ------------------------------------------------------
  for (let k = 1; k <= STAIR.n; k++) {
    const x1 = STAIR.x - (k - 1);
    boxes.push(deck(`sw_st_${String(k).padStart(2, '0')}`, x1 - STAIR.tread, x1, STAIR.z0, STAIR.z1, STAIR.top0 + STAIR.riser * -k, 1.5));
  }
  boxes.push(mass('sw_bank', SW.bankW, -43, 20, 40, 2, { look: 'paving', label: L('運河の岸', 'Canal bank') }));

  // --- the sliders: A rests at the bank's edge, B at the island's edge; each travels 8 m towards the middle ----------------------------------
  boxes.push(block('sw_sa', SW.bankW - SW.sliderLen, SW.bankW, 1, 2, SW.laneZ0, SW.laneZ1, { look: 'brass', group: 'g_sa', label: L('滑る足場(岸側)', 'Slider (bank side)') }));
  boxes.push(block('sw_sb', SW.islandE, SW.islandE + SW.sliderLen, 1, 2, SW.laneZ0, SW.laneZ1, { look: 'brass', group: 'g_sb', label: L('滑る足場(島側)', 'Slider (island side)') }));
  groups.push(
    { id: 'g_sa', kind: 'clock', offsets: [v(0, 0, 0), v(-SW.travel, 0, 0)], initial: 0, periodMs: SW.sliderPeriodMs, dwellMs: SW.dwellMs, label: L('滑る足場(岸側)', 'Slider (bank side)') },
    { id: 'g_sb', kind: 'clock', offsets: [v(0, 0, 0), v(SW.travel, 0, 0)], initial: 0, periodMs: SW.sliderPeriodMs, dwellMs: SW.dwellMs, label: L('滑る足場(島側)', 'Slider (island side)') },
  );

  // --- the shortcut: a gantry on the bank and a ring over the canal -----------------------------------------------------------------------
  boxes.push(block('sw_gantry', SW.bankW + 0.6, SW.bankW + 1.2, 2, CANAL_RING.y + 0.8, CANAL_RING.z - 0.3, CANAL_RING.z + 0.3, { look: 'brass', label: L('運河のやぐら', 'Canal gantry') }));
  boxes.push(block('sw_gantry_arm', CANAL_RING.x - 0.3, SW.bankW + 1.2, CANAL_RING.y + 0.4, CANAL_RING.y + 0.8, CANAL_RING.z - 0.3, CANAL_RING.z + 0.3, { look: 'brass' }));
  anchors.push(
    // a_canal: the optional skill ring over the canal, the intended alternative to the sliders: reel in with taps, pump, and let go over the island (it reaches the island and nothing beyond it)
    { id: 'a_canal', at: v(CANAL_RING.x, CANAL_RING.y, CANAL_RING.z) },
  );

  // --- the island, with the well of lift L1 in it -----------------------------------------------------------------------------------------------
  boxes.push(mass('sw_isl_n', SW.islandW, SW.islandE, 20, 53, 2, { look: 'paving', label: L('運河の島', 'Canal island') }));
  boxes.push(mass('sw_isl_s', SW.islandW, SW.islandE, 57, 92.5, 2, { look: 'paving', label: L('運河の島(南)', 'Canal island (south)') }));
  boxes.push(mass('sw_isl_w', SW.islandW, lower.x0, 53, 57, 2, { look: 'paving' }));
  boxes.push(mass('sw_isl_e', l1.x1, SW.islandE, 53, 57, 2, { look: 'paving' }));
  boxes.push(mass('sw_well', l1.x0, l1.x1, l1.z0, l1.z1, 1, { look: 'stone', label: L('昇降機の井戸', 'Lift well') }));

  // --- the lock tower ----------------------------------------------------------------------------------------------------------------------------
  boxes.push(mass('sw_lock', lower.x0, lower.x1, lower.z0, lower.z1, lower.top, { look: 'stone', label: L('閘門の塔(下の段)', 'Lock tower (lower block)') }));
  // the upper block (top 30), 2 m inside the lower block's edge all round; its east face has a slot 2 m deep for the pusher
  const slotX0 = upper.x1 - pusher.stroke;
  boxes.push(block('sw_up', upper.x0, slotX0, lower.top, upper.top, upper.z0, upper.z1, { look: 'stone', label: L('閘門の塔(上の段)', 'Lock tower (upper block)') }));
  boxes.push(block('sw_up_n', slotX0, upper.x1, lower.top, upper.top, upper.z0, pusher.z0, { look: 'stone' }));
  boxes.push(block('sw_up_s', slotX0, upper.x1, lower.top, upper.top, pusher.z1, upper.z1, { look: 'stone' }));
  boxes.push(block('sw_up_lintel', slotX0, upper.x1, lower.top + 4, upper.top, pusher.z0, pusher.z1, { look: 'stone' }));

  // --- L1: from the island to the terrace, in the well, against the tower's east face --------------------------------------------------------------
  boxes.push(block('sw_l1', l1.x0, l1.x1, 1, 2, l1.z0, l1.z1, { look: 'brass', group: 'g_l1', label: L('昇降機 1', 'Lift 1') }));
  groups.push({ id: 'g_l1', kind: 'clock', offsets: [v(0, 0, 0), v(0, l1.rise, 0)], initial: 0, periodMs: SW.l1PeriodMs, dwellMs: SW.dwellMs, label: L('昇降機 1(島から段へ)', 'Lift 1 (island to terrace)') });

  // --- the pusher: out of its slot across the terrace's east strip -------------------------------------------------------------------------------
  boxes.push(block('sw_pusher', slotX0, upper.x1, lower.top, lower.top + 4, pusher.z0, pusher.z1, { look: 'brass', group: 'g_pusher', label: L('押し出し', 'Pusher') }));
  groups.push({ id: 'g_pusher', kind: 'clock', offsets: [v(0, 0, 0), v(pusher.stroke, 0, 0)], initial: 0, periodMs: SW.pusherPeriodMs, dwellMs: SW.dwellMs, label: L('押し出し(段の東)', 'Pusher (terrace, east side)') });

  // --- L2: from the terrace up the tower's south face; its upper rest is 2 m from the upper block ----------------------------------------------------
  boxes.push(block('sw_l2', l2.x0, l2.x1, lower.top - 1, lower.top, l2.z0, l2.z1, { look: 'brass', group: 'g_l2', label: L('昇降機 2', 'Lift 2') }));
  groups.push({ id: 'g_l2', kind: 'clock', offsets: [v(0, 0, 0), v(0, l2.rise, 0)], initial: 0, periodMs: SW.l2PeriodMs, dwellMs: SW.dwellMs, label: L('昇降機 2(段から頂へ)', 'Lift 2 (terrace to top)') });
  // guide posts at the lift's outer corners, on the island
  boxes.push(block('sw_l2_pa', l2.x0 - 0.6, l2.x0, 2, upper.top + 1, l2.z1 - 0.6, l2.z1));
  boxes.push(block('sw_l2_pb', l2.x1, l2.x1 + 0.6, 2, upper.top + 1, l2.z1 - 0.6, l2.z1));

  // --- the keystone on the top, and the crane behind the tower ------------------------------------------------------------------------------------
  objectives.push({ id: 'k_sw', kind: 'keystone', at: v((upper.x0 + upper.x1) / 2, upper.top + 1.8, 63), label: L('要石(閘門の塔)', 'Keystone (lock tower)') });
  objectives.push({ id: 'c_sw', kind: 'crane', at: v((SW.islandW + lower.x0) / 2, 3, 64), label: L('折り鶴(塔の裏)', 'Crane (behind the lock tower)') });

  return part({ boxes, groups, anchors, objectives });
}
