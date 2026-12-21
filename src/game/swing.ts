// Swinging on a thread between two tethers, as pure functions (no DOM, no three.js scene): the path of a swing and how fast it
// runs along it, and when Space may continue it into the next one. game.ts drives it; tests/swing.test.ts checks it.
//
// A swing is played as a body under gravity, not as a curve eased in time. It has four parts:
//   leave   the player runs (or is already running) to the edge of their cell and springs off it;
//   swing   the thread takes the weight: a pendulum about a pivot high over the gap, falling (faster and faster) to the low
//           point and rising out of it (slower and slower), with the speed from the height alone (energy is kept);
//   fly     the thread lets go on the rising side and the body flies free, a parabola under the same gravity, up over the
//           far edge and down onto the far cell;
//   land    it touches down inside the cell, past the edge, and skids to a stop on the middle of the cell.
// The puzzle needs the player on the middle of the far cell at its floor, exactly, and so the release is not free: it is solved,
// at the start, as the point of the pendulum from which the free flight touches down at a fixed spot past the edge (and the
// push off the edge is made stronger until such a point exists: a swing up two levels needs one). Everything after that is
// physics, so the swing is fast at the bottom and slow at the top, and a chain carries the speed it has into the next.
import type { Vec3 } from '../core/math.ts';

export const SWING = {
  /** Gravity of the swing (m/s^2): the pendulum and the flight. Lower is floatier. */
  gravity: 34,
  /** The same with reduceMotion: a quicker, flatter swing. */
  gravityReduce: 34,
  /** How far below the floor it leaves the pendulum's low point is, as a share of the gap (a level or falling swing), and its bounds (m). */
  dip: 0.26,
  dipMin: 1.2,
  dipMax: 7,
  /** A rising swing dips less (the push has to carry it up as well). */
  dipRise: 0.2,
  /** reduceMotion: a much shallower dip. */
  dipReduce: 1 / 12,
  /** A swing counts as rising from this much higher (metres). */
  riseFrom: 0.5,
  /** The push off the edge (m/s along the path), at least: a standing start springs off at this. */
  push: 11,
  /** A standing start runs to the edge from this speed (m/s), getting up to the push on the way. */
  runFrom: 9,
  /** It must pass over the far edge at least this high above that floor. */
  clear: 0.25,
  /** The skid: it slows evenly from the touchdown to a stop on the middle of the cell, taking at least this long (s). */
  skidMin: 0.12,
  /** Space continues a swing into the next one from this share of its time on (the last 40 %). */
  chainFrom: 0.6,
  /** How far from the middle of a landing cell to its edge, where the ring hangs (metres). */
  cellHalf: 2,
  /** Where the hand is, above the feet: the thread to the far ring starts here. */
  hand: 1.45,
  /** A chained swing carries this share of the speed it has into the next (the turn onto the next thread costs a little). */
  carryKeep: 0.9,
  /** The fastest the body may go into a swing (m/s): a long chain cannot run away. */
  maxSpeed: 26,
} as const;

/** True once a swing has run its first 60 %: from here on Space continues it into the next swing, if the landing has one. */
export function chainOpen(k: number): boolean {
  return k >= SWING.chainFrom;
}

export type SwingPhase = 'leave' | 'swing' | 'fly' | 'land';

/** One sample of a swing: the time from its start, where the body is (along the ground from the start, and up), how fast it goes, and in which part. */
export interface PathSample {
  t: number;
  s: number;
  y: number;
  /** Speed along the path (m/s), and its part along the ground. */
  v: number;
  vs: number;
  phase: SwingPhase;
}

/** A swing's whole path in time, planned once at its start. */
export interface SwingPath {
  samples: PathSample[];
  /** When it touches down on the far cell (s), and how long it takes to the stop on the middle (s). */
  touchAt: number;
  seconds: number;
  /** The pivot of the pendulum, on the (along, up) plane of the swing, and the thread's length. */
  pivot: [number, number];
  rope: number;
  /** When the thread lets go (s). */
  releaseAt: number;
  /** The push it really took off with (m/s), and the speed along the ground at the touchdown. */
  push: number;
  touchSpeed: number;
  /** The run along the ground from the start to the middle of the far cell. */
  run: number;
  /** False only for the fallback hop (no pendulum fitted). */
  pendulum: boolean;
}

