// Vector, AABB and rotation helpers of the open world. Pure functions; no three.js, no DOM.
// Rotations follow src/core/math.ts: right-hand rule, `quarterMatrix` equals `rot`, `angleMatrix` equals `rotAngle`.
import type { V3 } from './types.ts';

export type Axis = 'x' | 'y' | 'z';
export const AXIS_INDEX: Record<Axis, 0 | 1 | 2> = { x: 0, y: 1, z: 2 };

/** Row-major 3x3. */
export type M3 = readonly number[];

export interface Aabb {
  min: V3;
  max: V3;
}

export const add3 = (a: readonly number[], b: readonly number[]): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub3 = (a: readonly number[], b: readonly number[]): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const scale3 = (a: readonly number[], k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot3 = (a: readonly number[], b: readonly number[]): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const len3 = (a: readonly number[]): number => Math.hypot(a[0], a[1], a[2]);
export const dist3 = (a: readonly number[], b: readonly number[]): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
export const copy3 = (a: readonly number[]): V3 => [a[0], a[1], a[2]];

/** The unit vector, or [0,0,0] for a vector too short to have a direction. */
export function unit3(a: readonly number[]): V3 {
  const l = Math.hypot(a[0], a[1], a[2]);
  return l > 1e-9 ? [a[0] / l, a[1] / l, a[2] / l] : [0, 0, 0];
}

export function finite3(a: readonly number[]): boolean {
  return Number.isFinite(a[0]) && Number.isFinite(a[1]) && Number.isFinite(a[2]);
}

export const IDENTITY: M3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

/** Rotation by q quarter turns about a principal axis (right-hand rule); every entry is exactly 0, 1 or -1. */
export function quarterMatrix(axis: Axis, q: number): M3 {
  const k = ((Math.round(q) % 4) + 4) % 4;
  const c = [1, 0, -1, 0][k];
  const s = [0, 1, 0, -1][k];
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** Rotation by an arbitrary angle (radians) about a principal axis. */
export function angleMatrix(axis: Axis, a: number): M3 {
  const c = Math.cos(a);
  const s = Math.sin(a);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

export function applyM(m: M3, v: readonly number[]): V3 {
  return [
    m[0] * v[0] + m[1] * v[1] + m[2] * v[2],
    m[3] * v[0] + m[4] * v[1] + m[5] * v[2],
    m[6] * v[0] + m[7] * v[1] + m[8] * v[2],
  ];
}

/** pivot + m (p - pivot) */
export function rotateAbout(m: M3, pivot: readonly number[], p: readonly number[]): V3 {
  const r = applyM(m, [p[0] - pivot[0], p[1] - pivot[1], p[2] - pivot[2]]);
  return [pivot[0] + r[0], pivot[1] + r[1], pivot[2] + r[2]];
}

/** The smallest AABB of the box [min, max] turned by `m` about `pivot` (all eight corners, so any angle works). */
export function rotateBox(min: readonly number[], max: readonly number[], m: M3, pivot: readonly number[]): Aabb {
  const lo: V3 = [Infinity, Infinity, Infinity];
  const hi: V3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < 8; i++) {
    const c = [i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]];
    const r = rotateAbout(m, pivot, c);
    for (let a = 0; a < 3; a++) {
      if (r[a] < lo[a]) lo[a] = r[a];
      if (r[a] > hi[a]) hi[a] = r[a];
    }
  }
  return { min: lo, max: hi };
}

/** A box turned by q quarter turns: exact, and the identity (q mod 4 = 0) returns the very same numbers. */
export function rotateBoxQuarter(min: readonly number[], max: readonly number[], axis: Axis, q: number, pivot: readonly number[]): Aabb {
  const k = ((Math.round(q) % 4) + 4) % 4;
  if (k === 0) return { min: copy3(min), max: copy3(max) };
  return rotateBox(min, max, quarterMatrix(axis, k), pivot);
}

export function shrinkBox(b: Aabb, by: number): Aabb {
  return { min: [b.min[0] + by, b.min[1] + by, b.min[2] + by], max: [b.max[0] - by, b.max[1] - by, b.max[2] - by] };
}

/** True when the interiors overlap by more than `eps` on every axis (touching faces do not overlap). */
export function overlaps(aMin: readonly number[], aMax: readonly number[], bMin: readonly number[], bMax: readonly number[], eps = 1e-6): boolean {
  return (
    aMin[0] < bMax[0] - eps && aMax[0] > bMin[0] + eps &&
    aMin[1] < bMax[1] - eps && aMax[1] > bMin[1] + eps &&
    aMin[2] < bMax[2] - eps && aMax[2] > bMin[2] + eps
  );
}

/** Per-axis overlap depth of two boxes (negative or zero = apart). */
export function overlapDepth(aMin: readonly number[], aMax: readonly number[], bMin: readonly number[], bMax: readonly number[]): V3 {
  return [
    Math.min(aMax[0], bMax[0]) - Math.max(aMin[0], bMin[0]),
    Math.min(aMax[1], bMax[1]) - Math.max(aMin[1], bMin[1]),
    Math.min(aMax[2], bMax[2]) - Math.max(aMin[2], bMin[2]),
  ];
}

/** True when the point is strictly inside the box. */
export function pointInside(p: readonly number[], min: readonly number[], max: readonly number[], eps = 1e-9): boolean {
  return p[0] > min[0] + eps && p[0] < max[0] - eps && p[1] > min[1] + eps && p[1] < max[1] - eps && p[2] > min[2] + eps && p[2] < max[2] - eps;
}

/**
 * Does the segment a->b pass through the interior of the box? Slab test. A segment lying in a face plane, or only
 * touching an edge, does not count.
 */
export function segmentHitsBox(a: readonly number[], b: readonly number[], min: readonly number[], max: readonly number[]): boolean {
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 3; i++) {
    const d = b[i] - a[i];
    if (Math.abs(d) < 1e-12) {
      if (!(a[i] > min[i] + 1e-9 && a[i] < max[i] - 1e-9)) return false;
    } else {
      let ta = (min[i] - a[i]) / d;
      let tb = (max[i] - a[i]) / d;
      if (ta > tb) [ta, tb] = [tb, ta];
      if (ta > t0) t0 = ta;
      if (tb < t1) t1 = tb;
      if (t0 >= t1 - 1e-12) return false;
    }
  }
  return t1 - t0 > 1e-9;
}

export const smoothstep = (x: number): number => {
  const k = x <= 0 ? 0 : x >= 1 ? 1 : x;
  return k * k * (3 - 2 * k);
};
