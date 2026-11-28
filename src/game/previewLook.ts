// The look of Fold Mode's preview (the group moves to the pose it would fold to; see World.preview): the skin it wears while it
// is there (cyan when the fold can be done, a red hatch when something is in the way), the rim round its solids, the faint
// outline it leaves where it stands now, the squares on the floor tiles the fold would open, and the red on the piece that is in
// the way. Only materials and geometry builders and the timing of the flash live here (no scene state), so the maths is testable.
//
// Colour: cyan is the one accent and marks what can be operated (docs/art-brief.md), so the possible fold is cyan. The blocked one
// is red AND hatched: the hatch is a screen-space diagonal stripe, so it reads without the hue (colour-blind players) and needs no
// texture. Both are drawn over the real meshes of the group (a coincident copy with its own material), so the kit's materials
// are never touched and nothing has to be put back when the preview ends.
import * as THREE from 'three';
import { CELL } from '../core/math.ts';
import type { LitTile } from './reach.ts';

/** The numbers of the preview, in one place (seconds, metres, 0..1 alpha). */
export const PREVIEW = {
  /** How long the group takes to its previewed pose, and back (the same ease); the skin and the marks fade over `fade`. */
  ease: 0.25,
  fade: 0.2,
  /** A fold that starts from a previewed pose first comes back to the pose it folds from, over this long (World.startAction). */
  lead: 0.16,
  /** A hand that takes hold of a previewed group brings it to where the hand is over this long (World.beginDrag). */
  take: 0.12,
  /** The skin of a fold that can be done: a light cyan tint, and a rim where the surface turns away from the eye. */
  ok: { color: '#5ff2ff', alpha: 0.2, rim: 0.5 },
  /** The skin of a blocked fold: red, with dark red stripes (a stripe of `period` CSS px at 45 degrees, `duty` of it dark). */
  blocked: { color: '#e5322d', alpha: 0.4, rim: 0.4, line: '#30040a', lineAlpha: 0.9, period: 11, duty: 0.42 },
  /** The solids' rim: bars `rim.width` metres thick on the edges of the group's boxes, standing `rim.grow` off them. */
  rim: { width: 0.2, grow: 0.08, ok: '#5ff2ff', blocked: '#e5322d', alpha: 0.95 },
  /**
   * The widths above are for a view where a metre is `px.metre` CSS px across; the section's diorama is smaller or larger by the size
   * of the puzzle and the window, so every width is scaled (`lineScale`, within `px.most` times) to stay about `px.rim` px on screen.
   */
  px: { metre: 14, most: 2.5 },
  /**
   * Where the group stands now: a thin line on the edges of its boxes, low alpha. A pale line with a dark core, so that it can be seen
   * over the pale limestone and over the dark city alike (a pale line alone was lost on the walls). Dashes were tried: they read as
   * scattered marks, not as a place.
   */
  outline: { width: 0.16, core: 0.07, grow: 0.06, color: '#f4f1ea', coreColor: '#1d2024', alpha: 0.42, coreAlpha: 0.5 },
  /**
   * The floor tiles the fold opens: a square inset by `inset` from the tile's edge, a bright frame `frame` wide (the accent at `glow`
   * times its light: it reads over the cyan skin too, and glows a little) between dark keylines `line` wide, over a light fill.
   */
  tile: { frame: '#5ff2ff', glow: 3.6, keyline: '#04323b', fill: '#064e5c', inset: 0.3, width: 0.36, line: 0.1, lift: 0.09, frameAlpha: 0.97, lineAlpha: 0.85, fillAlpha: 0.4, pulse: 0.16, period: 1.8 },
  /**
   * A shaft is a box taller than `above` metres (a tower's shaft going down into the haze, 29 m; the cube, 12 m, is not one): the rim
   * shows only its top `keep` metres (no bottom edges), and the skin is whole down to `keep` below its top and gone `fade` further down.
   */
  shaft: { above: 14, keep: 6, fade: 6 },
  /** The piece in the way: a red fill and edges, which flash twice when the blocked option comes up and then stand at `rest`. */
  blocker: { color: '#ff3b2f', fillRest: 0.26, fillPeak: 0.72, edgeRest: 0.85, grow: 0.15, tall: 6, edgeWidth: 0.18 },
};

/** How much wider than their base width the preview's lines are drawn, so that they are about as wide on the screen whatever the view: `pxPerMetre` is how many CSS px a metre is across at the puzzle. */
export function lineScale(pxPerMetre: number): number {
  return Math.min(PREVIEW.px.most, Math.max(1, PREVIEW.px.metre / Math.max(pxPerMetre, 1e-3)));
}

/** A smooth 0..1 ease in and out. */
export const ease = (k: number) => {
  const x = Math.min(1, Math.max(0, k));
  return x * x * (3 - 2 * x);
};

