import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createGame, current, moveTiles, endTurn, drawTile, resetTurn, runCpuTurn, undoMove, useItem, lapsToEvent, wheelPick, ladderWalk, startLadder, pickLadder, finishLadder, LADDER_COLS, tileLabel, ITEMS } from '../js/game.js';
import { buildView } from '../js/view.js';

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
  for (const p of g.players) p.items = [];   // 무작위로 받은 방패·반사가 끼지 않게 테스트마다 직접 쥐여 준다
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

const tileCount = g => g.pool.length + g.table.flat().length + g.players.reduce((n, p) => n + p.rack.length, 0);
/** 칸이 하나뿐인 돌림판으로 2명이 3바퀴(6차례) 뽑은 뒤 이벤트를 맞는다 */
function wheelGame(kind, prep) {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, events: true, eventEvery: 3, eventKinds: [kind] });
  if (prep) prep(g);
  for (let i = 0; i < 5; i++) drawTile(g);
  const before = g.players.map(p => p.rack.length);
  drawTile(g);
  before[1] += 1;   // 6번째 차례에 B가 뽑은 한 장
  return { g, before };
}

test('이벤트 돌림판: 정한 바퀴마다 한 번, 바늘마다 가리킨 칸을 받고 타일 수는 늘 106장', () => {
  const { g, before } = wheelGame('miss');
  assert.ok(g.event); assert.deepEqual(g.event.results, ['miss', 'miss']);
  assert.deepEqual(g.players.map(p => p.rack.length), before);
  // 바늘 i는 i*360/명수 - angle 자리의 칸
  const layout = ['jackpot', 'miss', 'draw1', 'bust'];
  assert.equal(wheelPick(layout, 0), 'jackpot'); assert.equal(wheelPick(layout, 360 * 1 / 8 + 1), 'miss');
  assert.equal(wheelPick(layout, -1), 'bust');
  // 사다리: 줄마다 오른쪽 가로줄이면 오른쪽, 왼쪽 가로줄이면 왼쪽으로
  const walk = (lad, c) => { for (const row of lad.rungs) c = row.includes(c) ? c + 1 : row.includes(c - 1) ? c - 1 : c; return c; };
  const seen = { wheel: 0, ladder: 0 };
  for (let r = 0; r < 150; r++) {
    const h = createGame([{ name: 'A' }, { name: 'B', type: 'cpu' }], Math.random, { items: true, events: true, eventEvery: 3 });
    for (let i = 0; i < 40 && h.phase === 'playing'; i++) {
      drawTile(h);
      if (h.event && h.event.from === h.turnNo) {
        const lad = h.event.ladder;
        if (lad) {
          seen.ladder++;
          assert.equal(lad.cols, LADDER_COLS); assert.equal(new Set(lad.prizes).size, LADDER_COLS); assert.equal(new Set(lad.starts).size, 2);   // 아래 칸은 서로 다른 결과
          assert.ok(lad.rungs.every(row => row.every(c => c >= 0 && c < lad.cols - 1 && !row.includes(c + 1))));   // 한 칸에 양쪽 가로줄 없음
          assert.deepEqual(h.event.results, lad.starts.map(c => lad.prizes[walk(lad, c)]));
          assert.deepEqual(lad.starts.map(c => ladderWalk(lad, c).at(-1)), lad.starts.map(c => walk(lad, c)));
        } else {
          seen.wheel++;
          assert.deepEqual(h.event.results, h.players.map((_, k) => wheelPick(h.event.layout, k * 180 - h.event.angle)));
        }
      }
      assert.equal(tileCount(h), 106);
      const ids = [...h.pool, ...h.players.flatMap(p => p.rack)].map(t => t.id);
      assert.equal(new Set(ids).size, ids.length);
      assert.ok(h.players.every(p => p.rack.length > 0));
    }
  }
  assert.ok(seen.wheel > 0 && seen.ladder > 0, JSON.stringify(seen));   // 돌림판·사다리가 섞여 나온다
});

