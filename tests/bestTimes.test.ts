// The best clear time of each section, kept in the browser's storage: remembered when it is better, never thrown away by a worse
// one, and never a reason for the game to stop when the store is blocked, full or damaged.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { BEST_KEY, bestKey, fmtTime, loadBests, recordBest, type TimeStore } from '../src/game/bestTimes.ts';

const memory = (): TimeStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const blocked: TimeStore = {
  getItem() {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem() {
    throw new DOMException('blocked', 'SecurityError');
  },
};

test('the first time is the best, a better one replaces it, a worse one leaves it', () => {
  const store = memory();
  const key = bestKey('proto', 'p_clock');
  assert.equal(key, 'proto/p_clock');
  const first = recordBest(key, 41.234, store);
  assert.deepEqual([first.time, first.previous, first.best, first.record, first.saved], [41.234, null, 41.234, true, true]);
  const worse = recordBest(key, 50, store);
  assert.deepEqual([worse.time, worse.previous, worse.best, worse.record, worse.saved], [50, 41.234, 41.234, false, false]);
  const better = recordBest(key, 38.5, store);
  assert.deepEqual([better.previous, better.best, better.record], [41.234, 38.5, true]);
  assert.equal(recordBest(key, 38.5, store).record, false, 'a tie is not a record');
  assert.deepEqual(loadBests(store), { [key]: 38.5 });
});

test('each section of each stage has its own best', () => {
  const store = memory();
  recordBest(bestKey('proto', 'p_clock'), 30, store);
  recordBest(bestKey('proto', 'p_ferry'), 20, store);
  recordBest(bestKey('area1', 's1_first_fold'), 12, store);
  assert.deepEqual(loadBests(store), { 'proto/p_clock': 30, 'proto/p_ferry': 20, 'area1/s1_first_fold': 12 });
  recordBest(bestKey('proto', 'p_ferry'), 25, store);
  assert.equal(loadBests(store)['proto/p_ferry'], 20);
});

test('a blocked store still plays: nothing is remembered, nothing throws', () => {
  assert.deepEqual(loadBests(blocked), {});
  const r = recordBest('proto/p_clock', 33, blocked);
  assert.deepEqual([r.time, r.previous, r.best, r.record, r.saved], [33, null, 33, true, false]);
  assert.deepEqual(loadBests(null), {});
  const none = recordBest('proto/p_clock', 33, null);
  assert.deepEqual([none.record, none.saved], [true, false]);
  // a store that reads but cannot write (full): the time still counts for this session's card
  const full: TimeStore = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  assert.deepEqual([recordBest('a/b', 5, full).record, recordBest('a/b', 5, full).saved], [true, false]);
});

test('a damaged store is read as empty, and what is not a time is dropped', () => {
  const store = memory();
  store.data.set(BEST_KEY, '{not json');
  assert.deepEqual(loadBests(store), {});
  assert.equal(recordBest('a/b', 9, store).record, true, 'and it is written over');
  assert.deepEqual(loadBests(store), { 'a/b': 9 });
  store.data.set(BEST_KEY, JSON.stringify({ 'a/b': 9, 'c/d': 'fast', 'e/f': -3, 'g/h': null, 'i/j': 0, 'k/l': Infinity }));
  assert.deepEqual(loadBests(store), { 'a/b': 9 });
  store.data.set(BEST_KEY, '[1,2]');
  assert.deepEqual(loadBests(store), {});
  store.data.set(BEST_KEY, '"x"');
  assert.deepEqual(loadBests(store), {});
});

test('a time is shown as minutes, seconds and tenths', () => {
  assert.equal(fmtTime(0), '0:00.0');
  assert.equal(fmtTime(23.44), '0:23.4');
  assert.equal(fmtTime(23.46), '0:23.5');
  assert.equal(fmtTime(59.96), '1:00.0', 'rounds into the next minute, not to 0:60.0');
  assert.equal(fmtTime(61.2), '1:01.2');
  assert.equal(fmtTime(605), '10:05.0');
  assert.equal(fmtTime(-4), '0:00.0');
});
