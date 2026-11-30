// Draws a level of the open world (src/open/levels/<name>.ts) as SVG and PNG images, for judging a layout by eye.
//
//   node tools/open/mapshot.ts area3 <outdir> [--routes] [--rings] [--zoom=x0,z0,x1,z1[,scale]] [--zoom-elev=n|w,h0,h1,y0,y1[,scale]]
//
// The level id 'area3q' is area 3 with the SW and NE quarters composed on it (tools/open/area3-routes-quarters.ts), drawn with the routes of both modules.
//
// Writes <name>-plan.png (+ .svg), <name>-elev-n.png (looking north), <name>-elev-w.png (looking west), and with --routes
// <name>-routes.png (the plan with the paths of the bot routes of tools/open/<name>-routes.ts, coloured by height).
// --rings also draws every ring's range (30 m unless the ring has its own). --zoom also writes <name>-zoom.png: the plan of that part
// (x0,z0 to x1,z1 in metres, at `scale` pixels per metre, 14 by default) with the id of every box, and the routes if --routes is given.
// --zoom-elev also writes <name>-elev-zoom-<dir>.png: the elevation of that part (looking north: h is x, looking west: h is -z; y0 to y1 in metres; `scale` 8 by default),
// with the routes (their feet heights) if --routes is given.
//
// What is drawn: boxes shaded by their top height (the number is the top), the groups in their `initial` pose with the other
// poses dashed, rings, handles, objectives (keystones are diamonds, cranes circles), the goal and the spawn. Masses are
// clipped at the bottom of the view. The PNGs are rendered by Playwright's Chromium (see tests/e2e/browser.cjs).
import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { BoxDef, GroupDef, LevelDef, V3 } from '../../src/open/types.ts';
import { turnPoseBoxes, type TurnGroupDef } from '../../src/open/world.ts';
import { giveKeystones, levelWithKeystones, runRoute, type RouteStep } from '../../src/open/bot.ts';
import { OpenWorld } from '../../src/open/world.ts';

const HERE = dirname(fileURLToPath(import.meta.url));

/** A route a level's routes module exports (tools/open/<name>-routes.ts). */
export interface MapRoute {
  id: string;
  steps: RouteStep[];
  /** Where it starts (default: the spawn). */
  start?: V3;
  maxSeconds: number;
  /** The keystones the player has at the start (the level gets stand-ins when it has fewer: `levelWithKeystones`). */
  keystones?: number;
}

interface DrawBox {
  id: string;
  min: V3;
  max: V3;
  top: number;
  group?: string;
  /** Another pose of a group: drawn dashed. */
  ghost?: boolean;
  label?: string;
}

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const f1 = (n: number): string => (Math.round(n * 10) / 10).toString();

/** Light for low tops, dark for high ones: one hue, so the route colours stand out. */
function topColour(top: number, group = false): string {
  const t = Math.max(0, Math.min(1, (top + 5) / 95));
  const l = 93 - 52 * t;
  return group ? `hsl(32, 70%, ${Math.min(88, l + 8)}%)` : `hsl(205, 22%, ${l}%)`;
}

/** The route ramp: blue at the bottom through violet and red to yellow at the top. */
function routeColour(y: number): string {
  const t = Math.max(0, Math.min(1, (y + 5) / 95));
  const hue = 235 - 295 * t; // 235 (blue) -> -60 (= 300, magenta) ... wraps through red to orange-yellow
  const h = ((hue % 360) + 360) % 360;
  return `hsl(${h.toFixed(0)}, 92%, ${(40 - 4 * t).toFixed(0)}%)`;
}

