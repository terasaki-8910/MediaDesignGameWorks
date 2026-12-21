// The route bot: drives the real `stepPlayer` at 1/60 s with synthetic input along a list of steps. Used by the tests
// (and later by a demo). Deterministic: no randomness, no wall clock.
import type { LevelDef, OpenEvent, V3 } from './types.ts';
import { OpenWorld } from './world.ts';
import { PlayerState, createPlayer, idleInput, stepPlayer, type PlayerInput } from './physics.ts';

export type RouteStep =
  /** Steer horizontally to a point until within `tol` (default 0.6 m), within 0.6 m of its height, and grounded. `stop` also waits for the player to come to rest. */
  | { kind: 'go'; to: V3; tol?: number; sprint?: boolean; stop?: boolean; timeout?: number }
  /**
   * From the ground: jump now, holding the button for `hold` seconds (default 0.45), steering towards a point; done on
   * landing (a mantle counts). With `coyote` the step first runs off the edge and presses that many frames after the
   * ground is lost (a coyote jump: the longest reach).
   */
  | { kind: 'jump'; toward: V3; sprint?: boolean; hold?: number; coyote?: number; timeout?: number }
  /** Press the handle key; done when the turn ends; fails when it is refused. */
  | { kind: 'turn'; dir: 1 | -1; timeout?: number }
  | { kind: 'waitFor'; until: (world: OpenWorld, player: PlayerState) => boolean; label?: string; timeout?: number }
  /** Hold the thread on an anchor, steering towards a point (`steer` scales the input, default 1); release when `release` holds; done on landing. */
  | { kind: 'swing'; anchor: string; toward: V3; release: (world: OpenWorld, player: PlayerState) => boolean; steer?: number; sprint?: boolean; timeout?: number }
  /** Zip to a ring; done when grounded after the zip. */
  | { kind: 'zip'; anchor: string; timeout?: number }
  /** From a tether's pad, swing along its thread; done when grounded on the far pad. */
  | { kind: 'tether'; from: string; timeout?: number }
  | { kind: 'wait'; seconds: number }
  /** An objective must be collected by now. */
  | { kind: 'expect'; objective: string };

export interface RouteOptions {
  maxSeconds: number;
  /** A respawn ends the route as a failure (default true). */
  failOnRespawn?: boolean;
  /** Called after every tick. */
  observe?: (world: OpenWorld, player: PlayerState, seconds: number, stepIndex: number) => void;
  /** Start with the feet here instead of at the spawn (the last safe spot is this point too). */
  start?: V3;
  /** The yaw at `start` (default: the spawn's). */
  yaw?: number;
  /** Run in this world (a caller may have posed its groups) instead of a fresh one. */
  world?: OpenWorld;
}

export interface RouteResult {
  ok: boolean;
  /** The index of the step that failed, or null. */
  failedAt: number | null;
  reason: string;
  seconds: number;
  /** The lowest and highest feet height reached. */
  minY: number;
  maxY: number;
  collected: string[];
  events: OpenEvent[];
  world: OpenWorld;
  player: PlayerState;
}

/** Put `n` keystones of the world's level into `world.collected` (as if they had been taken). Returns the ids. */
export function giveKeystones(world: OpenWorld, n: number): string[] {
  const ids = world.level.objectives.filter((o) => o.kind === 'keystone').slice(0, n).map((o) => o.id);
  for (const id of ids) world.collect(id);
  return ids;
}

const DT = 1 / 60;

interface Runner {
  /** Called before the first tick of a step; may finish or fail it without a tick. */
  start?(world: OpenWorld, p: PlayerState): 'done' | string | null;
  input(world: OpenWorld, p: PlayerState): PlayerInput;
  /** Called after each tick: 'done', a failure reason, or null to go on. */
  after(world: OpenWorld, p: PlayerState, ev: OpenEvent[]): 'done' | string | null;
}

const horizontalTo = (p: PlayerState, to: readonly number[]): [number, number, number] => {
  const dx = to[0] - p.feet[0];
  const dz = to[2] - p.feet[2];
  const d = Math.hypot(dx, dz);
  return d > 1e-6 ? [dx / d, dz / d, d] : [0, 0, 0];
};

