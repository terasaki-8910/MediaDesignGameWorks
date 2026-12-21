// The way on from one area to the next (src/game/progress.ts): the order of the areas, the URL that opens one, and the progress
// kept in the browser's storage, which a blocked or damaged store must never turn into an exception.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  AREAS, PROGRESS_KEY, RUNTIME_STAGES, areaOf, areaUrl, continueArea, loadProgress, markCleared, nextArea, type ProgressStore,
} from '../src/game/progress.ts';

const memory = (): ProgressStore & { data: Map<string, string> } => {
  const data = new Map<string, string>();
  return { data, getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v) };
};
const blocked: ProgressStore = {
  getItem() {
    throw new DOMException('blocked', 'SecurityError');
  },
  setItem() {
    throw new DOMException('blocked', 'SecurityError');
  },
};

const NOW_PLAYABLE = new Set(['area1', 'proto']);
const ALL = new Set(['area1', 'proto', 'area3', 'final']);

test('the areas, in the order they are played', () => {
  assert.deepEqual(AREAS.map((a) => a.id), ['area1', 'proto', 'area3', 'final']);
  assert.deepEqual(AREAS.map((a) => a.name), ['第一区画', '第二区画', '第三区画', '最終区画']);
  assert.equal(areaOf('proto')?.sub, '糸と時計仕掛け');
  assert.equal(areaOf('nowhere'), undefined);
  assert.equal(areaOf(null), undefined);
  assert.deepEqual(RUNTIME_STAGES, ['area3', 'final'], 'the third area and the final one are played by the open runtime, and the way on from the second leads to the third');
  assert.ok(RUNTIME_STAGES.every((id) => areaOf(id)), 'every runtime stage is an area');
});

test('the next area is the next one in order whose stage exists', () => {
  assert.equal(nextArea('area1', NOW_PLAYABLE)?.id, 'proto');
  assert.equal(nextArea('proto', ALL)?.id, 'area3');
  assert.equal(nextArea('area3', ALL)?.id, 'final', 'the third area leads to the final one');
  assert.equal(nextArea('final', ALL), null, 'the last area leads nowhere');
  assert.equal(nextArea('nowhere', ALL), null);
});

test('an area whose stage does not exist yet is not offered', () => {
  assert.equal(nextArea('proto', NOW_PLAYABLE), null, 'proto does not lead to area3 while area3 is not there');
  assert.equal(nextArea('area1', new Set(['area1'])), null);
  assert.equal(nextArea('area1', new Set(['area1', 'area3']))?.id, 'area3', 'a missing area in the middle is skipped');
  assert.equal(nextArea('area1', new Set()), null);
});

test('the URL sets stage and from, keeps the other parameters and the path', () => {
  const u = new URL(areaUrl('proto', 'area1', 'https://example.test/play/index.html?debug=1&q=low&telemetry=1&playtest=1'));
  assert.equal(u.origin + u.pathname, 'https://example.test/play/index.html');
  assert.equal(u.searchParams.get('stage'), 'proto');
  assert.equal(u.searchParams.get('from'), 'area1');
  for (const [k, v] of [['debug', '1'], ['q', 'low'], ['telemetry', '1'], ['playtest', '1']]) assert.equal(u.searchParams.get(k), v, k);
  assert.equal([...u.searchParams].length, 6);
});

test('the URL replaces a stage and a from that are already there, and works from a bare address', () => {
  const again = new URL(areaUrl('area3', 'proto', 'http://localhost:4173/?stage=proto&from=title&debug=1'));
  assert.deepEqual(again.searchParams.getAll('stage'), ['area3']);
  assert.deepEqual(again.searchParams.getAll('from'), ['proto']);
  assert.equal(again.searchParams.get('debug'), '1');
  const bare = new URL(areaUrl('proto', 'title', 'http://localhost:4173/'));
  assert.equal(bare.pathname, '/');
  assert.equal(bare.search, '?stage=proto&from=title');
  assert.equal(areaUrl('proto', 'title', 'http://localhost:4173/?q=low#top'), 'http://localhost:4173/?q=low&stage=proto&from=title');
});

test('nothing saved is no progress', () => {
  assert.deepEqual(loadProgress(memory()), { v: 1, cleared: [] });
  assert.deepEqual(loadProgress(null), { v: 1, cleared: [] });
});