/** All boxes as drawn: static ones, groups in their initial pose, and the other poses of every group as ghosts. */
export function drawBoxes(level: LevelDef): DrawBox[] {
  const out: DrawBox[] = [];
  const groups = new Map<string, GroupDef>(level.groups.map((g) => [g.id, g]));
  for (const b of level.boxes) {
    if (b.group === undefined) out.push({ id: b.id, min: b.min, max: b.max, top: b.max[1], label: b.label?.en });
  }
  for (const g of level.groups) {
    const defs: BoxDef[] = level.boxes.filter((b) => b.group === g.id);
    if (g.kind === 'turn') {
      for (let i = 0; i < g.states.length; i++) {
        const posed = turnPoseBoxes(g as TurnGroupDef, defs, i);
        for (const b of posed) out.push({ id: b.id, min: b.min, max: b.max, top: b.max[1], group: g.id, ghost: i !== g.initial, label: defs.find((d) => d.id === b.id)?.label?.en });
      }
    } else {
      for (let i = 0; i < g.offsets.length; i++) {
        const off = g.offsets[i].map((c, a) => c - g.offsets[0][a]);
        for (const b of defs) {
          const min: V3 = [b.min[0] + off[0], b.min[1] + off[1], b.min[2] + off[2]];
          const max: V3 = [b.max[0] + off[0], b.max[1] + off[1], b.max[2] + off[2]];
          out.push({ id: b.id, min, max, top: max[1], group: g.id, ghost: i !== g.initial, label: b.label?.en });
        }
      }
    }
  }
  void groups;
  // painter's order: low tops first, the other poses (dashed outlines) last so that no box paints over them
  out.sort((a, b) => Number(!!a.ghost) - Number(!!b.ghost) || a.top - b.top);
  return out;
}

interface View {
  /** pixels per metre */
  s: number;
  x0: number;
  x1: number;
  /** the vertical extent in world units (z for the plan, y for an elevation) */
  v0: number;
  v1: number;
  margin: number;
}

function frame(view: View, widthM: number, heightM: number): { w: number; h: number } {
  return { w: Math.round(widthM * view.s + 2 * view.margin), h: Math.round(heightM * view.s + 2 * view.margin) };
}

function gridLines(view: View, axisX: (x: number) => number, axisV: (v: number) => number, vLabel: (v: number) => string, vStep: number, vFrom: number, vTo: number): string {
  let g = '';
  const step = view.s >= 10 ? 5 : 25;
  for (let x = Math.ceil(view.x0 / step) * step; x <= view.x1; x += step) {
    g += `<line x1="${f1(axisX(x))}" y1="${f1(axisV(view.v0))}" x2="${f1(axisX(x))}" y2="${f1(axisV(view.v1))}" stroke="#c7ccd1" stroke-width="${x === 0 ? 1.2 : 0.5}"/>`;
    g += `<text x="${f1(axisX(x))}" y="${f1(view.margin - 8)}" font-size="11" text-anchor="middle" fill="#555">${x}</text>`;
  }
  vStep = view.s >= 10 ? 5 : vStep;
  for (let v = Math.ceil(vFrom / vStep) * vStep; v <= vTo; v += vStep) {
    g += `<line x1="${f1(axisX(view.x0))}" y1="${f1(axisV(v))}" x2="${f1(axisX(view.x1))}" y2="${f1(axisV(v))}" stroke="#c7ccd1" stroke-width="${v === 0 ? 1.2 : 0.5}"/>`;
    g += `<text x="${f1(view.margin - 6)}" y="${f1(axisV(v) + 4)}" font-size="11" text-anchor="end" fill="#555">${vLabel(v)}</text>`;
  }
  return g;
}

export interface PlanOptions {
  rings?: boolean;
  routes?: { id: string; path: V3[] }[];
  /** Draw only this part of the plan (metres) at `scale` pixels per metre; box ids are drawn when the scale is 10 or more. */
  zoom?: { x0: number; z0: number; x1: number; z1: number; scale?: number };
  /** Draw only this part of an elevation: `h0` to `h1` along the horizontal axis of the view (x looking north, -z looking west), `y0` to `y1` up. */
  zoomElev?: { h0: number; h1: number; y0: number; y1: number; scale?: number };
}