function makeRunner(step: RouteStep): Runner {
  const ticks = { n: 0 };
  switch (step.kind) {
    case 'go': {
      const tol = step.tol ?? 0.6;
      const limit = (step.timeout ?? 30) / DT;
      return {
        input: (_w, p) => {
          const [mx, mz] = horizontalTo(p, step.to);
          return { ...idleInput(), move: [mx, mz], sprint: step.sprint ?? false };
        },
        after: (_w, p) => {
          const [, , d] = horizontalTo(p, step.to);
          const there = d <= tol && Math.abs(p.feet[1] - step.to[1]) <= 0.6 && p.grounded && p.mode === 'move';
          if (there && (!step.stop || Math.hypot(p.vel[0], p.vel[2]) < 0.3)) return 'done';
          return ++ticks.n > limit ? `go timed out ${d.toFixed(2)} m from (${step.to.join(', ')}) at (${p.feet.map((v) => v.toFixed(2)).join(', ')})` : null;
        },
      };
    }
    case 'jump': {
      const limit = (step.timeout ?? 10) / DT;
      const hold = step.hold ?? 0.45;
      let pressed = false;
      let airborne = false;
      let heldFor = 0;
      let off = -1;
      return {
        input: (_w, p) => {
          const [mx, mz] = horizontalTo(p, step.toward);
          const input: PlayerInput = { ...idleInput(), move: [mx, mz], sprint: step.sprint ?? false };
          if (step.coyote === undefined) {
            if (!pressed && p.grounded && p.mode === 'move') {
              pressed = true;
              input.jumpPressed = true;
            }
          } else if (!pressed && p.mode === 'move') {
            // run off the edge, then press `coyote` frames after the ground is lost
            if (!p.grounded) off = off < 0 ? 0 : off + 1;
            if (off >= step.coyote) {
              pressed = true;
              input.jumpPressed = true;
            }
          }
          if (pressed && heldFor < hold) {
            input.jumpHeld = true;
            heldFor += DT;
          }
          return input;
        },
        after: (_w, p) => {
          if (pressed && (!p.grounded || p.mode !== 'move')) airborne = true;
          if (pressed && airborne && p.grounded && p.mode === 'move') return 'done';
          return ++ticks.n > limit ? 'jump timed out' : null;
        },
      };
    }
    case 'turn': {
      const limit = (step.timeout ?? 10) / DT;
      let pressed = false;
      let started = false;
      return {
        input: (_w, p) => {
          const input = idleInput();
          if (!pressed && p.grounded && p.mode === 'move') {
            pressed = true;
            input.turn = step.dir;
          }
          return input;
        },
        after: (_w, _p, ev) => {
          for (const e of ev) {
            if (e.type === 'refused') return `turn refused: ${e.reason} by ${e.blockedBy.join(',') || 'nothing'} (handle ${e.handle})`;
            if (e.type === 'turnStart') started = true;
            if (e.type === 'turnEnd' && started) return 'done';
          }
          if (pressed && !started) return 'turn: no handle in reach';
          return ++ticks.n > limit ? 'turn timed out' : null;
        },
      };
    }
    case 'waitFor': {
      const limit = (step.timeout ?? 60) / DT;
      return {
        input: () => idleInput(),
        after: (w, p) => (step.until(w, p) ? 'done' : ++ticks.n > limit ? `waitFor ${step.label ?? ''} timed out` : null),
      };
    }
    case 'swing': {
      const limit = (step.timeout ?? 30) / DT;
      let attached = false;
      let released = false;
      let waited = 0;
      return {
        input: (w, p) => {
          const [mx, mz] = horizontalTo(p, step.toward);
          const k = step.steer ?? 1;
          const input: PlayerInput = { ...idleInput(), move: [mx * k, mz * k], sprint: step.sprint ?? false };
          if (attached && !released && step.release(w, p)) released = true;
          if (!released) {
            input.swingHeld = true;
            input.swingTarget = step.anchor;
          }
          return input;
        },
        after: (w, p, ev) => {
          for (const e of ev) {
            if (e.type === 'swingStart') attached = true;
            if (e.type === 'swingEnd' && !released) return `the thread was lost (${e.reason})`;
          }
          if (!attached && ++waited > 6) return `the thread did not attach to ${step.anchor}: ${w.anchorReach(p.chest(), step.anchor).reason}`;
          if (released && p.grounded && p.mode === 'move') return 'done';
          return ++ticks.n > limit ? 'swing timed out' : null;
        },
      };
    }
    case 'zip': {
      const limit = (step.timeout ?? 15) / DT;
      let started = false;
      let ended = false;
      let pressed = false;
      return {
        input: () => {
          const input = idleInput();
          if (!pressed) {
            pressed = true;
            input.zipPressed = true;
            input.zipTarget = step.anchor;
          }
          return input;
        },
        after: (w, p, ev) => {
          for (const e of ev) {
            if (e.type === 'zipStart') started = true;
            if (e.type === 'zipEnd') {
              if (e.how === 'blocked') return 'the zip was blocked';
              ended = true;
            }
          }
          if (pressed && !started) return `the zip did not start: ${w.anchorReach(p.chest(), step.anchor).reason}`;
          if (ended && p.grounded && p.mode === 'move') return 'done';
          return ++ticks.n > limit ? 'zip timed out' : null;
        },
      };
    }
    case 'tether': {
      const limit = (step.timeout ?? 10) / DT;
      let started = false;
      let ended = false;
      let pressed = false;
      return {
        input: () => {
          const input = idleInput();
          if (!pressed) {
            pressed = true;
            input.tetherPressed = true;
            input.tetherFrom = step.from;
          }
          return input;
        },
        after: (_w, p, ev) => {
          for (const e of ev) {
            if (e.type === 'tetherStart') started = true;
            if (e.type === 'tetherEnd') ended = true;
          }
          if (pressed && !started) return `the tether ${step.from} did not start (mode ${p.mode}, grounded ${p.grounded}, feet ${p.feet.map((x) => x.toFixed(2)).join(',')})`;
          if (ended && p.grounded && p.mode === 'move') return 'done';
          return ++ticks.n > limit ? 'tether timed out' : null;
        },
      };
    }
    case 'wait': {
      const frames = Math.round(step.seconds / DT);
      return {
        input: () => idleInput(),
        after: () => (++ticks.n >= frames ? 'done' : null),
      };
    }
    case 'expect':
      return {
        start: (w) => (w.collected.has(step.objective) ? 'done' : `${step.objective} is not collected`),
        input: () => idleInput(),
        after: () => 'done',
      };
  }
}

