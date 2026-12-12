// The clockwork's time (v0.5), as pure functions and a small state machine (no DOM, no three.js): when a section's clock begins a
// motion and when it ends one, what the clock face shows, where a player who has been tipped off comes back, and what a hint
// says about where to stand. game.ts drives it with the game's own steps; tests/clockwork.test.ts runs it.
//
// The core knows a clock tick as one atom: `{ kind: 'wait', section }` turns every auto group of the section a step at once (the
// solver, the validator and `waitOutcome` all read it that way). In time the tick is a motion that begins when a group's rest
// (dwellMs) is over and ends periodMs after the rest began: the state changes at the end, as it does for a handle's turn.
import type { CompiledStage } from '../core/compile.ts';
import type { PlanMove } from '../core/solver.ts';
import type { Id, PuzzleState } from '../core/types.ts';

/** How long before a motion the clock gives its cue (seconds): the soft tick, and the last of the arc on the clock face. */
export const CUE_LEAD = 0.45;
/** The least a motion may take (seconds): a stage that rests for its whole period still turns its groups. */
export const MIN_MOVE = 0.05;

/** The clock of one section: its groups and its rhythm, in seconds. */
export interface ClockSpec {
  groups: Id[];
  /** One cycle: a rest of `dwell`, then a motion of `move`; `period` is their sum (never shorter than the stage's periodMs). */
  period: number;
  dwell: number;
  move: number;
}

/**
 * The clock of a section from its auto groups (core rule C4: they share one period), or null when it has none. The groups of
 * one section rest for the same time in a stage that follows C5; if they do not, the clock rests for the shortest of them.
 */
export function clockSpec(cs: CompiledStage, sectionId: Id): ClockSpec | null {
  const groups = cs.autoGroups(sectionId);
  if (!groups.length) return null;
  const periodMs = groups[0].auto!.periodMs;
  const dwellMs = Math.min(...groups.map((g) => g.auto!.dwellMs));
  const dwell = Math.max(0, dwellMs) / 1000;
  const move = Math.max(MIN_MOVE, periodMs / 1000 - dwell);
  return { groups: groups.map((g) => g.id), period: dwell + move, dwell, move };
}

/** What the clock tells the game in one step. */
export interface ClockEvents {
  /** A motion began: the groups start turning (the game asks the core what it does to the player). */
  begun: boolean;
  /** A motion ended: the state changes now, and the next rest begins. */
  ended: boolean;
  /** The cue before a motion is due (once a cycle). */
  cue: boolean;
}

export type ClockPhase = 'dwell' | 'held' | 'move';

/**
 * The clock. `t` runs from 0 at the start of a rest to `period` at the end of the motion. A motion that is due may be put off
 * (`hold`: the player is in the air on a thread, or a handle's group is turning, or they are coming back from a fall): the clock
 * then waits at the end of the rest, with the arc empty, and the motion begins on the first step it is allowed. The core's
 * actions are atoms, and this keeps them that way in time: nothing moves under a swing or a turn, and none starts during a motion.
 */
export class Clockwork {
  readonly spec: ClockSpec;
  /** Seconds into the cycle. */
  t = 0;
  moving = false;
  /** The rest is over but a motion is being put off. */
  held = false;
  /** Cycles completed. */
  cycles = 0;
  private cued = false;

  constructor(spec: ClockSpec) {
    this.spec = spec;
  }

  get phase(): ClockPhase {
    return this.moving ? 'move' : this.held ? 'held' : 'dwell';
  }

  /** Seconds of rest left before the next motion (0 during a motion). */
  get dwellLeft(): number {
    return this.moving ? 0 : Math.max(0, this.spec.dwell - this.t);
  }

  /** How far through its motion the group is (0 to 1; 0 while it rests). */
  get progress(): number {
    return this.moving ? Math.min(1, Math.max(0, (this.t - this.spec.dwell) / this.spec.move)) : 0;
  }

  /** The arc of the clock face: full when a rest begins, empty when its motion is due and through the motion (0 to 1). */
  get fill(): number {
    if (this.moving || this.spec.dwell <= 0) return 0;
    return Math.min(1, Math.max(0, 1 - this.t / this.spec.dwell));
  }

  /** Start over: a fresh rest (a section begins, the puzzle is reset). */
  reset() {
    this.t = 0;
    this.moving = false;
    this.held = false;
    this.cued = false;
  }

  /** Put the clock `seconds` into a rest, at rest (the debug hook that sets a timing case up). Clamped to the rest. */
  setRest(seconds: number) {
    this.moving = false;
    this.held = false;
    this.t = Math.min(Math.max(0, seconds), this.spec.dwell);
    this.cued = this.spec.dwell - this.t <= CUE_LEAD;
  }

