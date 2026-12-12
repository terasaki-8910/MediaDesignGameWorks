// Shared helpers of the open-world tests (not a test file: the glob only runs *.test.ts).
import type { BoxDef, LevelDef, OpenEvent, V3 } from '../../src/open/types.ts';
import { OpenWorld } from '../../src/open/world.ts';
import { PlayerState, idleInput, stepPlayer, type PlayerInput } from '../../src/open/physics.ts';

export const DT = 1 / 60;

export function box(id: string, min: V3, max: V3, extra: Partial<BoxDef> = {}): BoxDef {
  return { id, min, max, ...extra };
}

/** A big flat floor (top at y = 0) for the number tests. */
export const FLOOR: BoxDef = box('floor', [-300, -2, -300], [300, 0, 300]);

export function mkLevel(parts: Partial<LevelDef> & { boxes: BoxDef[] }): LevelDef {
  return {
    id: 'test',
    title: { ja: 'テスト', en: 'Test' },
    spawn: { at: [0, 0, 0], yaw: 0 },
    killY: -50,
    bounds: { min: [-400, -60, -400], max: [400, 100, 400] },
    groups: [],
    handles: [],
    anchors: [],
    objectives: [],
    goal: { at: [0, 1000, 0], radius: 1, requires: 99 },
    ...parts,
  };
}

/** A world and a player stepped at exactly 1/60 s. */
export class Sim {
  world: OpenWorld;
  p: PlayerState;
  frame = 0;
  /** The step of `step()`; 1/60 unless a test sets it. */
  dt = DT;
  events: OpenEvent[] = [];

  constructor(level: LevelDef, at?: V3, yaw?: number) {
    this.world = new OpenWorld(level);
    this.p = new PlayerState(at ?? level.spawn.at, yaw ?? level.spawn.yaw);
  }

  step(patch: Partial<PlayerInput> = {}): OpenEvent[] {
    const ev = stepPlayer(this.world, this.p, { ...idleInput(), ...patch }, this.dt);
    this.events.push(...ev);
    this.frame++;
    return ev;
  }

  /** Step n frames with a fixed input, or one computed from the frame counter. */
  run(n: number, patch: Partial<PlayerInput> | ((i: number) => Partial<PlayerInput>) = {}): void {
    for (let i = 0; i < n; i++) this.step(typeof patch === 'function' ? patch(i) : patch);
  }

  /** Step with no input until the player is grounded (or give up after `max` frames). */
  settle(max = 120): void {
    for (let i = 0; i < max && !this.p.grounded; i++) this.step();
  }

  count(type: OpenEvent['type']): number {
    return this.events.filter((e) => e.type === type).length;
  }
}

export const near = (a: number, b: number, eps: number): boolean => Math.abs(a - b) <= eps;