function marks(level: LevelDef, proj: (p: V3) => [number, number], s: number, opts: PlanOptions, elevation: boolean): string {
  let g = '';
  const text = (x: number, y: number, t: string, fill = '#111', size = 10, anchor = 'start'): string =>
    `<text x="${f1(x)}" y="${f1(y)}" font-size="${size}" text-anchor="${anchor}" fill="${fill}" stroke="#fff" stroke-width="2.5" paint-order="stroke" stroke-linejoin="round">${esc(t)}</text>`;
  for (const a of level.anchors) {
    const [x, y] = proj(a.at);
    if (opts.rings && !elevation) {
      const r = (a.range ?? 30) * s;
      g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="rgba(0,160,170,0.05)" stroke="#009aa5" stroke-width="0.8" stroke-dasharray="5 4"/>`;
    }
    g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="4.5" fill="none" stroke="#007f89" stroke-width="2.2"/>`;
    g += text(x + 6, y - 5, `${a.id} ${f1(a.at[1])}`, '#006a73', 10);
  }
  for (const h of level.handles) {
    const [x, y] = proj(h.at);
    g += `<rect x="${f1(x - 3.5)}" y="${f1(y - 3.5)}" width="7" height="7" fill="#e0a000" stroke="#5a4100" stroke-width="1"/>`;
    g += text(x + 6, y + 4, `${h.id}→${h.controls}`, '#6b4d00', 9);
  }
  for (const o of level.objectives) {
    const [x, y] = proj(o.at);
    if (o.kind === 'keystone') {
      g += `<path d="M${f1(x)} ${f1(y - 7)} L${f1(x + 6)} ${f1(y)} L${f1(x)} ${f1(y + 7)} L${f1(x - 6)} ${f1(y)} Z" fill="#d6246e" stroke="#6d0f37" stroke-width="1.2"/>`;
    } else {
      g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="4" fill="#2a9d3f" stroke="#145a22" stroke-width="1.2"/>`;
    }
    g += text(x + 8, y + 3, o.id, o.kind === 'keystone' ? '#a0124f' : '#1b6a2b', 10);
  }
  {
    const [x, y] = proj(level.goal.at);
    g += `<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(Math.max(5, level.goal.radius * s))}" fill="rgba(214,36,110,0.18)" stroke="#d6246e" stroke-width="1.5"/>`;
    g += text(x + 8, y - 8, `goal (${level.goal.requires} keystones)`, '#a0124f', 10);
    const [sx, sy] = proj(level.spawn.at);
    g += `<path d="M${f1(sx)} ${f1(sy - 8)} L${f1(sx + 6)} ${f1(sy + 5)} L${f1(sx - 6)} ${f1(sy + 5)} Z" fill="#111"/>`;
    g += text(sx + 9, sy + 4, 'spawn', '#111', 10);
  }
  return g;
}

export function planSvg(level: LevelDef, opts: PlanOptions = {}): { svg: string; w: number; h: number } {
  const zm = opts.zoom;
  const view: View = zm ? { s: zm.scale ?? 14, x0: zm.x0, x1: zm.x1, v0: zm.z0, v1: zm.z1, margin: 36 } : { s: 5, x0: -125, x1: 125, v0: -108, v1: 93, margin: 36 };
  const { w, h } = frame(view, view.x1 - view.x0, view.v1 - view.v0);
  const X = (x: number): number => view.margin + (x - view.x0) * view.s;
  const Z = (z: number): number => view.margin + (z - view.v0) * view.s;
  const proj = (p: V3): [number, number] => [X(p[0]), Z(p[2])];
  let body = '';
  body += `<rect x="${view.margin}" y="${view.margin}" width="${f1((view.x1 - view.x0) * view.s)}" height="${f1((view.v1 - view.v0) * view.s)}" fill="#f6f7f8"/>`;
  body += gridLines(view, X, Z, (v) => String(v), 25, view.v0, view.v1);
  // the footprint limit: |z + 7.5| <= 100
  body += `<rect x="${f1(X(-125))}" y="${f1(Z(-107.5))}" width="${f1(250 * view.s)}" height="${f1(200 * view.s)}" fill="none" stroke="#b00020" stroke-width="1" stroke-dasharray="8 5"/>`;
  for (const b of drawBoxes(level)) {
    const x = X(b.min[0]);
    const y = Z(b.min[2]);
    const bw = (b.max[0] - b.min[0]) * view.s;
    const bh = (b.max[2] - b.min[2]) * view.s;
    if (b.ghost) {
      body += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(bh)}" fill="none" stroke="#c46a00" stroke-width="1" stroke-dasharray="4 3"/>`;
      continue;
    }
    body += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(bh)}" fill="${topColour(b.top, b.group !== undefined)}" stroke="${b.group ? '#a85a00' : '#39424a'}" stroke-width="${b.group ? 1.2 : 0.6}"/>`;
  }
  for (const b of drawBoxes(level)) {
    if (b.ghost) continue;
    const bw = (b.max[0] - b.min[0]) * view.s;
    const bh = (b.max[2] - b.min[2]) * view.s;
    if (bw * bh < 380) continue; // a step or a pole: no number
    const cx = X((b.min[0] + b.max[0]) / 2);
    const cy = Z((b.min[2] + b.max[2]) / 2);
    const dark = b.top > 40;
    body += `<text x="${f1(cx)}" y="${f1(cy + 4)}" font-size="${bw > 60 ? 13 : 10}" text-anchor="middle" fill="${dark ? '#fff' : '#111'}">${f1(b.top)}</text>`;
    if (b.label && bw > 70 && bh > 40) body += `<text x="${f1(cx)}" y="${f1(cy + 17)}" font-size="9" text-anchor="middle" fill="${dark ? '#ddd' : '#333'}">${esc(b.label)}</text>`;
  }
  if (view.s >= 10) {
    // zoomed: every box's id, small, at its top-left corner
    for (const b of drawBoxes(level)) {
      if (b.ghost) continue;
      const bw = (b.max[0] - b.min[0]) * view.s;
      if (bw < 22) continue;
      body += `<text x="${f1(X(b.min[0]) + 2)}" y="${f1(Z(b.min[2]) + 9)}" font-size="8" fill="${b.top > 40 ? '#eee' : '#333'}">${esc(b.id)}</text>`;
    }
  }
  if (opts.routes) {
    const segs: { x1: number; y1: number; x2: number; y2: number; colour: string }[] = [];
    for (const r of opts.routes) {
      for (let i = 1; i < r.path.length; i++) {
        const a = r.path[i - 1];
        const c = r.path[i];
        if (Math.hypot(c[0] - a[0], c[2] - a[2]) < 0.05 && Math.abs(c[1] - a[1]) < 0.05) continue;
        const [x1, y1] = proj(a);
        const [x2, y2] = proj(c);
        segs.push({ x1, y1, x2, y2, colour: routeColour((a[1] + c[1]) / 2) });
      }
    }
    for (const g of segs) body += `<line x1="${f1(g.x1)}" y1="${f1(g.y1)}" x2="${f1(g.x2)}" y2="${f1(g.y2)}" stroke="#fff" stroke-width="5" stroke-linecap="round" opacity="0.7"/>`;
    for (const g of segs) body += `<line x1="${f1(g.x1)}" y1="${f1(g.y1)}" x2="${f1(g.x2)}" y2="${f1(g.y2)}" stroke="${g.colour}" stroke-width="2.6" stroke-linecap="round"/>`;
  }
  body += marks(level, proj, view.s, opts, false);
  // a legend: the shading ramp (box tops) and, with routes, the route ramp (feet height)
  const lx = view.margin + 8;
  const ly = h - 8;
  if (zm) return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Segoe UI, Arial, sans-serif">${body}<text x="${view.margin}" y="14" font-size="13" font-weight="600" fill="#111">${esc(level.id)} plan, x ${view.x0}..${view.x1}, z ${view.v0}..${view.v1}; top height in metres</text></svg>`, w, h };
  body += `<rect x="${lx - 4}" y="${ly - 40}" width="${opts.routes ? 470 : 330}" height="40" fill="#fff" opacity="0.9"/>`;
  for (let i = 0; i <= 9; i++) {
    const top = i * 10;
    body += `<rect x="${lx + i * 17}" y="${ly - 36}" width="17" height="10" fill="${topColour(top)}" stroke="#39424a" stroke-width="0.4"/>`;
    if (i % 3 === 0) body += `<text x="${lx + i * 17}" y="${ly - 3}" font-size="9" fill="#333">${top}</text>`;
  }
  body += `<text x="${lx}" y="${ly - 40 + 8}" font-size="9" fill="#333">top of a box (m)</text>`;
  body += `<rect x="${lx + (opts.routes ? 340 : 200)}" y="${ly - 36}" width="22" height="10" fill="none" stroke="#c46a00" stroke-dasharray="4 3"/><text x="${lx + (opts.routes ? 366 : 226)}" y="${ly - 27}" font-size="9" fill="#333">another pose of a fold</text>`;
  if (opts.routes) {
    for (let i = 0; i <= 9; i++) body += `<rect x="${lx + 190 + i * 14}" y="${ly - 36}" width="14" height="10" fill="${routeColour(i * 10)}"/>`;
    for (const i of [0, 3, 6, 9]) body += `<text x="${lx + 190 + i * 14}" y="${ly - 3}" font-size="9" fill="#333">${i * 10}</text>`;
    body += `<text x="${lx + 190}" y="${ly - 40 + 8}" font-size="9" fill="#333">route: feet height (m)</text>`;
  }
  body += `<text x="${view.margin}" y="14" font-size="13" font-weight="600" fill="#111">${esc(level.id)} plan: x east →, z south ↓ (north is up); top height in metres${opts.rings ? '; dashed circles = ring range' : ''}</text>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Segoe UI, Arial, sans-serif">${body}</svg>`, w, h };
}

