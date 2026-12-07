import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, current, moveTiles, endTurn, drawTile, resetTurn, runCpuTurn, undoMove, useItem, checkTurn, lapsToEvent } from '../js/game.js';

const seeded = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(42);

test('2~4인 제한', () => {
  assert.throws(() => createGame([{}]));
  assert.throws(() => createGame([{}, {}, {}, {}, {}]));
  assert.equal(createGame([{}, {}]).players.length, 2);
  assert.equal(createGame([{}, {}, {}, {}]).players.length, 4);
});

test('배분: 14장씩, 더미 = 106 - 14n', () => {
  const g = createGame([{}, {}, {}], seeded);
  assert.ok(g.players.every(p => p.rack.length === 14));
  assert.equal(g.pool.length, 106 - 42);
});

test('뽑기는 턴 중 변경을 되돌리고 다음 사람으로', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], seeded);
  const p = current(g);
  moveTiles(g, [p.rack[0].id], { kind: 'new' });
  assert.equal(g.table.length, 1);
  drawTile(g);
  assert.equal(g.table.length, 0);
  assert.equal(g.players[0].rack.length, 15);
  assert.equal(current(g).name, 'B');
});

test('잘못된 턴 종료는 거부, 되돌리기 가능', () => {
  const g = createGame([{}, {}], seeded);
  const p = current(g);
  moveTiles(g, [p.rack[0].id], { kind: 'new' });
  assert.equal(endTurn(g).ok, false);
  resetTurn(g);
  assert.equal(p.rack.length, 14);
});

test('CPU만으로 게임이 끝까지 진행된다', () => {
  const g = createGame([{ type: 'cpu' }, { type: 'cpu' }, { type: 'cpu' }, { type: 'cpu' }], seeded);
  let guard = 2000;
  while (g.phase === 'playing' && guard-- > 0) runCpuTurn(g);
  assert.equal(g.phase, 'over');
  assert.notEqual(g.winner, null);
  const total = [...g.table.flat(), ...g.players.flatMap(p => p.rack), ...g.pool].length;
  assert.equal(total, 106);
});

test('직전 차례 기록(lastTurn): 낸 타일·뽑기', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], seeded);
  drawTile(g);
  assert.equal(g.lastTurn.name, 'A'); assert.equal(g.lastTurn.placed.length, 0); assert.equal(g.lastTurn.drew, true);
  // B에게 30점짜리 손패를 심어 낸다
  const p = current(g);
  const mk = (c, n, id) => ({ id, color: c, num: n, joker: false });
  p.rack = [mk('red', 10, 901), mk('blue', 10, 902), mk('black', 10, 903), mk('red', 1, 904)];
  g.snapshot.rack = p.rack.slice();
  moveTiles(g, [901, 902, 903], { kind: 'new' });
  assert.ok(endTurn(g).ok);
  assert.equal(g.lastTurn.name, 'B'); assert.equal(g.lastTurn.placed.length, 3); assert.equal(g.lastTurn.meldValue, 30);
  assert.match(g.log.at(-1), /빨강 10, 파랑 10, 검정 10/);
});

test('먼저 할 사람을 정해 시작할 수 있다', () => {
  const defs = [{ name: 'A' }, { name: 'B' }, { name: 'C' }];
  assert.equal(current(createGame(defs, seeded)).name, 'A');
  assert.equal(current(createGame(defs, seeded, { first: 1 })).name, 'B');
  assert.equal(current(createGame(defs, seeded, { first: 2 })).name, 'C');
});

test('처음 타일 수는 인원에 맞춰 줄여 나눠 준다(뽑을 타일 10장 이상 남김)', () => {
  const defs = n => Array.from({ length: n }, (_, i) => ({ name: 'P' + i }));
  const g2 = createGame(defs(2), Math.random, { handSize: 30 });
  assert.deepEqual(g2.players.map(p => p.rack.length), [30, 30]); assert.equal(g2.pool.length, 46);
  const g3 = createGame(defs(3), Math.random, { handSize: 30 });
  assert.equal(g3.pool.length, 16);
  const g4 = createGame(defs(4), Math.random, { handSize: 30 });
  assert.deepEqual(g4.players.map(p => p.rack.length), [24, 24, 24, 24]); assert.equal(g4.pool.length, 10);
});