test('a cleared area is remembered, once, in the order of the areas', () => {
  const store = memory();
  assert.deepEqual(markCleared('proto', store), { v: 1, cleared: ['proto'] });
  assert.deepEqual(markCleared('area1', store), { v: 1, cleared: ['area1', 'proto'] });
  assert.deepEqual(markCleared('area1', store), { v: 1, cleared: ['area1', 'proto'] }, 'twice is once');
  assert.deepEqual(JSON.parse(store.data.get(PROGRESS_KEY)!), { v: 1, cleared: ['area1', 'proto'] });
  assert.deepEqual(loadProgress(store), { v: 1, cleared: ['area1', 'proto'] });
  assert.deepEqual(markCleared('nowhere', store), { v: 1, cleared: ['area1', 'proto'] }, 'what is no area is not remembered');
});

test('a blocked store plays on: nothing is remembered, nothing throws', () => {
  assert.deepEqual(loadProgress(blocked), { v: 1, cleared: [] });
  assert.deepEqual(markCleared('area1', blocked), { v: 1, cleared: ['area1'] }, 'this session still knows what it did');
  assert.deepEqual(markCleared('area1', null), { v: 1, cleared: ['area1'] });
  // a store that reads but cannot write (full)
  const full: ProgressStore = { getItem: () => null, setItem: () => { throw new DOMException('full', 'QuotaExceededError'); } };
  assert.deepEqual(markCleared('proto', full), { v: 1, cleared: ['proto'] });
});

test('damaged or foreign saved data is no progress, and is written over', () => {
  const none = { v: 1, cleared: [] };
  const read = (raw: string) => {
    const store = memory();
    store.data.set(PROGRESS_KEY, raw);
    return loadProgress(store);
  };
  for (const raw of ['{not json', '', 'null', '"area1"', '[]', '{}', '{"v":1}', '{"v":1,"cleared":"area1"}', '{"v":1,"cleared":[1,2]}',
    '{"v":1,"cleared":["area1",null]}', '{"v":2,"cleared":["area1"]}', '{"cleared":["area1"]}'])
    assert.deepEqual(read(raw), none, raw);
  assert.deepEqual(read('{"v":1,"cleared":["area1","area9","area1"]}'), { v: 1, cleared: ['area1'] }, 'ids that are no area are dropped');
  const store = memory();
  store.data.set(PROGRESS_KEY, '{not json');
  assert.deepEqual(markCleared('area1', store), { v: 1, cleared: ['area1'] });
  assert.deepEqual(loadProgress(store), { v: 1, cleared: ['area1'] });
});

test('the runtime stages count as available: the second area leads to the third, and the title offers it once the second is cleared', () => {
  const available = new Set(['area1', 'proto', ...RUNTIME_STAGES]);
  assert.equal(nextArea('proto', available)?.id, 'area3', 'the clear screen of the second area offers 第三区画へ進む');
  assert.equal(`${nextArea('proto', available)?.name}へ進む`, '第三区画へ進む');
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto'] }, available)?.id, 'area3', 'the title offers 続きから：第三区画');
  assert.equal(`続きから：${continueArea({ v: 1, cleared: ['proto'] }, available)?.name}`, '続きから：第三区画');
  assert.equal(continueArea({ v: 1, cleared: ['area1'] }, available)?.id, 'proto', 'after the first area only the second is offered');
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto', 'area3'] }, available)?.id, 'final', 'after the third area the final one');
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto', 'area3', 'final'] }, available), null, 'nothing after the last area');
  assert.equal(nextArea('area1', available)?.id, 'proto');
});

test('the title continues in the area right after the last one cleared, when it is there', () => {
  const at = (...cleared: string[]) => continueArea({ v: 1, cleared }, NOW_PLAYABLE)?.id ?? null;
  assert.equal(at(), null, 'nothing cleared: nothing to continue');
  assert.equal(at('area1'), 'proto');
  assert.equal(at('area1', 'proto'), null, 'with only the first two playable there is nothing after proto');
  assert.equal(at('proto'), null);
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto'] }, ALL)?.id, 'area3', 'once area3 exists, the way on from proto is offered');
  assert.equal(continueArea({ v: 1, cleared: ['proto', 'area1'] }, ALL)?.id, 'area3', 'whatever order they were cleared in');
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto', 'area3'] }, ALL)?.id, 'final', 'after the third, the final area');
  assert.equal(continueArea({ v: 1, cleared: ['area1', 'proto', 'area3', 'final'] }, ALL), null, 'all cleared');
  assert.equal(continueArea({ v: 1, cleared: ['area1'] }, new Set()), null);
  assert.equal(continueArea({ v: 1, cleared: ['area9'] }, ALL), null, 'an id that is no area counts for nothing');
});