/** An elevation: `dir` 'n' looks north (x runs right, nearer = larger z), 'w' looks west (north runs right, nearer = larger x). */
export function elevationSvg(level: LevelDef, dir: 'n' | 'w', opts: PlanOptions = {}): { svg: string; w: number; h: number } {
  const north = dir === 'n';
  const ze = opts.zoomElev;
  const yTop = ze ? ze.y1 : 95;
  const yBot = ze ? ze.y0 : -30;
  const view: View = ze
    ? { s: ze.scale ?? 8, x0: north ? ze.h0 : -ze.h1, x1: north ? ze.h1 : -ze.h0, v0: yBot, v1: yTop, margin: 36 }
    : north
      ? { s: 4, x0: -125, x1: 125, v0: yBot, v1: yTop, margin: 36 }
      : { s: 4.8, x0: -108, x1: 93, v0: yBot, v1: yTop, margin: 36 };
  const { w, h } = frame(view, view.x1 - view.x0, view.v1 - view.v0);
  // horizontal coordinate of a world point: looking north it is x; looking west it is -z (north to the right)
  const hx = (p: readonly number[]): number => (north ? p[0] : -p[2]);
  const hlo = north ? view.x0 : -view.x1;
  const hhi = north ? view.x1 : -view.x0;
  const X = (u: number): number => view.margin + (u - hlo) * view.s;
  const Y = (y: number): number => view.margin + (view.v1 - y) * view.s;
  const proj = (p: V3): [number, number] => [X(hx(p)), Y(p[1])];
  let body = '';
  body += `<rect x="${view.margin}" y="${view.margin}" width="${f1((hhi - hlo) * view.s)}" height="${f1((view.v1 - view.v0) * view.s)}" fill="#f6f7f8"/>`;
  const hStep = ze ? 5 : 25;
  for (let u = Math.ceil(hlo / hStep) * hStep; u <= hhi; u += hStep) {
    body += `<line x1="${f1(X(u))}" y1="${f1(Y(view.v0))}" x2="${f1(X(u))}" y2="${f1(Y(view.v1))}" stroke="#c7ccd1" stroke-width="${u === 0 ? 1.2 : 0.5}"/>`;
    body += `<text x="${f1(X(u))}" y="${f1(view.margin - 8)}" font-size="11" text-anchor="middle" fill="#555">${north ? u : -u}</text>`;
  }
  for (let y = Math.ceil(yBot / 5) * 5; y <= yTop; y += 5) {
    const major = y % 10 === 0;
    body += `<line x1="${f1(X(hlo))}" y1="${f1(Y(y))}" x2="${f1(X(hhi))}" y2="${f1(Y(y))}" stroke="#c7ccd1" stroke-width="${y === 0 ? 1.2 : major ? 0.5 : 0.25}"/>`;
    if (major) body += `<text x="${view.margin - 6}" y="${f1(Y(y) + 4)}" font-size="11" text-anchor="end" fill="#555">${y}</text>`;
  }
  body += `<line x1="${f1(X(hlo))}" y1="${f1(Y(level.killY))}" x2="${f1(X(hhi))}" y2="${f1(Y(level.killY))}" stroke="#b00020" stroke-width="1" stroke-dasharray="8 5"/>`;
  body += `<text x="${f1(X(hhi) - 4)}" y="${f1(Y(level.killY) - 4)}" font-size="10" text-anchor="end" fill="#b00020">killY ${level.killY}</text>`;
  // far to near
  const depth = (b: DrawBox): number => (north ? b.min[2] + b.max[2] : b.min[0] + b.max[0]);
  const boxes = drawBoxes(level).sort((a, b) => Number(!!a.ghost) - Number(!!b.ghost) || depth(a) - depth(b));
  for (const b of boxes) {
    const u0 = Math.min(hx(b.min), hx(b.max));
    const u1 = Math.max(hx(b.min), hx(b.max));
    const x = X(u0);
    const y = Y(b.max[1]);
    const bw = (u1 - u0) * view.s;
    const bh = (Math.max(b.max[1], yBot) - Math.max(b.min[1], yBot)) * view.s;
    if (b.ghost) {
      body += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(bh)}" fill="none" stroke="#c46a00" stroke-width="0.8" stroke-dasharray="4 3"/>`;
      continue;
    }
    body += `<rect x="${f1(x)}" y="${f1(y)}" width="${f1(bw)}" height="${f1(bh)}" fill="${topColour(b.top, b.group !== undefined)}" fill-opacity="0.88" stroke="${b.group ? '#a85a00' : '#39424a'}" stroke-width="${b.group ? 1 : 0.5}"/>`;
  }
  if (ze && view.s >= 8) {
    for (const b of boxes) {
      if (b.ghost) continue;
      const u0 = Math.min(hx(b.min), hx(b.max));
      const u1 = Math.max(hx(b.min), hx(b.max));
      if (u1 < hlo || u0 > hhi || b.max[1] < yBot || b.min[1] > yTop) continue;
      if ((u1 - u0) * view.s < 20) continue;
      body += `<text x="${f1(X(Math.max(u0, hlo)) + 2)}" y="${f1(Y(Math.min(b.max[1], yTop)) + 9)}" font-size="8" fill="${b.top > 40 ? '#eee' : '#222'}">${esc(b.id)} ${f1(b.top)}</text>`;
    }
  }
  if (opts.routes) {
    const segs: { x1: number; y1: number; x2: number; y2: number; colour: string }[] = [];
    for (const r of opts.routes)
      for (let i = 1; i < r.path.length; i++) {
        const a = r.path[i - 1];
        const c = r.path[i];
        if (Math.hypot(c[0] - a[0], c[2] - a[2]) < 0.05 && Math.abs(c[1] - a[1]) < 0.05) continue;
        const [x1, y1] = proj(a);
        const [x2, y2] = proj(c);
        segs.push({ x1, y1, x2, y2, colour: routeColour((a[1] + c[1]) / 2) });
      }
    for (const g of segs) body += `<line x1="${f1(g.x1)}" y1="${f1(g.y1)}" x2="${f1(g.x2)}" y2="${f1(g.y2)}" stroke="#fff" stroke-width="4" stroke-linecap="round" opacity="0.7"/>`;
    for (const g of segs) body += `<line x1="${f1(g.x1)}" y1="${f1(g.y1)}" x2="${f1(g.x2)}" y2="${f1(g.y2)}" stroke="${g.colour}" stroke-width="2" stroke-linecap="round"/>`;
  }
  body += marks(level, proj, view.s, { ...opts, rings: false }, true);
  body += `<text x="${view.margin}" y="14" font-size="13" font-weight="600" fill="#111">${esc(level.id)} elevation, looking ${north ? 'north (x east →)' : 'west (north →)'}; height in metres</text>`;
  return { svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="Segoe UI, Arial, sans-serif">${body}</svg>`, w, h };
}

/** The path of a route: the feet position at every tick. */
export function routePath(level: LevelDef, r: MapRoute): { id: string; path: V3[]; ok: boolean; reason: string } {
  const path: V3[] = [];
  const lv = r.keystones ? levelWithKeystones(level, r.keystones) : level;
  const world = new OpenWorld(lv);
  if (r.keystones) giveKeystones(world, r.keystones);
  const res = runRoute(lv, r.steps, {
    maxSeconds: r.maxSeconds,
    start: r.start,
    world,
    observe: (_w, p) => {
      path.push([p.feet[0], p.feet[1], p.feet[2]]);
    },
  });
  return { id: r.id, path, ok: res.ok, reason: res.reason };
}

async function loadLevel(name: string): Promise<LevelDef> {
  if (name === 'area3q') {
    // area 3 with the SW and NE quarters composed on it (until area3.ts builds them in itself)
    const { area3 } = (await import(pathToFileURL(resolve(HERE, '../../src/open/levels/area3.ts')).href)) as { area3: LevelDef };
    const { composeQuarters } = (await import(pathToFileURL(resolve(HERE, 'area3-routes-quarters.ts')).href)) as { composeQuarters: (l: LevelDef) => LevelDef };
    return { ...composeQuarters(area3), id: 'area3q' };
  }
  const mod = (await import(pathToFileURL(resolve(HERE, `../../src/open/levels/${name}.ts`)).href)) as Record<string, unknown>;
  const lvl = (mod[name] ?? Object.values(mod).find((m) => typeof m === 'object' && m !== null && 'boxes' in m)) as LevelDef | undefined;
  if (!lvl) throw new Error(`no level exported from src/open/levels/${name}.ts`);
  return lvl;
}

async function loadRoutes(name: string): Promise<MapRoute[]> {
  if (name === 'area3q') {
    const a = (await import(pathToFileURL(resolve(HERE, 'area3-routes.ts')).href)) as { routes?: MapRoute[] };
    const b = (await import(pathToFileURL(resolve(HERE, 'area3-routes-quarters.ts')).href)) as { routes?: MapRoute[] };
    return [...(a.routes ?? []), ...(b.routes ?? [])];
  }
  const file = resolve(HERE, `${name}-routes.ts`);
  if (!existsSync(file)) return [];
  const mod = (await import(pathToFileURL(file).href)) as { routes?: MapRoute[] };
  return mod.routes ?? [];
}

async function toPng(images: { svg: string; w: number; h: number; file: string }[]): Promise<void> {
  const require = createRequire(import.meta.url);
  const { launch } = require(resolve(HERE, '../../tests/e2e/browser.cjs')) as { launch: (o?: object) => Promise<{ newPage: (o?: object) => Promise<{ setContent: (h: string) => Promise<void>; screenshot: (o: object) => Promise<unknown>; close: () => Promise<void> }>; close: () => Promise<void> }> };
  const browser = await launch();
  try {
    for (const im of images) {
      const page = await browser.newPage({ viewport: { width: im.w, height: im.h }, deviceScaleFactor: 1 });
      await page.setContent(`<!doctype html><html><body style="margin:0;background:#fff">${im.svg}</body></html>`);
      await page.screenshot({ path: im.file, clip: { x: 0, y: 0, width: im.w, height: im.h } });
      await page.close();
    }
  } finally {
    await browser.close();
  }
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const flags = new Set(args.filter((a) => a.startsWith('--') && !a.startsWith('--zoom=') && !a.startsWith('--zoom-elev=')));
  const zoomArg = args.find((a) => a.startsWith('--zoom='));
  const zoomElevArg = args.find((a) => a.startsWith('--zoom-elev='));
  const pos = args.filter((a) => !a.startsWith('--'));
  if (pos.length < 2) {
    console.error('usage: node tools/open/mapshot.ts <level> <outdir> [--routes] [--rings] [--zoom=x0,z0,x1,z1[,scale]] [--zoom-elev=n|w,h0,h1,y0,y1[,scale]]');
    process.exit(2);
  }
  const [name, outdir] = pos;
  const level = await loadLevel(name);
  mkdirSync(outdir, { recursive: true });
  const rings = flags.has('--rings');
  const images: { svg: string; w: number; h: number; file: string }[] = [];
  const add = (stem: string, im: { svg: string; w: number; h: number }): void => {
    writeFileSync(join(outdir, `${stem}.svg`), im.svg);
    images.push({ ...im, file: join(outdir, `${stem}.png`) });
  };
  add(`${name}-plan`, planSvg(level, { rings }));
  add(`${name}-elev-n`, elevationSvg(level, 'n'));
  add(`${name}-elev-w`, elevationSvg(level, 'w'));
  let paths: { id: string; path: V3[] }[] | undefined;
  if (flags.has('--routes')) {
    const routes = await loadRoutes(name);
    const all = routes.map((r) => routePath(level, r));
    for (const p of all) console.log(`route ${p.id}: ${p.ok ? 'ok' : `FAILED ${p.reason}`} (${p.path.length} ticks)`);
    paths = all;
    add(`${name}-routes`, planSvg(level, { rings, routes: paths }));
  }
  if (zoomArg) {
    const [x0, z0, x1, z1, scale] = zoomArg.slice('--zoom='.length).split(',').map(Number);
    add(`${name}-zoom`, planSvg(level, { rings, routes: paths, zoom: { x0, z0, x1, z1, scale } }));
  }
  if (zoomElevArg) {
    const [dir, ...nums] = zoomElevArg.slice('--zoom-elev='.length).split(',');
    const [h0, h1, y0, y1, scale] = nums.map(Number);
    add(`${name}-elev-zoom-${dir}`, elevationSvg(level, dir === 'w' ? 'w' : 'n', { rings, routes: paths, zoomElev: { h0, h1, y0, y1, scale } }));
  }
  await toPng(images);
  for (const im of images) console.log(`wrote ${im.file}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