/** The two flashes of the blocker, as a 0..1 level at `t` seconds after the blocked option came up: two bumps 0.42 s apart, then none. */
export const FLASH = { count: 2, pitch: 0.42, length: 0.3 };
export function flashLevel(t: number): number {
  if (t < 0) return 0;
  const n = Math.floor(t / FLASH.pitch);
  if (n >= FLASH.count) return 0;
  const x = (t - n * FLASH.pitch) / FLASH.length;
  return x >= 1 ? 0 : Math.sin(Math.PI * x) ** 2;
}

/** A box in world metres. */
export interface Extent { min: readonly [number, number, number]; max: readonly [number, number, number] }

/** Boxes that touch or overlap and share their cross-section along the other two axes become one (a bridge of tiles is one bar of light, not a ladder). */
export function mergeAligned(boxes: readonly Extent[]): Extent[] {
  const out = boxes.map((b) => ({ min: [...b.min] as [number, number, number], max: [...b.max] as [number, number, number] }));
  const same = (a: number, b: number) => Math.abs(a - b) < 1e-3;
  for (let again = true; again; ) {
    again = false;
    for (let i = 0; i < out.length && !again; i++)
      for (let j = i + 1; j < out.length && !again; j++) {
        const a = out[i];
        const b = out[j];
        for (let k = 0; k < 3; k++) {
          const o = [0, 1, 2].filter((x) => x !== k);
          if (!o.every((x) => same(a.min[x], b.min[x]) && same(a.max[x], b.max[x]))) continue;
          if (a.max[k] < b.min[k] - 1e-3 || b.max[k] < a.min[k] - 1e-3) continue;
          a.min[k] = Math.min(a.min[k], b.min[k]);
          a.max[k] = Math.max(a.max[k], b.max[k]);
          out.splice(j, 1);
          again = true;
          break;
        }
      }
  }
  return out;
}

class Quads {
  readonly position: number[] = [];
  readonly index: number[] = [];
  readonly color: number[] = [];
  /** An axis-aligned box centred at (cx, cy, cz), `sx` x `sy` x `sz` metres. */
  box(cx: number, cy: number, cz: number, sx: number, sy: number, sz: number) {
    const base = this.position.length / 3;
    for (const x of [-1, 1]) for (const y of [-1, 1]) for (const z of [-1, 1]) this.position.push(cx + (x * sx) / 2, cy + (y * sy) / 2, cz + (z * sz) / 2);
    // vertex order: x, y, z each -1 then 1: index = 4 * (x > 0) + 2 * (y > 0) + (z > 0)
    for (const [a, b, c, d] of [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]) this.index.push(base + a, base + b, base + c, base + a, base + c, base + d);
  }
  /** A flat rectangle on the plane y = `y`, from (x0, z0) to (x1, z1), with an RGBA colour. */
  flat(x0: number, z0: number, x1: number, z1: number, y: number, rgba: readonly [number, number, number, number]) {
    const base = this.position.length / 3;
    this.position.push(x0, y, z0, x1, y, z0, x1, y, z1, x0, y, z1);
    for (let i = 0; i < 4; i++) this.color.push(...rgba);
    this.index.push(base, base + 1, base + 2, base, base + 2, base + 3);
  }
  geometry(withColor = false): THREE.BufferGeometry | null {
    if (!this.position.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.position, 3));
    if (withColor) g.setAttribute('color', new THREE.Float32BufferAttribute(this.color, 4));
    g.setIndex(this.index);
    return g;
  }
}

/**
 * The edges of each box as bars `width` thick (merged into one geometry), everything relative to `origin`. `grow` stands the bars
 * off the faces. A box taller than `shaft.above` shows only its top `shaft.keep` metres (a shaft goes down into the haze: no bottom edges).
 * `dash` cuts each edge into dashes (metres on, metres off).
 */