export interface PlanOptions {
  reduce?: boolean;
  /** How far the start is from the edge of its cell along the swing (default: from the middle of the cell, cellHalf). */
  leave?: number;
  /** How far the end is from the edge of its cell (default: the middle). */
  arrive?: number;
  /** How fast the player is already going along the swing (m/s): from the swing before, in a chain. */
  speed?: number;
}

/** The shapes of pendulum tried, in order: (where the pivot is along the gap, a share of the usual dip). */
const SHAPES: readonly (readonly [number, number])[] = [
  [0.45, 1], [0.4, 1], [0.35, 1], [0.45, 0.7], [0.4, 0.7], [0.35, 0.7], [0.3, 0.7], [0.4, 0.45], [0.3, 0.45], [0.25, 0.45],
];

/** How many pushes are tried (each 12 % stronger than the last, from SWING.push or the speed it comes in at). */
const PUSHES = 14;
/** The hardest the skid may stop the body (m/s^2), and what a less preferred shape or a stronger push costs in the choice (s). */
const SKID_DECEL = 90;
const SHAPE_COST = 0.03;
const PUSH_COST = 0.02;
const EARLY_COST = 0.35;
const LOSS_COST = 0.03;
/** The longest the stop on the middle of the cell takes (s): a slow touchdown settles quickly instead of creeping. */
const SKID_MAX = 0.35;

/** How long the skid from a touchdown `left` metres short of the middle, at `vs` m/s, takes. */
function skidTime(left: number, vs: number): number {
  return Math.min(SKID_MAX, Math.max(SWING.skidMin, left > 1e-6 ? (2 * left) / Math.max(vs, 1e-6) : 0));
}

/** Samples are this far apart in time (s). */
const STEP = 1 / 240;

/** The low point under the floor it leaves, and the pivot over it, for a swing from (s0, ya) over `gap` to a floor at yb. */
function pendulum(s0: number, ya: number, yb: number, gap: number, reduce: boolean, at: number, dipShare: number): { ps: number; py: number; rope: number } {
  const rising = yb - ya > SWING.riseFrom;
  const share = (rising ? SWING.dipRise : reduce ? SWING.dipReduce : SWING.dip) * dipShare;
  const dip = Math.min(SWING.dipMax, Math.max(reduce ? 0.3 : SWING.dipMin * dipShare, gap * share));
  const low = ya - dip; // (a swing down a level dips under the floor it leaves, and flies down to the far floor after)
  const D = dip; // how far the low point is below the take-off
  const h = at * gap;
  const py = ya + (h * h - D * D) / (2 * D);
  return { ps: s0 + h, py, rope: py - low };
}

/**
 * Fly free from (s, y) at (vs, vy) under gravity g: where it comes down to the floor at yb past `edge` (the far cell's edge), or
 * null if it never does (it comes down short of the edge, or lower than `clearY` over it, or never reaches the floor's height).
 */
function flight(s: number, y: number, vs: number, vy: number, g: number, yb: number, edge: number, clearY: number): { t: number; s: number } | null {
  if (vs <= 1e-6) return null;
  const disc = vy * vy + 2 * g * (y - yb); // back down to yb: y + vy t - g t^2 / 2 = yb, on the way down
  if (disc < 0) return null;
  const t = (vy + Math.sqrt(disc)) / g;
  if (!(t > 0)) return null;
  const at = s + vs * t;
  if (at < edge) return null;
  const te = (edge - s) / vs; // over the edge it must clear the floor's lip
  if (te > 0 && y + vy * te - 0.5 * g * te * te < clearY) return null;
  return { t, s: at };
}

/**
 * Plan a swing from the feet at `a` to the middle of the far cell `b` (at its floor). The path starts on `a`, ends exactly on
 * `b`, never goes below the floor inside either cell, and runs at the speed a body under gravity would.
 */
