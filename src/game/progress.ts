// The way on from one area to the next (v0.6): the areas in the order they are played, the URL that opens one, and how far the
// player has got, kept in the browser's own storage. Pure but for the storage handed in, so tests/progress.test.ts runs it. Every
// storage access is wrapped: a blocked store (a private window, cleared site data) only means that nothing is remembered.

/** An area of the game: the id of its stage (`?stage=<id>`), the name it is called by, and the line its arrival card shows. */
export interface Area {
  id: string;
  name: string;
  sub: string;
}

/** The areas, in the order they are played. */
export const AREAS: readonly Area[] = [
  { id: 'area1', name: '第一区画', sub: '建築を折り直して道を作る' },
  { id: 'proto', name: '第二区画', sub: '糸と時計仕掛け' },
  { id: 'area3', name: '第三区画', sub: '折り畳まれた街を自由に登る' },
  { id: 'final', name: '最終区画', sub: '三つの印を集め、街の底から塔の頂へ' },
];

/**
 * Stages that are played but are not files of src/stages (the third area is a runtime of its own, src/open). They count as
 * available for the way on from the area before them: the clear screen of the second area offers the third, and the title offers
 * to continue in it once the second is cleared.
 */
export const RUNTIME_STAGES: readonly string[] = ['area3', 'final'];

export const PROGRESS_KEY = 'fold-city:progress';

/** The part of `Storage` this needs (a test hands in a plain object, or one that throws). */
export interface ProgressStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** What is saved: the ids of the areas that have been cleared. */
export interface Progress {
  v: 1;
  cleared: string[];
}

/** The area with this id, if it is one of the areas. */
export function areaOf(id: string | null | undefined): Area | undefined {
  return AREAS.find((a) => a.id === id);
}

/** The next area in order after `id` whose stage exists (`available`: the ids of the stages the game can play), or null. */
export function nextArea(id: string, available: ReadonlySet<string>): Area | null {
  const i = AREAS.findIndex((a) => a.id === id);
  if (i < 0) return null;
  return AREAS.slice(i + 1).find((a) => available.has(a.id)) ?? null;
}

/**
 * The URL that opens area `id`, coming from `from` (an area's id, or 'title'): `href` with `stage` and `from` set, its path and
 * every other query parameter (debug, q, telemetry, playtest ...) kept. The hash is dropped: it says nothing to the game.
 */
export function areaUrl(id: string, from: string, href: string): string {
  const url = new URL(href);
  url.searchParams.set('stage', id);
  url.searchParams.set('from', from);
  url.hash = '';
  return url.toString();
}

/** The default store: the browser's localStorage, or null where even asking for it throws. */
export function browserStore(): ProgressStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

const NONE = (): Progress => ({ v: 1, cleared: [] });

/** What is saved; nothing when there is nothing, it is damaged or of another version, or the store cannot be read. Never throws. */
export function loadProgress(store: ProgressStore | null = browserStore()): Progress {
  try {
    const raw = store?.getItem(PROGRESS_KEY);
    if (!raw) return NONE();
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return NONE();
    const { v, cleared } = parsed as { v?: unknown; cleared?: unknown };
    if (v !== 1 || !Array.isArray(cleared) || !cleared.every((c) => typeof c === 'string')) return NONE();
    const ids = new Set(cleared as string[]);
    return { v: 1, cleared: AREAS.map((a) => a.id).filter((id) => ids.has(id)) }; // (in the order of the areas; ids that are no area are dropped)
  } catch {
    return NONE();
  }
}

/** Remember that area `id` has been cleared; returns what is saved now. A blocked or full store keeps nothing and does not throw. */
export function markCleared(id: string, store: ProgressStore | null = browserStore()): Progress {
  const now = loadProgress(store);
  if (!areaOf(id) || now.cleared.includes(id)) return now;
  const next: Progress = { v: 1, cleared: AREAS.map((a) => a.id).filter((x) => x === id || now.cleared.includes(x)) };
  try {
    store?.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    /* blocked or full: the way on is just not remembered */
  }
  return next;
}

/**
 * The area the title offers to continue in: the one right after the last area cleared (in the order of AREAS), when its stage
 * is available. Null when nothing is cleared, the last area was the final one, or the next one is not there yet.
 */
export function continueArea(progress: Progress, available: ReadonlySet<string>): Area | null {
  let last = -1;
  AREAS.forEach((a, i) => {
    if (progress.cleared.includes(a.id)) last = i;
  });
  const next = AREAS[last + 1];
  return last >= 0 && next && next.id !== AREAS[0].id && available.has(next.id) ? next : null;
}