test('바닥 묶음 중간에서 떼면 남은 타일을 이어지는 숫자끼리 나눈다(한 수 취소 한 번에 되돌아감)', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random);
  const r = (n, id) => ({ id, color: 'red', num: n, joker: false });
  g.table = [[3, 4, 5, 7, 8, 9, 10].map((n, i) => r(n, 900 + i))];
  g.snapshot.table = g.table.map(s => s.slice());
  moveTiles(g, [903], { kind: 'new' }, { splitGaps: true });   // 7을 뗌
  assert.deepEqual(g.table.map(s => s.map(t => t.num)), [[3, 4, 5], [8, 9, 10], [7]]);
  assert.ok(undoMove(g));
  assert.deepEqual(g.table.map(s => s.map(t => t.num)), [[3, 4, 5, 7, 8, 9, 10]]);
  // 끝에서 떼면 그대로, 옵션 없으면 안 나눔(컴퓨터 계산용)
  g.table = [[7, 8, 9, 10, 11].map((n, i) => r(n, 800 + i))];
  moveTiles(g, [804], { kind: 'new' }, { splitGaps: true });
  assert.deepEqual(g.table.map(s => s.map(t => t.num)), [[7, 8, 9, 10], [11]]);
  g.table = [[7, 8, 9, 10, 11].map((n, i) => r(n, 700 + i))];
  moveTiles(g, [702], { kind: 'new' });
  assert.deepEqual(g.table.map(s => s.map(t => t.num)), [[7, 8, 10, 11], [9]]);
  // 조커가 섞여 있거나 같은 숫자 묶음이면 손대지 않는다
  g.table = [[r(7, 600), r(8, 601), { id: 602, color: null, num: 0, joker: true }, r(10, 603), r(11, 604)]];
  moveTiles(g, [601], { kind: 'new' }, { splitGaps: true });
  assert.equal(g.table.length, 2);
});

// ---------- 아이템·이벤트 ----------
const T = (color, num, id) => ({ id, color, num, joker: false });
const JK = id => ({ id, color: null, num: 0, joker: true });
function itemGame(extra = {}) {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, ...extra });
  g.players[0].rack = [T('red', 1, 1001), T('red', 2, 1002), T('blue', 9, 1003)];
  g.players[1].rack = [T('black', 5, 2001), JK(2002)];
  g.snapshot.rack = g.players[0].rack.slice();
  return g;
}

test('아이템 모드: 사람은 아이템 2개로 시작, 컴퓨터는 없음', () => {
  const g = createGame([{ name: 'A' }, { name: 'C', type: 'cpu' }], Math.random, { items: true });
  assert.equal(g.players[0].items.length, 2); assert.equal(g.players[1].items.length, 0);
  const off = createGame([{ name: 'A' }, { name: 'B' }], Math.random);
  assert.equal(off.players[0].items.length, 0);
  assert.equal(useItem(off, 0, 'peek').ok, false);
});

test('엿보기: 상대 타일을 쓴 사람만 받고, 한 차례 하나만', () => {
  const g = itemGame(); g.players[0].items = ['peek', 'peek'];
  assert.ok(useItem(g, 0, 'peek').ok);
  assert.deepEqual(g.peek.tiles.map(t => t.id), [2001, 2002]);
  assert.equal(useItem(g, 0, 'peek').ok, false);   // 같은 차례 두 번째
  assert.equal(useItem(g, 1, 'peek').ok, false);   // 남의 차례
  assert.deepEqual(g.players[0].items, ['peek']);
});

