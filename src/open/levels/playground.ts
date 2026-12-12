// The greybox test level ("playground") of area 3: every mechanic once, in plain boxes. Metres; north is -z.
// Box coordinates are for state index 0 of their group (every group here starts at index 0).
//
//   p0 plaza -> north: p1 (a 6 m gap: only a sprint jump), w1 (1.4 m: mantle), w2 (3.2 m more: jump + mantle), p3 (a drop),
//   a drawbridge (g_bridge) over a 12 m void to p4, a lift (g_lift) to p5 with the keystone k1 and the goal;
//   east: a turntable (g_turn); west: s1 over a 14 m gap (a swing from a_swing), a pillar z1 with a_zip (a zip) and a crane.
//
// The gaps are set against the reach envelope in src/open/envelope.ts (tests/open/envelope.test.ts pins it): a gap
// of 6 m needs a sprint jump (a walking jump reaches 5.34 m at most), and the 12 m void is beyond any jump (8.2 m).
import type { LevelDef } from '../types.ts';

export const playground: LevelDef = {
  id: 'playground',
  title: { ja: '試験場', en: 'Playground' },
  spawn: { at: [0, 0, 2], yaw: 0 },
  killY: -20,
  bounds: { min: [-40, -30, -70], max: [30, 30, 15] },
  boxes: [
    { id: 'p0', min: [-6, -1, -6], max: [6, 0, 6], look: 'paving', label: { ja: '到着の広場', en: 'Arrival plaza' } },
    // north course
    { id: 'p1', min: [-4, -1, -18], max: [4, 0, -12], look: 'paving' },
    { id: 'w1', min: [-4, 0, -26], max: [4, 1.4, -16], look: 'stone' },
    { id: 'w2', min: [-4, 1.4, -26], max: [4, 4.6, -22], look: 'stone' },
    { id: 'p3', min: [-6, -3, -38], max: [6, -2, -30], look: 'paving' },
    // the drawbridge, hinged on p3's north edge (z -38, y -2). State 0: raised, a wall 12 m high beyond the edge.
    // State 1 (a quarter turn about x): lowered, a deck [-1.5, -2.6, -50]..[1.5, -2, -38] flush with p3 and p4.
    { id: 'b_bridge', min: [-1.5, -2, -38.6], max: [1.5, 10, -38], group: 'g_bridge', look: 'paving' },
    { id: 'p4', min: [-6, -3, -58], max: [6, -2, -50], look: 'paving' },
    // the lift and the high platform
    { id: 'b_lift', min: [6.3, -2.6, -56], max: [9.3, -2, -53], group: 'g_lift', look: 'stone' },
    { id: 'p5', min: [9.6, 9, -60], max: [18, 10, -49], look: 'paving' },
    // east: the turntable
    { id: 'b_turn', min: [8, -1, -3], max: [14, 0, 3], group: 'g_turn', look: 'paving' },
    { id: 'b_turn_post', min: [12.5, 0, -0.5], max: [13.5, 1.2, 0.5], group: 'g_turn', look: 'stone' },
    // west: the gap for the swing, and the pillar for the zip
    { id: 's1', min: [-26, -1, -4], max: [-20, 0, 4], look: 'paving' },
    { id: 'z1', min: [-30, -10, -14], max: [-26, 9, -10], look: 'stone' },
  ],
  groups: [
    {
      id: 'g_bridge',
      kind: 'turn',
      pivot: [0, -2, -38],
      axis: 'x',
      states: [0, -1],
      initial: 0,
      durationMs: 1800,
      label: { ja: '跳ね橋', en: 'Drawbridge' },
      stateLabels: [
        { ja: '上げた橋', en: 'Raised' },
        { ja: '下ろした橋', en: 'Lowered' },
      ],
    },
    {
      id: 'g_lift',
      kind: 'clock',
      offsets: [
        [0, 0, 0],
        [0, 12, 0],
      ],
      initial: 0,
      periodMs: 6000,
      dwellMs: 2500,
      label: { ja: '昇降機', en: 'Lift' },
    },
    {
      id: 'g_turn',
      kind: 'turn',
      pivot: [11, -0.5, 0],
      axis: 'y',
      states: [0, 1, 2, 3],
      initial: 0,
      durationMs: 1600,
      label: { ja: '回転台', en: 'Turntable' },
    },
  ],
  handles: [
    { id: 'h_bridge', at: [3.2, -0.8, -36.5], controls: 'g_bridge', reach: 4, label: { ja: '跳ね橋の把手', en: 'Bridge handle' } },
    { id: 'h_turn', at: [5.4, 1.2, 0], controls: 'g_turn', reach: 4, label: { ja: '回転台の把手', en: 'Turntable handle' } },
  ],
  anchors: [
    { id: 'a_swing', at: [-13, 8, 0] },
    { id: 'a_zip', at: [-28, 8.6, -9.4], face: [0, 0, 1] },
  ],
  objectives: [
    { id: 'k1', kind: 'keystone', at: [15, 11, -54], label: { ja: '要石', en: 'Keystone' } },
    { id: 'c1', kind: 'crane', at: [-28, 9.8, -12], label: { ja: '折り鶴', en: 'Crane' } },
  ],
  goal: { at: [16.5, 10, -51], radius: 1.5, requires: 1 },
};
