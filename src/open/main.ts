// The entry of the open runtime (area 3): `startOpen` is what src/main.ts loads (by a dynamic import, so the page of areas 1 and 2
// never carries any of this) when `?stage=` names a level of src/open/levels/index.ts.
import './open.css';
import { OpenGame } from './game.ts';
import { loadOpenLevel } from './levels/index.ts';

export interface OpenStart {
  /** The id of the level (a key of the registry). */
  levelId: string;
  /** `?debug=1`: hand the hooks of tests/e2e/open.cjs to `window.__open`. */
  debug?: boolean;
}

export async function startOpen(canvas: HTMLCanvasElement, hudRoot: HTMLElement, opts: OpenStart): Promise<OpenGame> {
  const level = await loadOpenLevel(opts.levelId);
  const game = new OpenGame(canvas, hudRoot, { level });
  if (opts.debug) (window as unknown as { __open: unknown }).__open = game.debugApi();
  if (new URLSearchParams(location.search).get('hud') === '0') hudRoot.style.display = 'none';
  return game;
}
