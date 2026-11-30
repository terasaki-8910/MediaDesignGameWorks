// What the open runtime adds to the game's HUD (src/game/hud.ts keeps the title, the pause dialog, the prompt, the toast, the
// fade, the status and the clear screen): the compass along the top, and the crosshair. Structure and behaviour only; every
// colour, size and space comes from the tokens in styles.css (open.css).
import type { V3 } from './types.ts';

/** A thing the compass points to: a keystone, or the goal. */
export interface CompassTarget {
  id: string;
  pos: V3;
}

export interface CompassState {
  /** Where the camera looks, as a bearing in degrees: 0 north, 90 east. */
  heading: number;
  /** The player's feet (the distance and the height difference are measured from here). */
  from: V3;
  targets: readonly CompassTarget[];
  /** A ring is targeted: the crosshair turns cyan. */
  aimed: boolean;
}

/** The compass shows this many degrees to each side of the heading, a tick every TICK degrees. */
export const COMPASS_HALF = 90;
export const COMPASS_TICK = 15;
/** A height difference this big (metres) is shown with an arrow. */
export const HEIGHT_NOTE = 3;

const CARDINALS: [string, number][] = [['N', 0], ['E', 90], ['S', 180], ['W', 270]];

/** The signed angle from `b` to `a` in degrees, in (-180, 180]. */
export const wrapDeg = (a: number): number => {
  const d = ((((a + 180) % 360) + 360) % 360) - 180;
  return d === -180 ? 180 : d;
};

/** The bearing from `from` to `to` in degrees (0 north = -z, 90 east = +x). */
export const bearing = (from: readonly number[], to: readonly number[]): number => (Math.atan2(to[0] - from[0], -(to[2] - from[2])) * 180) / Math.PI;

/** Where a mark at `rel` degrees from the heading stands across a bar of `half` px each side of the middle: pinned to the nearer edge beyond ±90. */
export const compassX = (rel: number, half: number): number => Math.max(-1, Math.min(1, rel / COMPASS_HALF)) * half;

/** The text under a mark: the distance in metres, and when the height differs by 3 m or more, an arrow and the difference. */
export function distanceLabel(from: readonly number[], to: readonly number[]): string {
  const flat = Math.hypot(to[0] - from[0], to[2] - from[2]);
  const dy = to[1] - from[1];
  const note = Math.abs(dy) >= HEIGHT_NOTE ? ` ${dy > 0 ? '▲' : '▼'}${Math.round(Math.abs(dy))}` : '';
  return `${Math.round(Math.hypot(flat, dy))} m${note}`;
}

const el = (cls: string, text = '') => {
  const e = document.createElement('div');
  e.className = cls;
  if (text) e.textContent = text;
  return e;
};

export class OpenHud {
  private readonly layer = el('open-hud');
  private readonly compass = el('compass');
  private readonly track = el('compass-track');
  private readonly marks = new Map<string, { root: HTMLElement; label: HTMLElement; text: string }>();
  private readonly ticks: { node: HTMLElement; deg: number }[] = [];
  private readonly letters: { node: HTMLElement; deg: number }[] = [];
  private readonly cross = el('crosshair');
  private width = 0;

  constructor(hudRoot: HTMLElement) {
    this.compass.setAttribute('role', 'img');
    this.compass.setAttribute('aria-label', '方位');
    for (let deg = 0; deg < 360; deg += COMPASS_TICK) {
      const node = el(deg % 90 === 0 ? 'tick major' : 'tick');
      this.track.append(node);
      this.ticks.push({ node, deg });
    }
    for (const [name, deg] of CARDINALS) {
      const node = el('letter', name);
      this.track.append(node);
      this.letters.push({ node, deg });
    }
    this.compass.append(this.track);
    this.layer.append(this.compass, this.cross);
    // (first in the HUD's root: the title, the dialogs and the toast paint over it)
    hudRoot.prepend(this.layer);
    window.addEventListener('resize', () => (this.width = 0));
  }

  /** Show the compass and the crosshair (in play), or hide them (title, pause, ending, clear). */
  setVisible(on: boolean): void {
    this.layer.classList.toggle('hidden', !on);
  }

  update(s: CompassState): void {
    if (this.layer.classList.contains('hidden')) return;
    if (!this.width) this.width = this.compass.clientWidth;
    const half = this.width / 2 - 8; // (inside the border, with room for the mark)
    const place = (node: HTMLElement, deg: number) => {
      const rel = wrapDeg(deg - s.heading);
      const on = Math.abs(rel) <= COMPASS_HALF;
      node.style.display = on ? '' : 'none';
      if (on) node.style.transform = `translateX(${compassX(rel, half).toFixed(1)}px)`;
    };
    for (const t of this.ticks) place(t.node, t.deg);
    for (const l of this.letters) place(l.node, l.deg);
    const live = new Set<string>();
    for (const t of s.targets) {
      live.add(t.id);
      let m = this.marks.get(t.id);
      if (!m) {
        const root = el('mark');
        root.append(el('diamond'));
        const label = el('dist');
        root.append(label);
        this.compass.append(root);
        m = { root, label, text: '' };
        this.marks.set(t.id, m);
      }
      m.root.style.display = '';
      m.root.style.transform = `translateX(${compassX(wrapDeg(bearing(s.from, t.pos) - s.heading), half).toFixed(1)}px)`;
      const text = distanceLabel(s.from, t.pos);
      if (text !== m.text) {
        m.text = text;
        m.label.textContent = text;
      }
    }
    for (const [id, m] of this.marks) if (!live.has(id)) m.root.style.display = 'none';
    this.cross.classList.toggle('on', s.aimed);
  }
}