test('사다리 고르기(온라인): 이벤트 차례에 멈춰 각자 출발 칸을 고르고(바꾸기 가능), 안 고른 사람은 남은 칸, 고른 칸에서 내려간 결과를 받는다', () => {
  let seen = 0;
  for (let r = 0; r < 80 && seen < 6; r++) {
    const g = createGame([{ name: 'A' }, { name: 'B', type: 'cpu' }, { name: 'C' }], Math.random, { events: true, eventEvery: 1, eventKinds: ['miss', 'draw1', 'dump1'], chooseLadder: true });
    if (g.ladderPick) finishLadder(g);   // 순서 정하기가 사다리였으면 먼저 끝낸다
    const first = g.turn;
    for (let i = 0; i < 3; i++) drawTile(g);
    if (!g.ladderPick) continue;   // 돌림판이 나온 판
    seen++;
    const L = g.ladderPick, no = g.turnNo;
    assert.equal(L.kind, 'event'); assert.equal(L.cols, LADDER_COLS);
    for (const k of ['miss', 'draw1', 'dump1']) assert.equal(L.prizes.filter(x => x === k).length, 2);   // 종류가 칸보다 적으면 고르게 되풀이
    assert.ok(L.picks[1] != null && L.picks[0] == null && L.picks[2] == null);   // 컴퓨터는 바로 고른다
    assert.equal(pickLadder(g, 0, L.picks[1]).ok, false);   // 남이 고른 칸
    assert.equal(pickLadder(g, 0, LADDER_COLS).ok, false);
    const free = [...Array(L.cols).keys()].filter(c => c !== L.picks[1]);
    assert.ok(pickLadder(g, 0, free[0]).ok); assert.ok(pickLadder(g, 0, free[1]).ok);
    finishLadder(g);
    assert.equal(g.ladderPick, null);
    const lad = g.event.ladder;
    assert.equal(lad.starts[0], free[1]); assert.equal(new Set(lad.starts).size, 3);
    assert.deepEqual(g.event.results, lad.starts.map(c => lad.prizes[ladderWalk(lad, c).at(-1)]));
    assert.equal(g.event.from, no); assert.equal(g.turn, first);   // 한 바퀴 돌아 다시 처음 사람 차례
    assert.deepEqual(g.snapshot.rack.map(t => t.id), current(g).rack.map(t => t.id));   // 사다리 결과를 받은 손으로 차례 시작
    assert.equal(tileCount(g), 106);
  }
  assert.ok(seen > 0);
});

test('사다리 순서 정하기(온라인): 아래 번호 1~칸 수 중 가장 작은 번호에 닿은 사람부터', () => {
  for (let r = 0; r < 30; r++) {
    const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { chooseLadder: true });
    if (!g.ladderPick) startLadder(g, 'opener');
    assert.deepEqual([...g.ladderPick.prizes].sort((a, b) => a - b), Array.from({ length: LADDER_COLS }, (_, i) => i + 1));
    pickLadder(g, 1, 4);
    finishLadder(g);
    const lad = g.openerLadder, got = lad.starts.map(c => lad.prizes[ladderWalk(lad, c).at(-1)]);
    assert.equal(lad.starts[1], 4); assert.notEqual(lad.starts[0], 4);
    assert.equal(g.turn, got.indexOf(Math.min(...got)));
    assert.deepEqual(g.snapshot.rack.map(t => t.id), current(g).rack.map(t => t.id));
  }
  assert.equal(createGame([{ name: 'A' }, { name: 'B' }]).ladderPick, undefined);   // 혼자 하기는 고르기 없음
});

test('뽑은 타일: 뽑은 사람 화면에만 무슨 타일인지 보이고, 반사·조커 뺏기 실패로 먹은 타일도 알려 준다', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }]);
  const top = g.pool[0];
  drawTile(g);
  assert.equal(g.lastTurn.tile, top); assert.ok(g.players[0].rack.includes(top));
  assert.equal(buildView(g, 0).lastTurn.tile.id, top.id);
  assert.equal(buildView(g, 1).lastTurn.tile, undefined); assert.ok(buildView(g, 1).lastTurn.drew);
  const m = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true });
  m.players[0].items = ['burden']; m.players[1].items = ['mirror'];
  const mt = m.pool.slice(0, 2);
  assert.ok(useItem(m, 0, 'burden', { target: 1 }).ok);
  assert.equal(m.itemEvent.notes[0], `${mt.map(tileLabel).join(', ')}을(를) 먹었어요.`);   // 짐 얹기가 되돌아와 내가 2장
  const j = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true });
  j.players[0].items = ['joker']; j.players[1].rack = j.players[1].rack.filter(t => !t.joker);
  const jt = j.pool.slice(0, 2);
  useItem(j, 0, 'joker', { target: 1 });
  assert.equal(j.itemEvent.notes[0], `${jt.map(tileLabel).join(', ')}을(를) 먹었어요.`);
});