export function runRoute(level: LevelDef, steps: RouteStep[], opts: RouteOptions): RouteResult {
  const world = opts.world ?? new OpenWorld(level);
  const p = opts.start ? new PlayerState(opts.start, opts.yaw ?? level.spawn.yaw) : createPlayer(level);
  const events: OpenEvent[] = [];
  const failOnRespawn = opts.failOnRespawn ?? true;
  let frames = 0;
  let minY = p.feet[1];
  let maxY = p.feet[1];
  const finish = (ok: boolean, failedAt: number | null, reason: string): RouteResult => ({
    ok,
    failedAt,
    reason,
    seconds: frames * DT,
    minY,
    maxY,
    collected: [...world.collected],
    events,
    world,
    player: p,
  });
  for (let i = 0; i < steps.length; i++) {
    const runner = makeRunner(steps[i]);
    const pre = runner.start?.(world, p) ?? null;
    if (pre === 'done') continue;
    if (pre !== null) return finish(false, i, `step ${i} (${steps[i].kind}): ${pre}`);
    for (;;) {
      if (frames * DT >= opts.maxSeconds) return finish(false, i, `step ${i} (${steps[i].kind}): ran out of time (${opts.maxSeconds} s)`);
      const ev = stepPlayer(world, p, runner.input(world, p), DT);
      frames++;
      for (const e of ev) events.push(e);
      if (p.feet[1] < minY) minY = p.feet[1];
      if (p.feet[1] > maxY) maxY = p.feet[1];
      opts.observe?.(world, p, frames * DT, i);
      if (failOnRespawn) {
        const r = ev.find((e) => e.type === 'respawn');
        if (r && r.type === 'respawn') return finish(false, i, `step ${i} (${steps[i].kind}): respawned (${r.reason}) at (${p.feet.map((v) => v.toFixed(2)).join(', ')})`);
      }
      const res = runner.after(world, p, ev);
      if (res === 'done') break;
      if (res !== null) return finish(false, i, `step ${i} (${steps[i].kind}): ${res}`);
    }
  }
  return finish(true, null, 'ok');
}
