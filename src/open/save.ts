// The saved run of an open level: which objectives are collected, kept in the browser's own storage under
// `fold-city:open:<levelId>`. Every access is wrapped (like progress.ts): a blocked store (a private window, cleared site
// data, a quota) only means that nothing is remembered and the level plays on. Pure but for the storage handed in.

export const SAVE_PREFIX = 'fold-city:open:';

/** The part of `Storage` this needs (a test hands in a plain object, or one that throws). */
export interface RunStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * What is saved: the ids of the collected objectives (restored on load), and for the clear screen the play time at which
 * each was collected and the play time so far (seconds), so that a run taken up again goes on counting.
 */
export interface SavedRun {
  v: 1;
  collected: string[];
  at: Record<string, number>;
  seconds: number;
}

export const saveKey = (levelId: string): string => `${SAVE_PREFIX}${levelId}`;

/** The default store: the browser's localStorage, or null where even asking for it throws. */
export function browserStore(): RunStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/**
 * The saved run of a level, or null when there is none, it is damaged or of another version, or the store cannot be read.
 * `known`: the ids of the level's objectives; saved ids that are not among them are dropped (a level that changed).
 */
export function loadRun(levelId: string, known: ReadonlySet<string>, store: RunStore | null = browserStore()): SavedRun | null {
  try {
    const raw = store?.getItem(saveKey(levelId));
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const { v, collected, at, seconds } = parsed as { v?: unknown; collected?: unknown; at?: unknown; seconds?: unknown };
    if (v !== 1 || !Array.isArray(collected) || !collected.every((c) => typeof c === 'string')) return null;
    const ids = (collected as string[]).filter((id, i, all) => known.has(id) && all.indexOf(id) === i);
    if (ids.length === 0) return null;
    const times: Record<string, number> = {};
    if (at && typeof at === 'object' && !Array.isArray(at))
      for (const id of ids) {
        const t = (at as Record<string, unknown>)[id];
        if (typeof t === 'number' && Number.isFinite(t) && t >= 0) times[id] = t;
      }
    const total = typeof seconds === 'number' && Number.isFinite(seconds) && seconds >= 0 ? seconds : 0;
    return { v: 1, collected: ids, at: times, seconds: total };
  } catch {
    return null;
  }
}

/** Remember the run; a blocked or full store keeps nothing and does not throw. */
export function saveRun(levelId: string, run: SavedRun, store: RunStore | null = browserStore()): void {
  try {
    store?.setItem(saveKey(levelId), JSON.stringify(run));
  } catch {
    /* blocked or full: the run is just not remembered */
  }
}

/** Forget the run (a new start, or the level cleared). */
export function clearRun(levelId: string, store: RunStore | null = browserStore()): void {
  try {
    store?.removeItem(saveKey(levelId));
  } catch {
    /* blocked: nothing to forget */
  }
}