test('이벤트 칸: 대박·버리기·먹기·쪽박', () => {
  // 조커를 전부 더미 맨 뒤로(앞에서 뽑는 6번 사이에 안 나오게)
  const jokersToPool = g => { const js = [...g.pool, ...g.players.flatMap(p => p.rack)].filter(t => t.joker); for (const p of g.players) p.rack = p.rack.filter(t => !t.joker); g.pool = g.pool.filter(t => !t.joker).concat(js); };
  const j = wheelGame('jackpot', jokersToPool);
  assert.ok(j.g.players.every(p => p.rack.some(t => t.joker)));
  assert.deepEqual(j.g.players.map(p => p.rack.length), j.before.map(n => n + 1));
  const j2 = wheelGame('jackpot', g => { const js = g.pool.filter(t => t.joker); g.pool = g.pool.filter(t => !t.joker); g.players[0].rack.push(...js); });
  assert.deepEqual(j2.g.players.map(p => p.rack.length), j2.before.map(n => n - 3));   // 더미에 조커가 없으면 3장 버리기
  const d = wheelGame('dump2');
  assert.deepEqual(d.g.players.map(p => p.rack.length), d.before.map(n => n - 2));
  for (const [kind, k] of [['draw1', 1], ['draw2', 2], ['bust', 5]]) {
    const w = wheelGame(kind);
    assert.deepEqual(w.g.players.map(p => p.rack.length), w.before.map(n => n + k), kind);
    assert.equal(tileCount(w.g), 106);
  }
});

test('이벤트 칸: 넘기기·바꾸기·엿보기·아이템·쉬기', () => {
  const gv = wheelGame('give1');   // 둘 다 한 장씩 넘겨 수는 그대로
  assert.deepEqual(gv.g.players.map(p => p.rack.length), gv.before);
  assert.ok(gv.g.event.notes[0].includes('넘겼어요'));
  const sw = wheelGame('swap1');
  assert.deepEqual(sw.g.players.map(p => p.rack.length), sw.before);
  const pk = wheelGame('peek');
  assert.equal(pk.g.event.peeks[0][0].name, 'B'); assert.equal(pk.g.event.peeks[0][0].tiles.length, pk.g.players[1].rack.length);
  const it = wheelGame('item');
  assert.ok(it.g.players.every(p => p.items.length === 3 && new Set(p.items).size === 3));
  const sk = wheelGame('skip');   // 둘 다 쉬면 한 바퀴 돌아 다시 A 차례, 쉬기 표시는 지워진다
  assert.equal(sk.g.turn, 0); assert.ok(sk.g.players.every(p => !p.skipNext));
  assert.equal(sk.g.log.filter(l => l.includes('쉬어 감')).length, 2);
  const one = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { events: true, eventEvery: 3, eventKinds: ['skip'] });
  for (let i = 0; i < 6; i++) drawTile(one);
  assert.equal(one.event.results.length, 2); assert.equal(one.turnNo, 6);
});

test('이벤트 간격: 정한 바퀴마다 돌고, 남은 바퀴를 셀 수 있다', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { events: true, eventEvery: 5, eventKinds: ['miss'] });
  assert.equal(lapsToEvent(g), 5);
  drawTile(g); assert.equal(lapsToEvent(g), 5);   // 같은 바퀴 안에선 그대로
  drawTile(g); assert.equal(lapsToEvent(g), 4);
  for (let i = 0; i < 7; i++) drawTile(g);
  assert.equal(lapsToEvent(g), 1); assert.equal(g.event, null);
  drawTile(g);   // 10번째 차례(2명 × 5바퀴)가 끝나면 돈다
  assert.equal(g.event.from, 10); assert.equal(lapsToEvent(g), 5);
  drawTile(g); drawTile(g); assert.equal(lapsToEvent(g), 4);
});

test('아이템: 시작 2개와 선물로 받는 아이템은 서로 겹치지 않는다', () => {
  for (let i = 0; i < 200; i++) {
    const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, events: true, eventEvery: 3, eventKinds: ['item'] });
    for (const p of g.players) assert.equal(new Set(p.items).size, 2, p.items.join(','));
    for (let k = 0; k < 6; k++) drawTile(g);
    assert.deepEqual(g.event.results, ['item', 'item']);
    for (const p of g.players) { assert.equal(p.items.length, 3); assert.equal(new Set(p.items).size, 3, p.items.join(',')); }
  }
});

