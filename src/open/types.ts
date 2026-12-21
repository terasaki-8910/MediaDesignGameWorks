// Level data and event types of the open world (area 3). Pure data: no three.js, no DOM.
// Axes: x east, y up, z south (north is -z). Units: metres. See docs/design/area3.md.

export type V3 = [number, number, number];

/** Text in both languages. */
export interface L10n {
  ja: string;
  en: string;
}

/**
 * A hint for the renderer only: it never changes the physics. 'none' is not drawn at all: a box that stands for something the
 * background city already draws (a building of the street, the ground under it), or a wall where the city curls up.
 */
export type Look = 'paving' | 'stone' | 'dark' | 'brass' | 'gilt' | 'none';

/**
 * An axis-aligned box in world metres.
 *
 * Coordinates are for the box's group at STATE INDEX 0: a turn group at `states[0]` quarter turns, a clock group at
 * `offsets[0]`. The group's other states (and its `initial` one) are derived from these numbers by the world, so a
 * level author writes every box once, in the pose it has at index 0, whatever `initial` is.
 */
export interface BoxDef {
  id: string;
  min: V3;
  max: V3;
  group?: string;
  look?: Look;
  label?: L10n;
  /**
   * The box lies on the background city's own ground (the final level's paved streets): it needs no piers and keeps nothing of the city
   * out, its top is a little darker than a deck's (GROUND_TONE) and it has no coping.
   */
  ground?: boolean;
}

/**
 * A group of boxes that moves together.
 * - 'turn': turned by a handle about `axis` through `pivot`. `states` are quarter turns (right-hand rule, as
 *   `rot` in src/core/math.ts); a step goes to the neighbouring index, and wraps only when `states` holds four distinct
 *   quarter values mod 4. A box is always axis-aligned at rest because the turns are exact quarter turns.
 * - 'clock': a clockwork platform that only translates through `offsets` (metres), resting `dwellMs` at each one and
 *   then moving to the next (wrapping) over `periodMs - dwellMs`. `phaseMs` shifts its timetable.
 */
export type GroupDef =
  | {
      id: string;
      kind: 'turn';
      pivot: V3;
      axis: 'x' | 'y' | 'z';
      states: number[];
      initial: number;
      durationMs: number;
      label?: L10n;
      stateLabels?: L10n[];
    }
  | {
      id: string;
      kind: 'clock';
      offsets: V3[];
      initial: number;
      periodMs: number;
      dwellMs: number;
      phaseMs?: number;
      label?: L10n;
    };

/** A handle: turns the turn group `controls` from within `reach` metres (default 4). `requires` = keystones needed. */
export interface HandleDef {
  id: string;
  at: V3;
  controls: string;
  reach?: number;
  requires?: number;
  label?: L10n;
}

/**
 * A ring a thread can take. `face` = the outward horizontal normal of the surface it is mounted on. A 'hook' is a small bronze
 * one on a building of the street (the final level's city), drawn plainly: there are hundreds of them.
 */
export interface AnchorDef {
  id: string;
  at: V3;
  group?: string;
  range?: number;
  face?: V3;
  requires?: number;
  kind?: 'ring' | 'hook';
}

/**
 * A tether of area 2 in the open world: a pad (`at`, the feet's point on it) with a ring, joined to the pad `to`. From the pad, the
 * left button swings along the thread to the far pad exactly (src/game/swing.ts plans the path), without the free swing's aim.
 * Both pads of a pair name each other.
 */
export interface TetherDef {
  id: string;
  at: V3;
  ring: V3;
  to: string;
  label?: L10n;
}

export interface ObjectiveDef {
  id: string;
  kind: 'keystone' | 'crane';
  at: V3;
  group?: string;
  label?: L10n;
}

export interface GoalDef {
  at: V3;
  radius: number;
  requires: number;
}

export interface LevelDef {
  id: string;
  title: L10n;
  spawn: { at: V3; yaw: number };
  killY: number;
  bounds: { min: V3; max: V3 };
  boxes: BoxDef[];
  groups: GroupDef[];
  handles: HandleDef[];
  anchors: AnchorDef[];
  objectives: ObjectiveDef[];
  goal: GoalDef;
  /** The tethers of area 2 (the final level). */
  tethers?: TetherDef[];
  /** Show where a handle's group would go, before it turns (the final level: area 1's preview of a fold). */
  foldPreview?: boolean;
  /** What the keystones are called on screen (default 要石 / keystone). */
  keystoneName?: L10n;
  /** The ground of the background city can be walked on (the final level): no void under the level, no fall back. */
  cityGround?: boolean;
  /**
   * A box whose bottom is at or under this height is a tower, drawn to the city's ground (render.ts, TALL_FROM: -20 m, for the levels over
   * the haze). The final level stands 60 m lower: only what reaches its street is a tower, and its decks stand on piers.
   */
  tallFrom?: number;
}

// --- events (what `stepPlayer` and `OpenWorld.step` report) ---------------------------------------------------------

export type RefusalReason = 'player' | 'blocked' | 'end' | 'locked';

export type OpenEvent =
  | { type: 'jump' }
  | { type: 'land'; speed: number }
  | { type: 'mantle'; height: number }
  | { type: 'swingStart'; anchor: string }
  | { type: 'swingEnd'; anchor: string; reason: 'release' | 'los' | 'blocked' | 'respawn' | 'mantle' | 'zip' }
  | { type: 'zipStart'; anchor: string }
  | { type: 'zipEnd'; anchor: string; how: 'mantle' | 'pop' | 'blocked' }
  | { type: 'tetherStart'; from: string; to: string; seconds: number }
  | { type: 'tetherEnd'; from: string; to: string }
  | { type: 'turnStart'; handle: string; group: string; dir: 1 | -1; ride: boolean }
  | { type: 'turnEnd'; group: string }
  | { type: 'refused'; handle: string; group: string; reason: RefusalReason; blockedBy: string[] }
  | { type: 'respawn'; reason: 'fall' | 'crush' | 'manual' }
  | { type: 'respawned' }
  | { type: 'collect'; id: string; kind: 'keystone' | 'crane' }
  | { type: 'goal' };