export function planSwing(a: Vec3, b: Vec3, opts: PlanOptions = {}): SwingPath {
  const reduce = !!opts.reduce;
  const g = reduce ? SWING.gravityReduce : SWING.gravity;
  const run = Math.max(1e-6, Math.hypot(b[0] - a[0], b[2] - a[2]));
  const ya = a[1];
  const yb = b[1];
  const arrive = Math.min(run * 0.45, opts.arrive ?? SWING.cellHalf);
  const s0 = Math.min(run - arrive - 0.5, Math.max(0, opts.leave ?? SWING.cellHalf));
  const s1 = run - arrive; // the far edge
  const gap = Math.max(0.5, s1 - s0);
  const vIn = Math.min(SWING.maxSpeed, Math.max(0, opts.speed ?? 0));
  const e0Of = (v0: number) => v0 * v0 + 2 * g * ya; // v^2 + 2 g y is kept along the pendulum

  // The pendulum is the circle through the take-off whose low point is `dip` under the lower floor, its pivot `at` of the gap
  // along (SHAPES). For each shape and each push off the edge, every release on the rising side whose free flight comes down
  // inside the far cell (and leaves room to skid to a stop no harder than SKID_DECEL) is a candidate; the quickest swing wins,
  // the deeper shapes being preferred a little. So the swing is as lively as the gap allows, and never a slow lob.
  type Found = { ps: number; py: number; rope: number; th0: number; th: number; land: { t: number; s: number }; push: number };
  const lo = s1 + 0.15;
  const hi = run - 0.05;
  let found: Found | null = null;
  let bestScore = Infinity;
  // the pushes tried: from the usual one (or, coming in fast from a chain, from 60 % of that speed: catching the thread can bleed
  // some of it off, at a cost in the choice, so that a short swing after a long one is not thrown past its cell)
  const minPush = Math.max((reduce ? 0.75 : 1) * SWING.push, 0.6 * vIn);
  for (const [shapeIndex, [at, dipShare]] of SHAPES.entries()) {
    const { ps, py, rope } = pendulum(s0, ya, yb, gap, reduce, at, dipShare);
    if (py < ya + 0.3) continue; // the pivot must be over the take-off, or the body would swing back into its own cell first
    const th0 = Math.atan2(s0 - ps, py - ya);
    for (let p = 0; p < PUSHES; p++) {
      const v0 = minPush * 1.12 ** p;
      const e0 = e0Of(v0);
      const leaveT = s0 > 1e-6 ? (2 * s0) / (Math.min(v0, Math.max(vIn, SWING.runFrom)) + v0) : 0;
      // the pendulum's time from the take-off to th, by the trapezium rule over the angle
      let pendT = 0;
      let lastTh = th0;
      let lastV = Math.sqrt(Math.max(0.01, e0 - 2 * g * ya));
      const N = 120;
      const thMax = Math.PI * 0.62;
      for (let i = 0; i <= N; i++) {
        const th = th0 + ((thMax - th0) * i) / N;
        if (i === 0) continue;
        const sx = ps + rope * Math.sin(th);
        const sy = py - rope * Math.cos(th);
        if (sx > s1 - 0.15) break; // released over the gap, short of the far edge
        const v2 = e0 - 2 * g * sy;
        if (v2 <= 0.01) break; // before the body stalls
        const v = Math.sqrt(v2);
        pendT += ((th - lastTh) * rope * (1 / v + 1 / lastV)) / 2;
        lastTh = th;
        lastV = v;
        const vs = v * Math.cos(th);
        const land = flight(sx, sy, vs, v * Math.sin(th), g, yb, s1, yb + SWING.clear);
        if (!land || land.s < lo || land.s > hi) continue;
        const left = run - land.s;
        if (vs * vs > 2 * SKID_DECEL * Math.max(left, 1e-6)) continue; // it could not stop on the middle
        const skidT = skidTime(left, vs);
        // a release before the low point is a drop more than a swing: allowed (a swing down a level may need it), not preferred
        const score = leaveT + pendT + land.t + skidT + SHAPE_COST * shapeIndex + PUSH_COST * p + (th < 0 ? EARLY_COST : 0) + LOSS_COST * Math.max(0, vIn - v0);
        if (score < bestScore) {
          bestScore = score;
          found = { ps, py, rope, th0, th, land, push: v0 };
        }
      }
    }
  }
  if (!found) return hopPath(run, ya, yb, g, vIn); // (no pendulum fits: a hop, so the player still lands where the puzzle says)

  const samples: PathSample[] = [];
  let t = 0;
  // leave: along the floor from 0 to s0, speeding up evenly from where it was (or a standing start) to the push
  const vStart = s0 > 0.05 ? Math.min(found.push, Math.max(vIn, SWING.runFrom)) : found.push;
  const leaveT = s0 > 1e-6 ? (2 * s0) / (vStart + found.push) : 0;
  if (leaveT > 0) {
    const acc = (found.push - vStart) / leaveT;
    const n = Math.max(1, Math.ceil(leaveT / STEP));
    for (let i = 0; i < n; i++) {
      const tt = (leaveT * i) / n;
      samples.push({ t: tt, s: vStart * tt + 0.5 * acc * tt * tt, y: ya, v: vStart + acc * tt, vs: vStart + acc * tt, phase: 'leave' });
    }
  }
  t = leaveT;
  // swing: the angle from the take-off to the release, at the speed the height gives
  const { ps, py, rope, th0, push } = found;
  const e0 = e0Of(push);
  let th = th0;
  for (let guard = 0; guard < 40000; guard++) {
    const sx = ps + rope * Math.sin(th);
    const sy = py - rope * Math.cos(th);
    const v = Math.sqrt(Math.max(0.01, e0 - 2 * g * sy));
    samples.push({ t, s: sx, y: sy, v, vs: v * Math.cos(th), phase: 'swing' });
    if (th >= found.th) break;
    const dth = (v / rope) * STEP;
    if (th + dth >= found.th) {
      t += ((found.th - th) * rope) / v;
      th = found.th;
    } else {
      th += dth;
      t += STEP;
    }
  }
  const releaseAt = t;
  const rx = ps + rope * Math.sin(found.th);
  const ry = py - rope * Math.cos(found.th);
  const rv = Math.sqrt(Math.max(0, e0 - 2 * g * ry));
  const vs = rv * Math.cos(found.th);
  const vy0 = rv * Math.sin(found.th);
  // fly
  const nFly = Math.max(1, Math.ceil(found.land.t / STEP));
  for (let i = 1; i <= nFly; i++) {
    const tt = (found.land.t * i) / nFly;
    const vy = vy0 - g * tt;
    samples.push({ t: t + tt, s: rx + vs * tt, y: i === nFly ? yb : ry + vy0 * tt - 0.5 * g * tt * tt, v: Math.hypot(vs, vy), vs, phase: 'fly' });
  }
  t += found.land.t;
  const touchAt = t;
  // land: slow evenly from the touchdown to a stop on the middle of the cell (covered = left (2u - u^2) at u of the skid's time)
  const left = Math.max(0, run - found.land.s);
  const skidT = skidTime(left, vs);
  const v1 = Math.max(vs, (2 * left) / skidT); // (a slow touchdown takes its last step at the pace of the settle)
  const nSkid = Math.max(1, Math.ceil(skidT / STEP));
  for (let i = 1; i <= nSkid; i++) {
    const tt = (skidT * i) / nSkid;
    const u = tt / skidT;
    const end = i === nSkid;
    samples.push({ t: t + tt, s: end ? run : found.land.s + left * (2 * u - u * u), y: yb, v: end ? 0 : v1 * (1 - u), vs: end ? 0 : v1 * (1 - u), phase: 'land' });
  }
  t += skidT;
  return { samples, touchAt, seconds: t, pivot: [ps, py], rope, releaseAt, push, touchSpeed: vs, run, pendulum: true };
}