test('맞바꾸기: 내가 고른 1장 ↔ 상대 무작위 1장, 개수 유지·차례 검증 기준도 바뀜', () => {
  const g = itemGame(); g.players[0].items = ['swap'];
  assert.equal(useItem(g, 0, 'swap', {}).ok, false);   // 줄 타일 안 고름
  assert.ok(useItem(g, 0, 'swap', { give: 1003 }, () => 0).ok);   // 상대 첫 장(검정 5)을 받음
  assert.deepEqual(g.players[0].rack.map(t => t.id).sort(), [1001, 1002, 2001]);
  assert.deepEqual(g.players[1].rack.map(t => t.id).sort(), [1003, 2002]);
  assert.deepEqual(g.snapshot.rack.map(t => t.id).sort(), [1001, 1002, 2001]);
  assert.ok(g.itemEvent.notes[1].includes('검정 5'));
  assert.equal(g.history.length, 0);
});

test('조커 뺏기: 있으면 가져오고, 없으면 쓴 사람이 2장 먹는다', () => {
  const g = itemGame(); g.players[0].items = ['joker'];
  assert.ok(useItem(g, 0, 'joker').ok);
  assert.ok(g.players[0].rack.some(t => t.joker)); assert.ok(!g.players[1].rack.some(t => t.joker));
  const g2 = itemGame(); g2.players[0].items = ['joker']; g2.players[1].rack = [T('black', 5, 2001)];
  const pool = g2.pool.length;
  assert.ok(useItem(g2, 0, 'joker').ok);
  assert.equal(g2.players[0].rack.length, 5); assert.equal(g2.pool.length, pool - 2);
  assert.equal(g2.snapshot.rack.length, 5);
});

test('숫자·색 바꾸기: 더미에 있으면 맞바꾸고, 없으면 이번 차례 기회만 쓰고 아이템은 남는다', () => {
  const g = itemGame(); g.players[0].items = ['change'];
  g.pool = [T('orange', 13, 3001), T('blue', 4, 3002)];
  const r = useItem(g, 0, 'change', { give: 1003, color: 'red', num: 7 });
  assert.equal(r.ok, false); assert.ok(g.itemUsed); assert.deepEqual(g.players[0].items, ['change']);
  g.itemUsed = false;
  assert.ok(useItem(g, 0, 'change', { give: 1003, color: 'orange', num: 13 }).ok);
  assert.ok(g.players[0].rack.some(t => t.id === 3001)); assert.ok(g.pool.some(t => t.id === 1003));
  assert.equal(g.pool.length, 2); assert.deepEqual(g.players[0].items, []);
});

test('이벤트 룰렛: 3바퀴마다 한 바퀴 동안만, 뽑기 2배·자유 바퀴·얼음 바퀴 적용', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { events: true, eventEvery: 3, eventKinds: ['draw2'] });
  for (let i = 0; i < 5; i++) drawTile(g);
  assert.equal(g.event, null);
  drawTile(g);   // 6번째 차례가 끝나면(2명 × 3바퀴) 이벤트 시작
  assert.equal(g.event.kind, 'draw2');
  const before = current(g).rack.length; drawTile(g);
  assert.equal(g.players[0].rack.length, before + 2);
  drawTile(g);   // 한 바퀴 끝 → 다음 advance에서 사라짐
  assert.equal(g.event, null);

  const f = createGame([{ name: 'A' }, { name: 'B' }], Math.random);
  const p = current(f); p.rack = [T('red', 1, 1), T('red', 2, 2), T('red', 3, 3), T('blue', 9, 4)]; f.snapshot.rack = p.rack.slice();
  moveTiles(f, [1, 2, 3], { kind: 'new' });
  assert.equal(checkTurn(f).ok, false);            // 6점이라 평소엔 안 됨
  f.event = { id: 1, kind: 'free', from: 0, until: 2, notes: {} };
  assert.equal(checkTurn(f).ok, true);
  assert.ok(endTurn(f).ok); assert.ok(f.players[0].hasMelded);

  const ice = createGame([{ name: 'A' }, { name: 'B' }], Math.random);
  const q = current(ice); q.hasMelded = true;
  ice.table = [[T('red', 5, 11), T('red', 6, 12), T('red', 7, 13), T('red', 8, 14)]];
  q.rack = [T('blue', 8, 21), T('black', 8, 22), T('red', 9, 23)];
  ice.snapshot = { table: ice.table.map(s => s.slice()), rack: q.rack.slice() };
  moveTiles(ice, [14, 21, 22], { kind: 'new' });   // 바닥의 빨강 8을 떼어 8 세 장 묶음
  assert.equal(checkTurn(ice).ok, true);           // 평소엔 됨
  ice.event = { id: 1, kind: 'ice', from: 0, until: 2, notes: {} };
  assert.equal(checkTurn(ice).ok, false);          // 얼음 바퀴엔 바닥 묶음을 다시 짤 수 없음
  resetTurn(ice); moveTiles(ice, [23], { kind: 'set', index: 0 });
  assert.equal(checkTurn(ice).ok, true);           // 붙이기는 됨
});