test('아이템: 고른 것은 그대로 받고(없는 것·겹친 것·넘친 것 빼고) 남은 칸은 서로 다른 아이템으로 채우며, 다 가지면 더 못 받는다', () => {
  for (let r = 0; r < 30; r++) {
    const g = createGame([{ name: 'A', items: ['gift', 'gift', 'time', 'nope', 'lock'] }, { name: 'B' }], Math.random, { items: true, itemCount: 4 });
    const [a, b] = g.players;
    assert.deepEqual(a.items.slice(0, 2), ['gift', 'lock']);   // 제한시간 없는 판이라 시간 도둑은 빠진다
    for (const p of [a, b]) { assert.equal(p.items.length, 4); assert.equal(new Set(p.items).size, 4); assert.ok(p.items.every(k => g.itemKeys.includes(k))); }
  }
  assert.deepEqual(createGame([{ name: 'A', items: ['sleep', 'burden', 'peek'] }, { name: 'B' }], Math.random, { items: true, itemCount: 2 }).players[0].items, ['sleep', 'burden']);
  const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, events: true, eventEvery: 3, eventKinds: ['item'] });
  g.players[0].items = g.itemKeys.slice();
  for (let k = 0; k < 6; k++) drawTile(g);
  assert.deepEqual(g.event.results, ['item', 'item']);
  assert.equal(g.players[0].items.length, g.itemKeys.length);   // 이미 다 있으면 더 못 받음
  assert.equal(g.players[1].items.length, 3);   // 기본 2개 + 선물 1
});

// ---------- 끼어들기·막기·함정 아이템 ----------
test('끼어들기 아이템: 상대 차례에만, 한 차례에 한 번만, 컴퓨터 차례엔 못 씀', () => {
  const g = itemGame(); g.players[0].items = ['stop']; g.players[1].items = ['fog', 'freeze'];
  assert.equal(useItem(g, 0, 'stop').ok, false);   // 내 차례엔 못 씀
  assert.ok(useItem(g, 1, 'fog').ok);
  assert.equal(g.itemEvent.fx, 'fog'); assert.equal(g.itemEvent.target, 0);
  assert.equal(useItem(g, 1, 'freeze').ok, false);   // 이번 차례엔 이미 끼어듦
  assert.deepEqual(g.players[1].items, ['freeze']);
  const c = createGame([{ name: 'A' }, { name: 'C', type: 'cpu' }], Math.random, { items: true, first: 1 });
  c.players[0].items = ['stop'];
  assert.equal(useItem(c, 0, 'stop').ok, false);
  assert.deepEqual(c.players[0].items, ['stop']);
});

test('강제 종료: 놓은 타일은 손으로 돌아가고 차례가 넘어간다', () => {
  const g = itemGame(); g.players[1].items = ['stop'];
  moveTiles(g, [1001], { kind: 'new' });
  const r = useItem(g, 1, 'stop');
  assert.ok(r.ok && r.turnEnded);
  assert.equal(g.turn, 1); assert.equal(g.table.length, 0); assert.equal(g.players[0].rack.length, 3);
  assert.ok(g.lastTurn.stopped); assert.equal(g.turnNo, 1);
  assert.equal(g.interrupted, false);   // 새 차례라 다시 끼어들 수 있음
});

test('훼방: 바꾼 게 없으면 못 쓰고(아이템 남음), 바꿨으면 처음대로 되돌리고 차례는 그대로', () => {
  const g = itemGame(); g.players[1].items = ['meddle'];
  assert.equal(useItem(g, 1, 'meddle').ok, false);
  assert.deepEqual(g.players[1].items, ['meddle']); assert.equal(g.interrupted, false);
  moveTiles(g, [1001, 1002], { kind: 'new' });
  assert.ok(useItem(g, 1, 'meddle').ok);
  assert.equal(g.turn, 0); assert.equal(g.table.length, 0); assert.equal(g.players[0].rack.length, 3);
});

test('시간 도둑: 제한시간이 걸려 있을 때만 쓰고, 그런 판에만 나온다', () => {
  const g = itemGame(); g.players[1].items = ['time'];
  assert.equal(useItem(g, 1, 'time').ok, false);
  assert.ok(useItem(g, 1, 'time', { timed: true }).halve);
  for (let i = 0; i < 50; i++) {
    const n = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, itemCount: 20 });
    assert.ok(!n.itemKeys.includes('time') && n.players.every(p => !p.items.includes('time')));
  }
  assert.ok(createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, timed: true }).itemKeys.includes('time'));
});