/** The fallback: a plain hop over the gap (no pendulum), still landing on the middle of the far cell. */
function hopPath(run: number, ya: number, yb: number, g: number, vIn: number): SwingPath {
  const peak = Math.max(ya, yb) + 1.5;
  const up = Math.sqrt(2 * g * (peak - ya));
  const T = up / g + Math.sqrt((2 * (peak - yb)) / g);
  const vs = Math.max(vIn, run / T);
  const samples: PathSample[] = [];
  const n = Math.max(2, Math.ceil(T / STEP));
  for (let i = 0; i <= n; i++) {
    const tt = (T * i) / n;
    const end = i === n;
    samples.push({ t: tt, s: end ? run : (run * tt) / T, y: end ? yb : ya + up * tt - 0.5 * g * tt * tt, v: end ? 0 : vs, vs: end ? 0 : vs, phase: end ? 'land' : 'fly' });
  }
  return { samples, touchAt: T, seconds: T, pivot: [run / 2, peak + 4], rope: 4, releaseAt: 0, push: up, touchSpeed: vs, run, pendulum: false };
}

/** Where along a path (along the ground, and up) and how fast, at time t (clamped to the path). */
export function pathAt(p: SwingPath, t: number): PathSample {
  const S = p.samples;
  if (t <= S[0].t) return S[0];
  if (t >= S[S.length - 1].t) return S[S.length - 1];
  let lo = 0;
  let hi = S.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >> 1;
    if (S[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const A = S[lo];
  const B = S[hi];
  const f = B.t > A.t ? (t - A.t) / (B.t - A.t) : 0;
  return { t, s: A.s + (B.s - A.s) * f, y: A.y + (B.y - A.y) * f, v: A.v + (B.v - A.v) * f, vs: A.vs + (B.vs - A.vs) * f, phase: f < 0.5 ? A.phase : B.phase };
}

/** The world point `s` metres from a towards b along the ground, at height y. */
function worldOf(a: Vec3, b: Vec3, run: number, s: number, y: number): [number, number, number] {
  const f = s / run;
  return [a[0] + (b[0] - a[0]) * f, y, a[2] + (b[2] - a[2]) * f];
}

/**
 * One swing in flight. It runs from `a` to `b` along its planned path; `chain()` (Space, in the last 40 %) hands it over to the
 * next swing at its touchdown (or at once, if it is already skidding), and `carry` (m/s) is how fast it goes on then.
 */
export class Flight {
  t = 0;
  chained = false;
  readonly a: Vec3;
  readonly b: Vec3;
  readonly reduce: boolean;
  readonly path: SwingPath;
  private chainedAt = Infinity;

  constructor(a: Vec3, b: Vec3, opts: PlanOptions = {}) {
    this.a = a;
    this.b = b;
    this.reduce = !!opts.reduce;
    this.path = planSwing(a, b, opts);
  }

  /** How long the whole swing takes, to the stop on the middle of the far cell. */
  get seconds(): number {
    return this.path.seconds;
  }

  get k(): number {
    return Math.min(1, this.t / this.path.seconds);
  }

  /** Over: stopped on the middle of the far cell, or (chained) at the hand-over to the next swing. */
  get done(): boolean {
    if (this.chained) return this.t >= this.path.touchAt || this.chainedAt >= this.path.touchAt;
    return this.t >= this.path.seconds;
  }

  get open(): boolean {
    return chainOpen(this.k);
  }

  get phase(): SwingPhase {
    return pathAt(this.path, this.t).phase;
  }

  /** How fast the body goes now (m/s, along the path). */
  get speed(): number {
    return pathAt(this.path, this.t).v;
  }

  /** True while the thread holds the weight (the pendulum). */
  get taut(): boolean {
    return this.t >= pathAt(this.path, 0).t && this.phase === 'swing';
  }

  advance(dt: number) {
    this.t += dt;
    if (this.chained && this.chainedAt <= this.path.touchAt) this.t = Math.min(this.t, this.path.touchAt);
  }

  point(): [number, number, number] {
    if (!this.chained && this.t >= this.path.seconds) return [this.b[0], this.b[1], this.b[2]];
    const p = pathAt(this.path, this.t);
    return worldOf(this.a, this.b, this.path.run, p.s, p.y);
  }

  /** The pivot of the pendulum in the world: what the body turns about while the thread holds it. */
  pivot(): [number, number, number] {
    return worldOf(this.a, this.b, this.path.run, this.path.pivot[0], this.path.pivot[1]);
  }

  /** Space, in the window: the swing hands over to the next at its touchdown (or at once, if it has touched down already). */
  chain(): boolean {
    if (!this.open || this.chained) return false;
    this.chained = true;
    this.chainedAt = this.t;
    return true;
  }

  /** How fast it goes on into the next swing, along the ground (m/s). */
  get carry(): number {
    return Math.min(SWING.maxSpeed, pathAt(this.path, Math.min(this.t, this.path.seconds)).vs * SWING.carryKeep);
  }
}
