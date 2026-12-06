import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, current, moveTiles, endTurn, drawTile, resetTurn, runCpuTurn, undoMove } from '../js/game.js';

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
