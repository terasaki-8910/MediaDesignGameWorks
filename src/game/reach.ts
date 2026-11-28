// Which floor tiles a fold would open to the player, or close: the number the Fold Mode panel prints and the tiles the preview
// lights are the same set, and it comes from here. A tile is "reachable" when it lies in the same walk-map region as the cell the
// player stands at (the console's cell: Fold Mode is opened at a console), and "new" when that region did not hold its cell before.
import type { CompiledStage } from '../core/compile.ts';
import { cellFloor } from '../core/math.ts';
import type { Id, PuzzleState } from '../core/types.ts';

/** The cell keys of the walk-map region `cell` is in, in `state` (empty when there is no tile at `cell`). */
export function regionOf(cs: CompiledStage, state: PuzzleState, cell: string): Set<string> {
  const wm = cs.walkMap(state);
  const id = wm.region.get(cell);
  const out = new Set<string>();
  if (id === undefined) return out;
  for (const [key, r] of wm.region) if (r === id) out.add(key);
  return out;
}

/** Cells that join the player's region when the puzzle goes from `state` to `target`, and cells that leave it (keys, in walk-map order). */
export function reachChange(cs: CompiledStage, state: PuzzleState, target: PuzzleState, cell: string): { gained: string[]; lost: string[] } {
  const now = regionOf(cs, state, cell);
  const next = regionOf(cs, target, cell);
  return { gained: [...next].filter((k) => !now.has(k)), lost: [...now].filter((k) => !next.has(k)) };
}

/** A floor tile of the preview: where its floor is in the world once the fold is done, and the module it belongs to. */
export interface LitTile { key: string; x: number; y: number; z: number; module: Id }

/** The tiles of `target`'s walk map at these cell keys, as the preview draws them (the floor's middle, at the tile's own height). */
export function litTiles(cs: CompiledStage, target: PuzzleState, keys: readonly string[]): LitTile[] {
  const wm = cs.walkMap(target);
  const out: LitTile[] = [];
  for (const key of keys) {
    const t = wm.tiles.get(key);
    if (!t) continue;
    const f = cellFloor(t.cell); // (the middle of the cell's floor, at the tile's own floorY: where the walkway really is)
    out.push({ key, x: f[0], y: t.floorY, z: f[2], module: t.module });
  }
  return out;
}
