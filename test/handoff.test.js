import { test } from 'node:test';
import assert from 'node:assert/strict';
import { goTo, takeHandoff } from '../js/handoff.js';

const mem = () => { const m = new Map(); return { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) }; };

test('넘어가기 기록은 받는 사이트에서 한 번만 꺼낼 수 있다', () => {
  const store = mem(), loc = { href: 'https://icd09box.github.io/duo-games/?x=1' };
  assert.equal(goTo('rummikub', 'join', 'ABCDE', '민지', loc, store), true);
  assert.equal(loc.href, 'https://icd09box.github.io/rummikub/?room=ABCDE');
  assert.equal(takeHandoff('duo', store), null, '다른 사이트 몫은 안 꺼낸다(그리고 지운다)');
  goTo('rummikub', 'host', 'ABCDE', '민지', loc, store);
  assert.equal(loc.href, 'https://icd09box.github.io/rummikub/');
  const h = takeHandoff('rummikub', store);
  assert.deepEqual([h.role, h.code, h.name], ['host', 'ABCDE', '민지']);
  assert.equal(takeHandoff('rummikub', store), null);
});

test('이상한 사이트·코드는 넘어가지 않고, 오래된 기록은 버린다', () => {
  const store = mem(), loc = { href: 'https://icd09box.github.io/rummikub/' };
  assert.equal(goTo('evil', 'host', 'ABCDE', 'a', loc, store), false);
  assert.equal(goTo('duo', 'host', 'ab"<', 'a', loc, store), false);
  assert.equal(loc.href, 'https://icd09box.github.io/rummikub/');
  goTo('duo', 'join', 'ZZZZZ', 'a', loc, store);
  assert.equal(loc.href, 'https://icd09box.github.io/duo-games/?room=ZZZZZ');
  const raw = JSON.parse(store.getItem('game-handoff')); raw.at -= 120000; store.setItem('game-handoff', JSON.stringify(raw));
  assert.equal(takeHandoff('duo', store), null);
});
