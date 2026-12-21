// The open levels (area 3's runtime, src/open) by id: what `?stage=<id>` can open besides the stage files of src/stages.
// The ids are known up front (src/main.ts routes by them without loading the runtime); the level data itself is loaded
// on demand, so the page of areas 1 and 2 never carries it.
import type { LevelDef } from '../types.ts';

/** How to load each open level. Add a level here (its file under src/open/levels) and `?stage=<id>` plays it. */
const LOADERS: Readonly<Record<string, () => Promise<LevelDef>>> = {
  playground: () => import('./playground.ts').then((m) => m.playground),
  area3: () => import('./area3.ts').then((m) => m.area3),
  final: () => import('./final.ts').then((m) => m.final),
};

/** The ids of the open levels, in the order they were added. */
export const OPEN_LEVEL_IDS: readonly string[] = Object.keys(LOADERS);

/** Is `id` (a `?stage=` value) an open level? */
export function isOpenLevel(id: string | null | undefined): id is string {
  return typeof id === 'string' && Object.hasOwn(LOADERS, id);
}

/** The level with this id; rejects for an id that is not in the registry. */
export function loadOpenLevel(id: string): Promise<LevelDef> {
  const load = isOpenLevel(id) ? LOADERS[id] : undefined;
  return load ? load() : Promise.reject(new Error(`no open level "${id}"`));
}