test('얼리기: 지금 손에 있는 타일 2장을 얼리고, 한 수 취소 기록은 지우고, 다음 차례엔 풀린다', () => {
  const g = itemGame(); g.players[1].items = ['freeze'];
  moveTiles(g, [1003], { kind: 'new' });
  assert.ok(useItem(g, 1, 'freeze').ok);
  assert.deepEqual(g.frozen.slice().sort(), [1001, 1002]);
  assert.equal(g.history.length, 0);
  assert.ok(g.itemEvent.notes[0].includes('빨강 1'));
  drawTile(g); assert.deepEqual(g.frozen, []);
});

test('방패·반사: 상대 아이템을 하나씩 막는다(반사 먼저). 방패는 막기만, 반사는 쓴 사람에게 되돌린다', () => {
  const g = itemGame(); g.players[0].items = ['peek', 'joker']; g.players[1].items = ['shield', 'mirror'];
  const pool = g.pool.length;
  assert.ok(useItem(g, 0, 'joker').ok);
  assert.deepEqual(g.players[1].items, ['shield']); assert.deepEqual(g.players[0].items, ['peek']);
  assert.ok(g.players[1].rack.some(t => t.joker));   // 조커는 안 뺏김
  // 쓴 사람에게 조커가 없으면 조커 뺏기 실패처럼 2장 먹는다
  assert.equal(g.players[0].rack.length, 5); assert.equal(g.snapshot.rack.length, 5); assert.equal(g.pool.length, pool - 2);
  assert.ok(g.itemEvent.text.includes('반사')); assert.equal(g.itemEvent.fx, 'mirror'); assert.equal(g.itemEvent.target, 0);
  drawTile(g); drawTile(g);   // A, B 한 번씩 뽑고 다시 A
  assert.ok(useItem(g, 0, 'peek').ok);
  assert.ok(!g.peek); assert.deepEqual(g.players[1].items, []);
  const h = itemGame(); h.players[1].items = ['stop']; h.players[0].items = ['shield'];
  assert.ok(useItem(h, 1, 'stop').ok);   // 끼어들기도 막고, 이번 차례 끼어들기 기회는 쓴 것
  assert.equal(h.turn, 0); assert.deepEqual(h.players[0].items, []); assert.ok(h.interrupted);
});

test('반사: 아이템마다 쓴 사람이 그 효과를 받는다(상대 차례용은 쓴 사람의 다음 차례에)', () => {
  const use = (key, params = {}) => { const g = itemGame(); g.players[0].items = [key]; g.players[1].items = ['mirror']; const r = useItem(g, 0, key, params); return { g, r, a: g.players[0], b: g.players[1] }; };
  const sl = use('sleep');   // 잠재우기 → 쓴 사람이 쉼
  assert.ok(sl.r.ok && sl.a.skipNext && !sl.b.skipNext);
  const gf = use('gift', { give: 1001 });   // 떠넘기기 → 내 타일은 그대로, 상대 타일 1장이 나에게
  assert.equal(gf.a.rack.length, 4); assert.ok(gf.a.rack.some(t => t.id === 1001) && gf.a.rack.some(t => t.id === 2001)); assert.equal(gf.b.rack.length, 1);
  assert.equal(gf.g.snapshot.rack.length, 4);
  const jk = itemGame(); jk.players[0].rack.push(JK(1009)); jk.snapshot.rack = jk.players[0].rack.slice(); jk.players[1].rack = [T('black', 5, 2001)];
  jk.players[0].items = ['joker']; jk.players[1].items = ['mirror'];
  assert.ok(useItem(jk, 0, 'joker').ok);   // 조커 뺏기 → 내 조커를 상대가 가져감
  assert.ok(!jk.players[0].rack.some(t => t.joker) && jk.players[1].rack.some(t => t.id === 1009));
  const pk = use('peek');   // 엿보기 → 상대가 내 타일을 봄
  assert.equal(pk.g.peek.seat, 1); assert.equal(pk.g.peek.tiles.length, 3);
  const sw = use('swap', { give: 1001 });   // 되돌릴 게 없으면 1장 먹기
  assert.equal(sw.a.rack.length, 4); assert.equal(sw.b.rack.length, 2);
  // 끼어들기: A 차례에 B가 쓰고 A가 반사 → B의 다음 차례에 걸린다
  const inter = key => { const g = itemGame({ timed: true }); g.players[1].items = [key]; g.players[0].items = ['mirror']; const r = useItem(g, 1, key, { timed: true }); return { g, r }; };
  const fr = inter('freeze');
  assert.ok(fr.r.ok); assert.deepEqual(fr.g.frozen, []); assert.equal(fr.g.itemEvent.target, 1);
  drawTile(fr.g);   // B 차례
  assert.equal(fr.g.turn, 1); assert.equal(fr.g.frozen.length, 2); assert.ok(fr.g.frozen.every(id => fr.g.players[1].rack.some(t => t.id === id)));
  drawTile(fr.g); drawTile(fr.g); assert.deepEqual(fr.g.frozen, []);   // 한 번만
  const lk = inter('lock'); assert.ok(!lk.g.locked); drawTile(lk.g); assert.ok(lk.g.locked);
  const tm = inter('time'); assert.ok(!tm.r.halve); drawTile(tm.g); assert.ok(tm.g.timeCut); drawTile(tm.g); assert.ok(!tm.g.timeCut);
  const st = inter('stop'); assert.ok(!st.r.turnEnded); assert.equal(st.g.turn, 0); assert.ok(st.g.players[1].skipNext);
  const fg = inter('fog'); assert.equal(fg.g.itemEvent.fx, 'fog'); assert.equal(fg.g.itemEvent.target, 1);
  // 함정: 걸릴 때 반사되면 깐 사람이 2장 먹는다
  const tp = itemGame(); tp.players[0].items = ['trap']; tp.players[1].items = ['mirror'];
  assert.ok(useItem(tp, 0, 'trap').ok);
  drawTile(tp); const a = tp.players[0].rack.length, b = tp.players[1].rack.length;
  drawTile(tp);   // B가 못 내고 뽑음 → 함정이 A에게 되돌아감
  assert.equal(tp.players[0].rack.length, a + 2); assert.equal(tp.players[1].rack.length, b + 1);
  assert.equal(tp.itemEvent.target, 0); assert.equal(tp.itemEvent.fx, 'mirror');
});