export function edgeBars(
  boxes: readonly Extent[],
  o: { width: number; grow: number; origin: THREE.Vector3; shaft?: { above: number; keep: number }; dash?: readonly [number, number] },
): THREE.BufferGeometry | null {
  const q = new Quads();
  const w = o.width;
  for (const b of mergeAligned(boxes)) {
    const min = [b.min[0] - o.grow - o.origin.x, b.min[1] - o.grow - o.origin.y, b.min[2] - o.grow - o.origin.z];
    const max = [b.max[0] + o.grow - o.origin.x, b.max[1] + o.grow - o.origin.y, b.max[2] + o.grow - o.origin.z];
    const cut = o.shaft !== undefined && max[1] - min[1] > o.shaft.above;
    if (cut) min[1] = max[1] - o.shaft!.keep;
    for (let axis = 0; axis < 3; axis++) {
      const [u, v] = [0, 1, 2].filter((x) => x !== axis);
      for (const pu of [min[u], max[u]])
        for (const pv of [min[v], max[v]]) {
          if (cut && axis !== 1 && (u === 1 ? pu : pv) === min[1]) continue; // (the cut bottom of a shaft)
          const from = min[axis];
          const to = max[axis];
          const segments: [number, number][] = [];
          if (o.dash) {
            const [on, off] = o.dash;
            const n = Math.max(1, Math.round((to - from + off) / (on + off)));
            const len = (to - from - (n - 1) * off) / n; // (the dashes are even, and the first and last touch the corners)
            for (let i = 0; i < n; i++) segments.push([from + i * (len + off), from + i * (len + off) + len]);
          } else segments.push([from, to]);
          for (const [s0, s1] of segments) {
            const c = [0, 0, 0];
            const size = [w, w, w];
            c[axis] = (s0 + s1) / 2;
            size[axis] = s1 - s0 + w; // (the bars overlap at the corners: no notch)
            c[u] = pu;
            c[v] = pv;
            q.box(c[0], c[1], c[2], size[0], size[1], size[2]);
          }
        }
    }
  }
  return q.geometry();
}

/**
 * A square on each tile (a bright frame between two dark keylines, over a light fill; RGBA vertex colours, HDR in the frame),
 * relative to `origin`. The keylines keep the frame readable over pale limestone, the frame over the cyan skin.
 */
export function tileMarks(tiles: readonly Pick<LitTile, 'x' | 'y' | 'z'>[], origin: THREE.Vector3, k = 1): THREE.BufferGeometry | null {
  const q = new Quads();
  const t = PREVIEW.tile;
  const hot = new THREE.Color(t.frame).multiplyScalar(t.glow);
  const keyline = new THREE.Color(t.keyline);
  const fillColor = new THREE.Color(t.fill);
  const frame: [number, number, number, number] = [hot.r, hot.g, hot.b, t.frameAlpha];
  const dark: [number, number, number, number] = [keyline.r, keyline.g, keyline.b, t.lineAlpha];
  const fill: [number, number, number, number] = [fillColor.r, fillColor.g, fillColor.b, t.fillAlpha];
  const h0 = CELL / 2 - t.inset; // the frame's outer edge, and its inner edge
  const h1 = h0 - t.width * k;
  const line = t.line * k;
  /** A square ring from `out` in to `inn` (half-sides) round (x, z). */
  const ring = (x: number, z: number, y: number, out: number, inn: number, rgba: readonly [number, number, number, number]) => {
    q.flat(x - out, z - out, x + out, z - inn, y, rgba);
    q.flat(x - out, z + inn, x + out, z + out, y, rgba);
    q.flat(x - out, z - inn, x - inn, z + inn, y, rgba);
    q.flat(x + inn, z - inn, x + out, z + inn, y, rgba);
  };
  for (const tile of tiles) {
    const x = tile.x - origin.x;
    const y = tile.y + t.lift - origin.y;
    const z = tile.z - origin.z;
    q.flat(x - h1, z - h1, x + h1, z + h1, y, fill);
    ring(x, z, y, h0, h1, frame);
    ring(x, z, y, h0 + line, h0, dark);
    ring(x, z, y, h1, h1 - line, dark);
  }
  return q.geometry(true);
}

const SKIN_VERT = /* glsl */ `
varying vec3 vN;
varying vec3 vV;
varying float vY;
#include <common>
void main() {
  #include <beginnormal_vertex>
  #include <defaultnormal_vertex>
  #include <begin_vertex>
  #include <project_vertex>
  vec4 wp = vec4(transformed, 1.0);
  #ifdef USE_INSTANCING
    wp = instanceMatrix * wp;
  #endif
  vY = (modelMatrix * wp).y;
  vN = normalize(transformedNormal);
  vV = normalize(-mvPosition.xyz);
}`;