  /** Advance by `dt` seconds. `hold`: a motion that falls due in this step is put off. */
  step(dt: number, hold: boolean): ClockEvents {
    const ev: ClockEvents = { begun: false, ended: false, cue: false };
    let left = dt > 0 ? dt : 0;
    for (let guard = 0; left > 1e-9 && guard < 8; guard++) {
      if (!this.moving) {
        const toEnd = Math.max(0, this.spec.dwell - this.t);
        if (left < toEnd) {
          this.t += left;
          left = 0;
        } else if (hold) {
          this.t = this.spec.dwell; // (the time spent waiting is not owed: the clock holds)
          this.held = true;
          left = 0;
        } else {
          this.t = this.spec.dwell;
          left -= toEnd;
          this.moving = true;
          this.held = false;
          ev.begun = true;
        }
      } else {
        const toEnd = this.spec.period - this.t;
        if (left < toEnd) {
          this.t += left;
          left = 0;
        } else {
          left -= toEnd;
          this.t = 0;
          this.moving = false;
          this.cued = false;
          this.cycles++;
          ev.ended = true;
        }
      }
    }
    if (!this.moving && !this.cued && this.spec.dwell - this.t <= CUE_LEAD) {
      this.cued = true;
      ev.cue = true;
    }
    return ev;
  }
}

/**
 * How far round a group has turned (0 to 1) when its motion is `k` (0 to 1) of the way through: an ease in and out (the slope is
 * zero at both ends, so a platform starts and stops softly), over exactly the time the clock gives the motion. Every group of one
 * tick follows it together, each through its own angle.
 */
export function motionEase(k: number): number {
  const x = Math.min(1, Math.max(0, k));
  return x * x * (3 - 2 * x);
}

// --- failure and return -------------------------------------------------------------------------------------------------------------

/**
 * Where a player who has been tipped off (or whose floor has gone) comes back: the last cell they stood on that belongs to no
 * group, when it can still be stood on in `state` (a plate bridges a gap only while its neighbours let it); else the section's
 * start; else the nearest cell of a module that never moves. Null only when the state has no such cell at all.
 */
export function respawnCell(cs: CompiledStage, state: PuzzleState, lastSolid: string, start: string): string | null {
  const wm = cs.walkMap(state);
  const groupOf = new Map(cs.modules.map((m) => [m.id, m.group]));
  const solid = (cell: string) => {
    const t = wm.tiles.get(cell);
    return !!t && !groupOf.get(t.module);
  };
  if (lastSolid && solid(lastSolid)) return lastSolid;
  if (solid(start)) return start;
  const from = (lastSolid || start).split(',').map(Number);
  let best: string | null = null;
  let bestD = Infinity;
  for (const [cell, t] of wm.tiles) {
    if (groupOf.get(t.module)) continue;
    const d = Math.abs(t.cell[0] - from[0]) + Math.abs(t.cell[1] - from[1]) * 4 + Math.abs(t.cell[2] - from[2]);
    if (d < bestD || (d === bestD && best !== null && cell < best)) {
      best = cell;
      bestD = d;
    }
  }
  return best;
}

/**
 * The timeline of a return, in seconds: the fall (the player drops, about 0.4 s), the screen goes dark, they are put back, the
 * screen comes up again. `reduce` (reduceMotion) leaves out the fall: the screen darkens where they stand.
 */
export interface ReturnTimes { fall: number; out: number; hold: number; back: number }

export function returnTimes(reduce: boolean): ReturnTimes {
  return reduce ? { fall: 0, out: 0.3, hold: 0.1, back: 0.35 } : { fall: 0.4, out: 0.3, hold: 0.1, back: 0.35 };
}

/** The darkness of the screen (0 to 1) at `t` seconds into a return, and which part of it that is. */
export function returnFade(times: ReturnTimes, t: number): { dark: number; part: 'fall' | 'out' | 'hold' | 'back' | 'done' } {
  const a = times.fall;
  const b = a + times.out;
  const c = b + times.hold;
  const d = c + times.back;
  if (t < a) return { dark: 0, part: 'fall' };
  if (t < b) return { dark: smooth((t - a) / times.out), part: 'out' };
  if (t < c) return { dark: 1, part: 'hold' };
  if (t < d) return { dark: 1 - smooth((t - c) / times.back), part: 'back' };
  return { dark: 0, part: 'done' };
}

const smooth = (k: number) => {
  const x = Math.min(1, Math.max(0, k));
  return x * x * (3 - 2 * x);
};

// --- hints --------------------------------------------------------------------------------------------------------------------------

/**
 * What to say about where to stand for the next move of a plan (`nextMove`), or '' when it needs no words: the player is within
 * reach of the handle already (or stands where the wait is meant to be spent), or the cell has no name to give. The name is the
 * label of the module under the cell, or of its group: 「渡し板の上」.
 */
export function standingPlace(cs: CompiledStage, state: PuzzleState, move: PlanMove, cell: string): string {
  const a = move.action;
  if ('console' in a) return '';
  if (move.at === cell) return '';
  if (a.kind === 'step' && cs.handleReach(a.handle, state).includes(cell)) return '';
  const tile = cs.walkMap(state).tiles.get(move.at);
  const m = tile && cs.modules.find((x) => x.id === tile.module);
  const name = m?.label?.ja ?? (m?.group ? cs.groups.get(m.group)?.label?.ja : undefined);
  return name ? `${name}の上` : '';
}