test('이벤트 간격: 정한 바퀴마다 돌고, 남은 바퀴·남은 차례를 셀 수 있다', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { events: true, eventEvery: 5, eventKinds: ['peace'] });
  assert.equal(lapsToEvent(g), 5);
  drawTile(g); assert.equal(lapsToEvent(g), 5);   // 같은 바퀴 안에선 그대로
  drawTile(g); assert.equal(lapsToEvent(g), 4);
  for (let i = 0; i < 7; i++) drawTile(g);
  assert.equal(lapsToEvent(g), 1); assert.equal(g.event, null);
  drawTile(g);   // 10번째 차례(2명 × 5바퀴)가 끝나면 시작
  assert.equal(g.event.kind, 'peace');
  assert.equal(g.event.until - g.turnNo, 2);
  drawTile(g); assert.equal(g.event.until - g.turnNo, 1);
  drawTile(g); assert.equal(g.event, null); assert.equal(lapsToEvent(g), 4);
});

test('아이템: 시작 2개와 선물로 받는 아이템은 서로 겹치지 않는다', () => {
  for (let i = 0; i < 200; i++) {
    const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, events: true, eventEvery: 3, eventKinds: ['gift'] });
    for (const p of g.players) assert.equal(new Set(p.items).size, 2, p.items.join(','));
    for (let k = 0; k < 6; k++) drawTile(g);
    assert.equal(g.event.kind, 'gift');
    for (const p of g.players) { assert.equal(p.items.length, 3); assert.equal(new Set(p.items).size, 3, p.items.join(',')); }
  }
});

test('아이템: 처음 받는 개수를 정할 수 있고(1~4), 4개면 종류마다 하나씩', () => {
  for (const n of [1, 3, 4]) {
    const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, itemCount: n });
    for (const p of g.players) { assert.equal(p.items.length, n); assert.equal(new Set(p.items).size, n); }
  }
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, itemCount: 4, events: true, eventEvery: 3, eventKinds: ['gift'] });
  for (let k = 0; k < 6; k++) drawTile(g);
  assert.equal(g.event.kind, 'gift');
  for (const p of g.players) assert.equal(p.items.length, 4);   // 이미 다 있으면 더 못 받음
});

test('이벤트: 한 장씩 넘기기는 개수를 유지하며 다음 사람에게 넘긴다', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }], Math.random, { events: true, eventEvery: 3, eventKinds: ['pass1'] });
  const total = () => g.players.map(p => p.rack.length);
  const before = total();
  for (let i = 0; i < 9; i++) drawTile(g);
  assert.equal(g.event.kind, 'pass1');
  assert.deepEqual(total().map((n, i) => n - before[i]), [3, 3, 3]);   // 각자 3번 뽑음, 넘기기로 수는 그대로
  assert.ok(g.event.notes[0] && g.event.notes[2]);
});