const SKIN_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
uniform float uRim;
uniform float uOpacity;
uniform float uHatch;
uniform vec3 uLine;
uniform float uLineAlpha;
uniform float uPeriod;
uniform float uDuty;
uniform float uPx;
uniform vec2 uFade;
varying vec3 vN;
varying vec3 vV;
varying float vY;
void main() {
  float fres = pow(1.0 - abs(dot(normalize(vN), normalize(vV))), 2.0);
  vec3 col = uColor;
  float a = uAlpha + uRim * fres;
  if (uHatch > 0.5) {
    // diagonal stripes in screen pixels (the render target's, so the buffer's scale is divided out)
    float s = (gl_FragCoord.x + gl_FragCoord.y) / (uPeriod * uPx);
    float f = fract(s);
    float aa = max(fwidth(s), 0.001);
    float line = 1.0 - smoothstep(uDuty - aa, uDuty + aa, f);
    col = mix(col, uLine, line);
    a = mix(a, uLineAlpha, line);
  }
  a *= smoothstep(uFade.x, uFade.y, vY); // (uFade: the height where the skin is gone, and the height where it is whole)
  gl_FragColor = vec4(col, a * uOpacity);
  #include <colorspace_fragment>
}`;

/** The coat laid over the moved group: a coincident copy of its meshes with this material (see World.skinFor). */
export function skinMaterial(kind: 'ok' | 'blocked'): THREE.ShaderMaterial {
  const look = kind === 'ok' ? PREVIEW.ok : PREVIEW.blocked;
  const hatched = kind === 'blocked';
  const line = hatched ? PREVIEW.blocked : null;
  const m = new THREE.ShaderMaterial({
    uniforms: {
      uColor: { value: new THREE.Color(look.color) },
      uAlpha: { value: look.alpha },
      uRim: { value: look.rim },
      uOpacity: { value: 0 },
      uHatch: { value: hatched ? 1 : 0 },
      uLine: { value: new THREE.Color(line?.line ?? '#000000') },
      uLineAlpha: { value: line?.lineAlpha ?? 0 },
      uPeriod: { value: line?.period ?? 10 },
      uDuty: { value: line?.duty ?? 0.4 },
      uPx: { value: 1 },
      uFade: { value: new THREE.Vector2(-1e5, -1e5 + 1) },
    },
    vertexShader: SKIN_VERT,
    fragmentShader: SKIN_FRAG,
    transparent: true,
    depthWrite: false,
    fog: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2,
  });
  m.name = `preview-skin-${kind}`;
  m.customProgramCacheKey = () => 'preview-skin';
  m.onBeforeRender = (renderer) => {
    m.uniforms.uPx.value = renderer.getPixelRatio();
  };
  return m;
}

const basic = (color: string, extra: THREE.MeshBasicMaterialParameters = {}) =>
  new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, depthWrite: false, fog: false, side: THREE.DoubleSide, ...extra });

/** Every material of the preview, and how visible each is: `show` (0..1, the fade in and out), `time` (seconds, for the pulse) and `flash` (0..1) set them all. */
export class PreviewLook {
  readonly skinOk = skinMaterial('ok');
  readonly skinBlocked = skinMaterial('blocked');
  readonly rimOk = basic(PREVIEW.rim.ok, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  readonly rimBlocked = basic(PREVIEW.rim.blocked, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  // (seen through what stands in front of it: where the group is now matters even when a wall hides it)
  readonly outline = basic(PREVIEW.outline.color, { depthTest: false });
  readonly outlineCore = basic(PREVIEW.outline.coreColor, { depthTest: false });
  readonly tiles = basic('#ffffff', { vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
  readonly blockFill = basic(PREVIEW.blocker.color);
  readonly blockEdge = basic(PREVIEW.blocker.color, { polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });

  all(): THREE.Material[] {
    return [this.skinOk, this.skinBlocked, this.rimOk, this.rimBlocked, this.outline, this.outlineCore, this.tiles, this.blockFill, this.blockEdge];
  }

  /** The skin is whole down to `PREVIEW.shaft.keep` below `top` (the top of the group's shaft) and gone `PREVIEW.shaft.fade` further down; `null`: no shaft, the skin is whole. */
  fadeBelow(top: number | null) {
    const { keep, fade } = PREVIEW.shaft;
    for (const s of [this.skinOk, this.skinBlocked]) s.uniforms.uFade.value.set(top === null ? -1e5 : top - keep - fade, top === null ? -1e5 + 1 : top - keep);
  }

  /** `calm`: reduceMotion (the tiles stand steady and the blocker shows without its flashes). */
  set(show: number, time: number, flash: number, calm: boolean) {
    for (const s of [this.skinOk, this.skinBlocked]) s.uniforms.uOpacity.value = show;
    this.rimOk.opacity = this.rimBlocked.opacity = PREVIEW.rim.alpha * show;
    this.outline.opacity = PREVIEW.outline.alpha * show;
    this.outlineCore.opacity = PREVIEW.outline.coreAlpha * show;
    const t = PREVIEW.tile;
    this.tiles.opacity = show * (calm ? 1 : 1 - t.pulse + t.pulse * Math.sin((time * 2 * Math.PI) / t.period));
    const b = PREVIEW.blocker;
    const f = calm ? 0 : flash;
    this.blockFill.opacity = show * (b.fillRest + (b.fillPeak - b.fillRest) * f);
    this.blockEdge.opacity = show * (b.edgeRest + (1 - b.edgeRest) * f);
  }

  dispose() {
    for (const m of this.all()) m.dispose();
  }
}