test('함정: 상대가 다음 차례에 못 내고 뽑으면 2장 더, 내면 사라지고, 깔 때는 상대에게 아무것도 안 보인다', () => {
  const g = itemGame(); g.players[0].items = ['trap'];
  const logLen = g.log.length;
  assert.ok(useItem(g, 0, 'trap').ok);
  assert.equal(g.log.length, logLen);
  assert.equal(buildView(g, 1).itemEvent, null); assert.ok(buildView(g, 0).itemEvent.text.includes('함정'));
  assert.ok(g.itemEvent.notes[0].includes('2장'));
  drawTile(g);   // A 차례 끝
  const n = g.players[1].rack.length, pool = g.pool.length;
  drawTile(g);   // B가 못 내고 뽑음
  assert.equal(g.players[1].rack.length, n + 3); assert.equal(g.pool.length, pool - 3);
  assert.equal(g.itemEvent.fx, 'trap'); assert.equal(g.itemEvent.target, 1);
  assert.deepEqual(g.players[1].traps, []);

  const p = itemGame(); p.players[0].items = ['trap'];
  useItem(p, 0, 'trap'); drawTile(p);
  p.players[1].rack = [T('red', 10, 3010), T('red', 11, 3011), T('red', 12, 3012), T('black', 1, 3013)];
  p.snapshot.rack = p.players[1].rack.slice();
  moveTiles(p, [3010, 3011, 3012], { kind: 'new' });
  assert.ok(endTurn(p).ok);   // 냈으니 함정은 사라짐
  drawTile(p);
  const m = p.players[1].rack.length;
  drawTile(p);
  assert.equal(p.players[1].rack.length, m + 1);

  const s = itemGame(); s.players[0].items = ['trap']; s.players[1].items = ['shield'];
  useItem(s, 0, 'trap'); drawTile(s);
  const k = s.players[1].rack.length;
  drawTile(s);
  assert.equal(s.players[1].rack.length, k + 1); assert.deepEqual(s.players[1].items, []);
  assert.ok(s.itemEvent.text.includes('막았어요'));
});

