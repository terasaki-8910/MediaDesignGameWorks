// The reach envelope of the movement: how far and how high a player can get. These are LEVEL-DESIGN LIMITS, measured by
// driving the real controller (tests/open/envelope.test.ts), which pins every number here to within 0.1 m. If the
// physics changes so that reach widens or narrows, that test fails: re-measure, update these numbers, and re-check the
// gaps and walls of every level against them (the playground's are checked in the same test file).
//
// How they were measured (1/60 s steps; the player runs straight along an axis from a run-up of at least 10 m, and
// presses jump 0-6 frames after the ground is lost, which is the coyote time of 0.12 s; both platforms are at the same
// height and at least 0.6 m thick; the best run-up phase within one frame is taken):
// - 'direct': the player lands on the far platform from the air, with no mantle.
// - 'mantle': the airborne mantle on the far platform's face may also catch the player (the player keeps pushing into
//   the face, which any player does). It is the longer, honest reach: design against it.
// - A gap is the empty distance between the two edges (metres). A wall is a vertical face of any height with a standable
//   top 4 m or more deep.
//
// Using them: a gap that must need a sprint is longer than GAP_WALK_MANTLE and shorter than GAP_SPRINT_DIRECT; a gap that
// no jump can cross is longer than GAP_SPRINT_MANTLE (only a thread crosses it); keep a margin of 0.3 m or more on each
// side, because the reach depends on the run-up phase and on the step size. A wall that needs a jump is taller than
// WALL_FROM_GROUND and not taller than WALL_WITH_JUMP.

/** The longest gap a walking player crosses by landing on the far platform (m). */
export const GAP_WALK_DIRECT = 4.52;
/** The longest gap a walking player crosses, the far-face mantle included (m). */
export const GAP_WALK_MANTLE = 5.4;
/** The longest gap a sprinting player crosses by landing on the far platform (m). */
export const GAP_SPRINT_DIRECT = 6.8;
/** The longest gap a sprinting player crosses, the far-face mantle included (m). */
export const GAP_SPRINT_MANTLE = 8.2;

/** The tallest wall climbed by walking into it from the ground (m): the mantle limit of 1.55 m. */
export const WALL_FROM_GROUND = 1.55;
/** The tallest wall climbed by jumping into it: the jump's 1.62 m apex plus the airborne mantle limit of 2.0 m (m). */
export const WALL_WITH_JUMP = 3.61;

/** All of them, for a level checker. */
export const ENVELOPE = {
  gap: { walkDirect: GAP_WALK_DIRECT, walkMantle: GAP_WALK_MANTLE, sprintDirect: GAP_SPRINT_DIRECT, sprintMantle: GAP_SPRINT_MANTLE },
  wall: { fromGround: WALL_FROM_GROUND, withJump: WALL_WITH_JUMP },
} as const;
