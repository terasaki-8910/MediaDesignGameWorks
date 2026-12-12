// Clear times (v0.5): the best time of each section of each stage, kept in the browser's own storage (localStorage). No leaderboard:
// nothing leaves the machine. Every access is wrapped, so a blocked store (a private window, cleared site data, a quota) only means
// that no best is remembered and the game plays on. Pure but for the storage handed in, so tests/bestTimes.test.ts runs it.

/** The part of `Storage` this needs (a test hands in a plain object, or one that throws). */
export interface TimeStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const BEST_KEY = 'fold-city:best';

/** The entry of a section of a stage in the store. */
export const bestKey = (stageId: string, sectionId: string) => `${stageId}/${sectionId}`;

/** The default store: the browser's localStorage, or null where even asking for it throws. */
export function browserStore(): TimeStore | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Every best time stored (seconds, by `bestKey`); empty when there is nothing, it is damaged, or the store cannot be read. */
export function loadBests(store: TimeStore | null = browserStore()): Record<string, number> {
  const out: Record<string, number> = {};
  try {
    const raw = store?.getItem(BEST_KEY);
    if (!raw) return out;
    const parsed: unknown = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed))
      for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) if (typeof v === 'number' && Number.isFinite(v) && v > 0) out[k] = v;
  } catch {
    /* damaged or blocked: no bests */
  }
  return out;
}

export interface BestResult {
  /** The time just made, and the best before it (null: the first time this section was cleared). */
  time: number;
  previous: number | null;
  /** The best now: this time if it beat the one before. */
  best: number;
  /** This time is the new best (the first time counts). */
  record: boolean;
  /** The store took the new best (false: it is blocked or full, and the best is only this session's). */
  saved: boolean;
}

/** Record a cleared section's time: keep it when it beats the best. Never throws. */
export function recordBest(key: string, seconds: number, store: TimeStore | null = browserStore()): BestResult {
  const bests = loadBests(store);
  const previous = bests[key] ?? null;
  const record = previous === null || seconds < previous;
  const best = record ? seconds : previous!;
  let saved = false;
  if (record) {
    try {
      store?.setItem(BEST_KEY, JSON.stringify({ ...bests, [key]: Math.round(seconds * 1000) / 1000 }));
      saved = !!store;
    } catch {
      /* blocked or full: the game goes on without remembering it */
    }
  }
  return { time: seconds, previous, best, record, saved };
}

/** `m:ss.s` (0:23.4): a clear time to a tenth of a second. */
export function fmtTime(seconds: number): string {
  const tenths = Math.max(0, Math.round(seconds * 10));
  const m = Math.floor(tenths / 600);
  const s = (tenths % 600) / 10;
  return `${m}:${s < 10 ? '0' : ''}${s.toFixed(1)}`;
}