test('바꿔 뽑기·덜어 내기·흔들기: 더미와 타일을 바꾸고, 방금 넣은 걸 도로 뽑지 않는다', () => {
  const g = itemGame(); g.players[0].items = ['redraw', 'lighten'];
  g.pool = [T('orange', 3, 3001), T('orange', 4, 3002), T('orange', 5, 3003)];
  assert.equal(useItem(g, 0, 'redraw', { tiles: [] }).ok, false);
  assert.equal(useItem(g, 0, 'redraw', { tiles: [1001, 9999] }).ok, false);   // 내 손에 없는 타일
  assert.ok(useItem(g, 0, 'redraw', { tiles: [1001, 1002] }, () => 0.99).ok);
  assert.deepEqual(g.players[0].rack.map(t => t.id).sort(), [1003, 3001, 3002]);
  assert.deepEqual(g.snapshot.rack.map(t => t.id).sort(), [1003, 3001, 3002]);
  assert.deepEqual(g.pool.map(t => t.id).sort(), [1001, 1002, 3003]);
  assert.ok(g.itemEvent.notes[0].includes('빨강 1'));
  g.itemUsed = false;
  assert.equal(useItem(g, 0, 'lighten', { tiles: [1003] }).ok, false);   // 꼭 2장
  assert.ok(useItem(g, 0, 'lighten', { tiles: [1003, 3001] }).ok);
  assert.equal(g.players[0].rack.length, 2); assert.equal(g.pool.length, 4);
  const s = itemGame(); s.players[0].items = ['shake'];
  s.pool = [T('orange', 3, 3001), T('orange', 4, 3002)];
  assert.ok(useItem(s, 0, 'shake').ok);
  assert.deepEqual(s.players[1].rack.map(t => t.id).sort(), [2002, 3001]);   // 조커는 그대로, 검정 5만 바뀜
  assert.ok(s.pool.some(t => t.id === 2001));
  assert.ok(s.itemEvent.notes[1].includes('검정 5'));
});

test('아이템을 아무렇게나 써도 타일은 늘 106장이고 겹치지 않는다', () => {
  const keys = Object.keys(ITEMS);
  for (let r = 0; r < 200; r++) {
    const g = createGame([{ name: 'A' }, { name: 'B' }], Math.random, { items: true, timed: true });
    for (const p of g.players) p.items = keys.slice();
    for (let i = 0; i < 30 && g.phase === 'playing'; i++) {
      const cur = g.turn, k = keys[Math.floor(Math.random() * keys.length)];
      if (Math.random() < 0.3 && g.players[cur].rack.length > 1) moveTiles(g, [g.players[cur].rack[0].id], { kind: 'new' });
      const who = ITEMS[k].when === 'theirs' ? 1 - cur : cur;
      const give = g.players[who].rack[0];
      useItem(g, who, k, { give: give && give.id, tiles: g.players[who].rack.slice(0, 1 + Math.floor(Math.random() * 3)).map(t => t.id), color: 'red', num: 1 + Math.floor(Math.random() * 13), timed: true });
      if (g.turn === cur) drawTile(g);
      assert.equal(tileCount(g), 106);
      const ids = [...g.pool, ...g.table.flat(), ...g.players.flatMap(p => p.rack)].map(t => t.id);
      assert.equal(new Set(ids).size, ids.length);
    }
  }
});


test('되돌리기: 상대가 마지막 타일을 내 이기려 하면 그 차례가 처음대로 돌아가고 차례만 넘어간다', () => {
  const g = itemGame(), p = g.players[0];
  p.hasMelded = true; p.rack = [T('red', 11, 1101), T('red', 12, 1102), T('red', 13, 1103)]; g.snapshot.rack = p.rack.slice();
  g.players[1].items = ['rewind'];
  moveTiles(g, [1101, 1102, 1103], { kind: 'new' });
  assert.ok(endTurn(g).ok);
  assert.equal(g.phase, 'playing'); assert.equal(p.rack.length, 3); assert.equal(g.table.length, 0);
  assert.equal(g.turn, 1); assert.deepEqual(g.players[1].items, []); assert.ok(g.lastTurn.rewound);
  assert.ok(g.itemEvent.text.includes('되돌리기'));
  drawTile(g);   // B 넘김
  moveTiles(g, [1101, 1102, 1103], { kind: 'new' });
  assert.ok(endTurn(g).ok); assert.equal(g.phase, 'over');   // 되돌리기를 다 썼으니 이번엔 이긴다
});

test('새 아이템: 떠넘기기·짐 얹기·잠재우기·바닥 잠그기·첫 내기 면제·시간 연장', () => {
  const g = itemGame(); g.players[0].items = ['gift'];
  assert.equal(useItem(g, 0, 'gift').ok, false);   // 넘길 타일을 안 고름
  assert.ok(useItem(g, 0, 'gift', { give: 1003 }).ok);
  assert.ok(g.players[1].rack.some(t => t.id === 1003)); assert.equal(g.players[0].rack.length, 2);

  const b = itemGame(); b.players[0].items = ['burden']; const n = b.players[1].rack.length;
  assert.ok(useItem(b, 0, 'burden').ok); assert.equal(b.players[1].rack.length, n + 2);
  const sb = itemGame(); sb.players[0].items = ['burden']; sb.players[1].items = ['shield'];
  assert.ok(useItem(sb, 0, 'burden').ok); assert.equal(sb.players[1].rack.length, 2); assert.deepEqual(sb.players[1].items, []);   // 방패에 막힘

  const s = itemGame(); s.players[0].items = ['sleep'];
  assert.ok(useItem(s, 0, 'sleep').ok); drawTile(s); assert.equal(s.turn, 0);   // B는 쉬고 다시 A

  const f = itemGame(), p = f.players[0];
  p.rack = [T('red', 1, 1101), T('red', 2, 1102), T('red', 3, 1103), T('blue', 9, 1104)]; f.snapshot.rack = p.rack.slice(); p.items = ['freemeld'];
  moveTiles(f, [1101, 1102, 1103], { kind: 'new' });
  assert.equal(endTurn(f).ok, false);   // 6점이라 처음 내기 안 됨
  assert.ok(useItem(f, 0, 'freemeld').ok);
  assert.ok(endTurn(f).ok); assert.ok(p.hasMelded);
  assert.equal(useItem(f, 1, 'freemeld').ok, false);

  const l = itemGame(), a = l.players[0];
  l.table = [[T('black', 5, 3001), T('black', 6, 3002), T('black', 7, 3003)]]; l.snapshot.table = l.table.map(x => x.slice());
  a.hasMelded = true; a.rack = [T('black', 8, 3004), T('red', 9, 3005), T('blue', 9, 3006), T('orange', 9, 3007)]; l.snapshot.rack = a.rack.slice();
  l.players[1].items = ['lock'];
  assert.ok(useItem(l, 1, 'lock').ok); assert.ok(l.locked);
  moveTiles(l, [3004], { kind: 'set', index: 0 });
  const r = endTurn(l); assert.equal(r.ok, false); assert.ok(r.reason.includes('잠겨'));   // 붙이기도 안 됨
  resetTurn(l); moveTiles(l, [3005, 3006, 3007], { kind: 'new' });
  assert.ok(endTurn(l).ok);   // 새 묶음은 됨
  assert.equal(l.locked, false);   // 다음 차례엔 풀림

  const e = itemGame(); e.players[0].items = ['extend']; e.players[1].items = ['shield'];
  assert.equal(useItem(e, 0, 'extend').ok, false);   // 제한시간 없는 차례
  assert.ok(useItem(e, 0, 'extend', { timed: true }).extend);
  assert.deepEqual(e.players[1].items, ['shield']);   // 나한테 쓰는 아이템은 상대 방패와 상관없음
});

test('더미가 비면 누가 낸 뒤로 모두가 한 바퀴 넘겨야 끝난다(낸 다음 사람이 아직 못 했으면 계속)', () => {
  const g = createGame([{ name: 'A' }, { name: 'B' }, { name: 'C' }, { name: 'D' }], seeded);
  g.pool = [];
  const mk = (c, n, id) => ({ id, color: c, num: n, joker: false });
  const play = id0 => {   // 지금 차례인 사람이 10 세 장(30점)을 낸다
    const p = current(g);
    const set = [mk('red', 10, id0), mk('blue', 10, id0 + 1), mk('black', 10, id0 + 2)];
    p.rack.push(...set); g.snapshot.rack = p.rack.slice();
    moveTiles(g, set.map(t => t.id), { kind: 'new' });
    assert.ok(endTurn(g).ok);
  };
  drawTile(g);      // A 넘김
  play(900);        // B 냄
  drawTile(g);      // C 넘김
  drawTile(g);      // D 넘김
  play(910);        // A 냄 → 여기서부터 다시 센다
  drawTile(g);      // B 넘김
  drawTile(g);      // C 넘김
  assert.equal(g.phase, 'playing', 'D는 A가 낸 뒤 아직 차례를 못 받았다');
  assert.equal(current(g).name, 'D');
  drawTile(g);      // D 넘김
  drawTile(g);      // A 넘김 → A가 낸 뒤 B·C·D·A 모두 넘김
  assert.equal(g.phase, 'playing');
  drawTile(g);      // B가 또 넘기면(이미 넘긴 사람이 한 바퀴 돌아옴) 끝 — 원래 규칙 그대로
  assert.equal(g.phase, 'over');
});
