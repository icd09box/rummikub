import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GameHost, IN_GAME, AWAY_WAIT_MS, INTERRUPT_GRACE_MS, DRAFT_MS, LADDER_MS } from '../js/host.js';
import { ITEMS, startLadder, LADDER_COLS } from '../js/game.js';

const seeded = (s => () => (s = (s * 16807) % 2147483647) / 2147483647)(7);
function mkHost() {
  const sent = [];
  const timers = [];
  const h = new GameHost((seat, msg) => sent.push({ seat, msg }), {
    setTimeout: (f, ms) => { timers.push({ f, ms }); return timers.length; },
    clearTimeout: id => { if (timers[id - 1]) timers[id - 1].f = () => {}; },
  });
  return { h, sent, timers, fire: () => { const t = timers.splice(0); t.forEach(x => x.f()); } };
}

test('로비: 사람 2 + CPU 1, 4명 초과 거부', () => {
  const { h, sent } = mkHost();
  assert.equal(h.addHuman('A', 'ta'), 0);
  assert.equal(h.addHuman('B', 'tb'), 1);
  assert.ok(h.addCpu()); assert.ok(h.addCpu());
  assert.equal(h.addHuman('E', 'te'), -1);
  assert.equal(sent.filter(x => x.msg.t === 'lobby').length > 0, true);
});

test('같은 토큰 재접속은 같은 자리', () => {
  const { h } = mkHost();
  h.addHuman('A', 'ta'); assert.equal(h.addHuman('A', 'ta'), 0); assert.equal(h.seats.length, 1);
});

test('시작 후 각자 자기 손패만 받음, 남 차례 행동 거부', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb');
  assert.ok(h.start(seeded));
  const states = sent.filter(x => x.msg.t === 'state');
  const vA = states.find(x => x.seat === 0).msg.view, vB = states.find(x => x.seat === 1).msg.view;
  assert.equal(vA.rack.length, 14); assert.equal(vB.rack.length, 14);
  assert.notDeepEqual(vA.rack.map(t => t.id), vB.rack.map(t => t.id));
  assert.equal(vB.players[0].rack, undefined);
  assert.equal(h.applyAction(1, { type: 'draw' }).ok, false);
  assert.equal(h.applyAction(0, { type: 'draw' }).ok, true);
  assert.equal(h.game.turn, 1);
});

test('테이블 타일을 손패로 가져오기 거부', () => {
  const { h } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.start(seeded);
  const g = h.game; const p = g.players[0];
  h.applyAction(0, { type: 'move', ids: [p.rack[0].id], to: { kind: 'new' } });
  assert.equal(g.table.length, 1);
  // 가짜: 스냅샷에 없는 id를 rack으로
  assert.equal(h.applyAction(0, { type: 'move', ids: [9999], to: { kind: 'rack' } }).ok, false);
  assert.equal(h.applyAction(0, { type: 'end' }).ok, false);
  h.applyAction(0, { type: 'reset' }); assert.equal(g.table.length, 0);
});

test('CPU 차례는 타이머로 자동 진행', () => {
  const { h, fire } = mkHost();
  h.addHuman('A', 'ta'); h.addCpu(); h.start(seeded);
  h.applyAction(0, { type: 'draw' });
  assert.equal(h.game.turn, 1);
  fire();
  assert.equal(h.game.turn, 0);
});

test('턴 제한시간 초과 시 자동 뽑기', () => {
  const { h, fire } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.setTurnLimit(60); h.start(seeded);
  assert.ok(h.deadline);
  fire();
  assert.equal(h.game.turn, 1);
  assert.match(h.game.log.at(-1) ?? h.game.log.at(-2), /뽑/);
});

test('끊긴 사람 차례는 자동 뽑기, 같은 이름으로 복귀', () => {
  const { h, fire } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.start(seeded);
  h.applyAction(0, { type: 'draw' });
  h.disconnect(1);
  fire();
  assert.equal(h.game.turn, 0);
  assert.equal(h.addHuman('B', 'tb2'), 1);
  assert.equal(h.game.players[1].connected, true);
});

test('한 수 취소: 직전 이동만 되돌리고, 처음대로 뒤엔 되돌릴 게 없다', () => {
  const { h } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.start(seeded);
  const g = h.game; const p = g.players[0];
  const [a, b] = p.rack;
  h.applyAction(0, { type: 'move', ids: [a.id], to: { kind: 'new' } });
  h.applyAction(0, { type: 'move', ids: [b.id], to: { kind: 'new' } });
  assert.equal(g.table.length, 2);
  assert.ok(h.applyAction(0, { type: 'undo' }).ok);
  assert.equal(g.table.length, 1); assert.equal(p.rack.length, 13);
  h.applyAction(0, { type: 'reset' });
  assert.equal(h.applyAction(0, { type: 'undo' }).ok, false);
  assert.equal(g.table.length, 0); assert.equal(p.rack.length, 14);
});

test('같은 사람들과 다음 판: 누적 점수와 판 수가 이어진다', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addCpu(); h.start(seeded);
  assert.equal(h.rematch(), false);                 // 진행 중엔 불가
  // 강제 종료: A가 다 낸 것으로
  const g = h.game; g.players[0].rack = []; g.players[1].rack = g.players[1].rack.slice(0, 2);
  g.phase = 'over'; g.winner = 0; g.players[0].score = 15; g.players[1].score = -15; g.players[0].total = 15; g.players[1].total = -15;
  assert.ok(h.rematch(seeded));
  assert.equal(h.game.phase, 'playing'); assert.equal(h.game.round, 2);
  assert.equal(h.game.players[0].total, 15); assert.equal(h.game.players[1].total, -15);
  const v = sent.filter(x => x.msg.t === 'state').at(-1).msg.view;
  assert.equal(v.round, 2); assert.equal(v.players[0].total, 15); assert.equal(v.rack.length, 14);
});

test('저장·복구: 같은 판·같은 자리로 되살리고 참가자는 끊김 상태로 시작', () => {
  const { h } = mkHost();
  let saved = null; h.onPersist = s => { saved = JSON.parse(JSON.stringify(s)); };
  h.addHuman('방장', 'host'); h.addHuman('B', 'tb'); h.addCpu(); h.start(seeded);
  h.applyAction(0, { type: 'draw' });
  assert.ok(saved && saved.game && saved.game.turn === 1);
  const { h: h2, sent } = mkHost();
  h2.restore(saved);
  assert.equal(h2.seats.length, 3); assert.equal(h2.game.turn, 1);
  assert.equal(h2.seats[0].connected, true); assert.equal(h2.seats[1].connected, false); assert.equal(h2.seats[2].connected, true);
  assert.deepEqual(h2.game.players[0].rack.map(t => t.id), h.game.players[0].rack.map(t => t.id));
  assert.ok(sent.some(x => x.msg.t === 'state'));
  // B가 같은 토큰으로 돌아오면 같은 자리
  assert.equal(h2.addHuman('B', 'tb'), 1); assert.equal(h2.seats[1].connected, true);
});

test('이모지 반응: 남의 차례에도 보내지고 모두에게 전달, 1.5초 안 연타는 무시', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.start(seeded);
  assert.ok(h.applyAction(1, { type: 'react', emoji: '👍' }).ok);
  const v = sent.filter(x => x.msg.t === 'state' && x.seat === 0).at(-1).msg.view;
  assert.equal(v.reaction.emoji, '👍'); assert.equal(v.reaction.seat, 1);
  const n = sent.length;
  h.applyAction(1, { type: 'react', emoji: '🔥' });
  assert.equal(sent.length, n);  // 연타 무시
  assert.equal(h.applyAction(1, { type: 'react', emoji: '💩' }).ok, false);
  assert.equal(h.game.turn, 0);  // 차례는 그대로
});

test('게임 중엔 새 사람은 못 들어오고, 같은 닉네임이면 옛 연결이 살아 있어도 원래 자리로 들어온다', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.addCpu('hard'); h.start(seeded);
  assert.equal(h.seats[2].name, '컴퓨터 1 (어려움)'); assert.equal(h.game.players[2].level, 'hard');
  assert.equal(h.addHuman('C', 'tc'), IN_GAME);
  assert.equal(h.addHuman('A', 'tx'), IN_GAME);   // 방장 자리는 닉네임으로 못 가져감
  assert.equal(h.seats.length, 3);
  const rack = h.game.players[1].rack.map(t => t.id);
  assert.equal(h.addHuman('B', 'tb2'), 1);        // 다른 기기(새 토큰)
  assert.equal(h.seats[1].token, 'tb2');
  const v = sent.filter(x => x.seat === 1 && x.msg.t === 'state').at(-1).msg.view;
  assert.deepEqual(v.rack.map(t => t.id), rack);
  // 다음 판도 같은 사람들로 이어진다
  const g = h.game; g.players[0].rack = []; g.phase = 'over'; g.winner = 0; g.players[0].wins = 1;
  assert.ok(h.rematch(seeded));
  assert.equal(h.seats.length, 3); assert.equal(h.game.players[0].wins, 1);
  // 대기실에서도 같은 닉네임은 자리를 늘리지 않고 넘겨받는다
  const l = mkHost().h; l.addHuman('A', 'host'); l.addHuman('B', 'tb');
  assert.equal(l.addHuman('B', 'tb2'), 1); assert.equal(l.seats.length, 2);
});

test('끊긴 사람 차례는 2분 기다렸다가 대신 뽑고, 그 사이 돌아오면 그대로 이어 한다(제한시간이 있으면 그 타이머에 맡김)', () => {
  const { h, timers } = mkHost();
  h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.setTurnLimit(0); h.start(seeded);
  h.applyAction(0, { type: 'draw' });   // B 차례
  const n = h.game.players[1].rack.length;
  const k = timers.length;
  h.disconnect(1);
  const away = timers.slice(k).filter(t => t.ms === AWAY_WAIT_MS);
  assert.equal(away.length, 1);
  assert.equal(h.addHuman('B', 'tb'), 1);   // 돌아옴
  away[0].f();
  assert.equal(h.game.turn, 1); assert.equal(h.game.players[1].rack.length, n);
  h.disconnect(1);
  timers.filter(t => t.ms === AWAY_WAIT_MS).at(-1).f();
  assert.equal(h.game.turn, 0); assert.equal(h.game.players[1].rack.length, n + 1);

  const { h: h2, timers: t2 } = mkHost();
  h2.addHuman('A', 'host'); h2.addHuman('B', 'tb'); h2.setTurnLimit(30); h2.start(seeded);
  h2.applyAction(0, { type: 'draw' }); h2.disconnect(1);
  assert.equal(t2.filter(t => t.ms === AWAY_WAIT_MS).length, 0);
  assert.ok(t2.some(t => t.ms === 30000));
});

test('아이템 고르기: 아이템이 켜져 있으면 시작 전에 각자 고르고 레디, 다 레디하면 바로 시작, 시간이 지나면 남은 칸은 무작위', () => {
  const { h, sent, timers } = mkHost(); h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.addCpu('easy');
  const lobby = () => sent.filter(x => x.msg.t === 'lobby').at(-1).msg;
  const all = Object.keys(ITEMS).length;
  h.setItems(all); assert.equal(h.items, all);   // 직접 입력: 종류 수까지
  h.setItems(all + 1); assert.equal(h.items, 0);
  assert.ok(h.start(seeded)); assert.equal(h.game.itemsOn, false);   // 아이템이 꺼져 있으면 고르기 없이 바로
  const { h: h2, sent: s2, timers: t2 } = mkHost(); h2.addHuman('A', 'host'); h2.addHuman('B', 'tb'); h2.addCpu('easy');
  h2.setItems(3);
  assert.ok(h2.start(seeded)); assert.equal(h2.game, null);
  const d = s2.filter(x => x.msg.t === 'lobby').at(-1).msg.draft;
  assert.equal(d.count, 3); assert.ok(d.keys.includes('time'));   // 기본 30초 제한이라 시간 도둑도 나온다
  assert.equal(h2.start(seeded), false);   // 고르는 중엔 다시 시작 못 함
  assert.equal(h2.applyAction(0, { type: 'pick', items: ['gift', 'gift'] }).ok, false);
  assert.equal(h2.applyAction(0, { type: 'pick', items: ['gift', 'lock', 'sleep', 'peek'] }).ok, false);   // 3개 넘게
  assert.equal(h2.applyAction(2, { type: 'pick', items: ['gift'] }).ok, false);   // 컴퓨터 자리
  assert.ok(h2.applyAction(0, { type: 'pick', items: ['gift', 'lock', 'sleep'], ready: true }).ok);
  assert.equal(h2.game, null);
  assert.deepEqual(s2.filter(x => x.msg.t === 'lobby').at(-1).msg.players.map(p => p.ready), [true, false, false]);
  assert.ok(h2.applyAction(1, { type: 'pick', items: ['shield'], ready: true }).ok);   // 다 레디 → 바로 시작
  assert.ok(h2.game); assert.equal(h2.game.itemsOn, true);
  assert.deepEqual(h2.game.players[0].items, ['gift', 'lock', 'sleep']);
  assert.equal(h2.game.players[1].items[0], 'shield'); assert.equal(h2.game.players[1].items.length, 3);
  assert.deepEqual(h2.game.players[2].items, []);
  assert.equal(h2.applyAction(0, { type: 'pick', items: [] }).ok, false);   // 게임 중엔 못 고름
  // 시간이 지나면 고른 만큼 + 무작위
  const { h: h3, timers: t3 } = mkHost(); h3.addHuman('A', 'host'); h3.addHuman('B', 'tb'); h3.setItems(2);
  h3.start(seeded); h3.applyAction(1, { type: 'pick', items: ['burden'] });
  t3.find(t => t.ms === DRAFT_MS).f();
  assert.ok(h3.game); assert.equal(h3.game.players[0].items.length, 2); assert.equal(h3.game.players[1].items[0], 'burden');
});

test('아이템 랜덤: 켜면 고르기 없이 바로 시작하고 사람마다 서로 다른 아이템을 무작위로 받는다', () => {
  const { h, sent, timers } = mkHost(); h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.addCpu('easy');
  const lobby = () => sent.filter(x => x.msg.t === 'lobby').at(-1).msg;
  assert.equal(lobby().itemsRandom, false);   // 기본은 각자 고르기
  h.setItems(3); h.setItemsRandom(true);
  assert.equal(lobby().itemsRandom, true);
  h.seats[0].picks = ['gift'];   // 고르다 만 것이 남아 있어도 섞이지 않는다
  h.seats[0].ready = true;
  assert.ok(h.start(seeded, false));
  assert.equal(h.draft, null); assert.ok(h.game); assert.equal(h.game.itemsOn, true);
  assert.ok(!timers.some(t => t.ms === DRAFT_MS));
  for (const i of [0, 1]) { const it = h.game.players[i].items; assert.equal(it.length, 3); assert.equal(new Set(it).size, 3); assert.ok(it.every(k => h.game.itemKeys.includes(k))); }
  assert.deepEqual(h.game.players[2].items, []);   // 컴퓨터는 없음
  h.setItemsRandom(false); assert.equal(h.itemsRandom, true);   // 게임 중엔 못 바꿈
  // 다음 판에도 이어지고, 방장이 새로고침해도 남는다
  h.game.phase = 'over'; assert.ok(h.rematch(seeded)); assert.ok(h.game); assert.equal(h.draft, null);
  const { h: h2 } = mkHost(); h2.restore(JSON.parse(JSON.stringify(h.serialize()))); assert.equal(h2.itemsRandom, true);
  const old = JSON.parse(JSON.stringify(h.serialize())); delete old.itemsRandom;
  const { h: h3 } = mkHost(); h3.restore(old); assert.equal(h3.itemsRandom, false);   // 옛 저장본
  // 아이템이 없음이면 체크해도 그냥 시작
  const { h: h4 } = mkHost(); h4.addHuman('A', 'host'); h4.addHuman('B', 'tb'); h4.setItemsRandom(true);
  assert.ok(h4.start(seeded)); assert.equal(h4.game.itemsOn, false);
});

test('아이템 랜덤: 고르다 만 것(시작 전에 상대가 나감)은 다음 시작에 남지 않는다', () => {
  const { h } = mkHost(); h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.setItems(1);
  h.start(seeded); h.applyAction(0, { type: 'pick', items: ['gift'] }); h.disconnect(1); h.finishDraft();
  assert.equal(h.game, null); assert.deepEqual(h.seats[0].picks, ['gift']);
  h.addHuman('B', 'tb'); h.setItemsRandom(true);
  const got = new Set();
  for (let i = 0; i < 30; i++) { h.seats[0].picks = ['gift']; h.start(Math.random); got.add(h.game.players[0].items[0]); h.game = null; }
  assert.ok(got.size > 1, '늘 고르다 만 아이템만 나오면 안 된다');
});

test('끼어들기 아이템: 차례 시작 5초 뒤부터, 시간 도둑은 남은 시간 절반, 언 타일은 못 내고, 강제 종료는 새 차례 타이머', () => {
  const { h, timers, sent } = mkHost();
  h.addHuman('A', 'host'); h.addHuman('B', 'tb'); h.setTurnLimit(60); h.setItems(3); h.start(seeded); h.finishDraft();
  const g = h.game;
  g.players[0].items = []; g.players[1].items = ['time', 'freeze', 'stop'];
  const r0 = h.applyAction(1, { type: 'item', item: 'time' });
  assert.equal(r0.ok, false); assert.ok(r0.error.includes('초 남음'));   // 첫 차례 룰렛 + 5초 전
  h.turnStartedAt = Date.now() - INTERRUPT_GRACE_MS;
  const before = h.deadline - Date.now();
  assert.ok(h.applyAction(1, { type: 'item', item: 'time' }).ok);
  assert.ok(Math.abs(timers.at(-1).ms - before / 2) < 50);
  assert.ok(Math.abs(sent.filter(x => x.msg.t === 'state' && x.seat === 0).at(-1).msg.view.remaining - before / 2) < 50);

  h.applyAction(0, { type: 'draw' }); h.applyAction(1, { type: 'draw' });
  h.turnStartedAt = 0;
  assert.ok(h.applyAction(1, { type: 'item', item: 'freeze' }).ok);
  const [ice] = g.frozen, warm = g.players[0].rack.find(t => !g.frozen.includes(t.id));
  assert.equal(h.applyAction(0, { type: 'move', ids: [ice], to: { kind: 'new' } }).ok, false);
  assert.ok(h.applyAction(0, { type: 'move', ids: [warm.id], to: { kind: 'new' } }).ok);
  assert.equal(sent.filter(x => x.msg.t === 'state' && x.seat === 0).at(-1).msg.view.frozen.length, 2);

  h.applyAction(0, { type: 'draw' }); h.applyAction(1, { type: 'draw' });
  h.turnStartedAt = 0;
  assert.ok(h.applyAction(1, { type: 'item', item: 'stop' }).ok);
  assert.equal(g.turn, 1); assert.ok(Math.abs(h.deadline - Date.now() - 60000) < 50);
  assert.ok(h.turnStartedAt > Date.now() - 50);
});

test('폰 제한시간: 폰(터치 기기) 사람 차례엔 따로 정한 시간, 안 정하면 PC와 같게, 방장이 기기를 바꿔 줄 수 있음', () => {
  const { h, timers, sent } = mkHost();
  h.addHuman('A', 'host', false); h.addHuman('B', 'tb', true);
  h.setTurnLimit(30); h.setTouchLimit(90);
  const lob = sent.filter(x => x.msg.t === 'lobby').at(-1).msg;
  assert.equal(lob.touchLimit, 90); assert.deepEqual(lob.players.map(p => p.touch), [false, true]);
  h.setTouchLimit(5); assert.equal(h.touchLimit, 0);   // 범위 밖은 제한 없음
  h.setTouchLimit(90);
  h.start(seeded);
  assert.equal(timers.at(-1).ms, 30000);
  h.applyAction(0, { type: 'draw' });
  assert.equal(timers.at(-1).ms, 90000);
  assert.ok(Math.abs(h.deadline - Date.now() - 90000) < 50);
  h.setTouch(1, false); assert.equal(h.seats[1].touch, true);   // 게임 중엔 못 바꿈

  const { h: h2 } = mkHost();
  h2.addHuman('A', 'host', false); h2.addHuman('B', 'tb', false);
  h2.setTouch(1, true); assert.equal(h2.seats[1].touch, true);
  h2.setTouch(0, true); h2.setTouch(0, false); assert.equal(h2.seats[0].touch, false);
  h2.setTurnLimit(60); h2.setTouchLimit(null);
  assert.equal(h2.limitFor(1), 60);   // 안 정하면 PC와 같게
  h2.setTurnLimit(0); h2.setTouchLimit(45); h2.setItems(3);
  assert.equal(h2.limitFor(0), 0); assert.equal(h2.limitFor(1), 45);
  h2.start(seeded); h2.finishDraft();
  assert.ok(h2.game.itemKeys.includes('time'));   // 폰만 제한이 있어도 시간 도둑이 나온다
  assert.equal(h2.deadline, null);   // PC(A) 차례는 제한 없음
});

test('제한시간: 30·60·120 말고도 10~600초를 직접 정할 수 있고, 범위 밖은 제한 없음', () => {
  const { h, sent } = mkHost(); h.addHuman('A', 'host');
  h.setTurnLimit(45); assert.equal(h.turnLimit, 45);
  assert.equal(sent.filter(x => x.msg.t === 'lobby').at(-1).msg.turnLimit, 45);
  h.setTurnLimit(30); assert.equal(h.turnLimit, 30);
  h.setTurnLimit(5); assert.equal(h.turnLimit, 0);
  h.setTurnLimit(9999); assert.equal(h.turnLimit, 0);
});

test('처음 받는 타일 수를 정하면 그만큼 나눠 주고, 목록에 없는 값은 14장', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb');
  h.setHandSize(20);
  assert.equal(sent.filter(x => x.msg.t === 'lobby').at(-1).msg.handSize, 20);
  assert.ok(h.start(seeded));
  assert.deepEqual(h.game.players.map(p => p.rack.length), [20, 20]);
  assert.equal(h.game.pool.length, 106 - 40);
  h.setHandSize(7);   // 게임 중엔 안 바뀜
  assert.equal(h.handSize, 20);
  const h2 = mkHost().h; h2.setHandSize(99); assert.equal(h2.handSize, 14);
});

test('이벤트 룰렛 간격: 1~50바퀴 아무 수나 받고 게임에 넘긴다', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb');
  h.setEvents(7);
  assert.equal(sent.filter(x => x.msg.t === 'lobby').at(-1).msg.events, 7);
  h.setEvents(1); assert.equal(h.events, 1);
  h.setEvents(13); assert.equal(h.events, 13);
  for (const bad of [51, 2.5, -3]) { h.setEvents(bad); assert.equal(h.events, 0); }   // 범위 밖이면 끔
  h.setEvents(10);
  assert.ok(h.start(seeded));
  assert.equal(h.game.eventsOn, true); assert.equal(h.game.eventEvery, 10);
  const v = sent.filter(x => x.msg.t === 'state' && x.seat === 0).at(-1).msg.view;
  assert.equal(v.eventEvery, 10); assert.equal(v.eventIn, 10);
  h.setEvents(3); assert.equal(h.events, 10);   // 게임 중엔 안 바뀜
});

test('사다리 고르기: 고르는 동안 다른 행동·차례 시계가 멈추고, 다 고르면 바로, 아니면 5초 뒤 남은 칸으로 탄다', () => {
  const { h, sent, timers } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.setTurnLimit(30);
  h.start(seeded);
  if (h.game.ladderPick) h.endLadder();
  const g = h.game, seat = g.turn, other = 1 - seat;
  const last = () => sent.filter(x => x.msg.t === 'state' && x.seat === other).at(-1).msg.view;
  startLadder(g, 'event'); h.afterChange(true);
  assert.equal(h.deadline, null);
  assert.ok(timers.some(t => t.ms === LADDER_MS));
  assert.equal(last().ladderPick.rungs, undefined);   // 가로줄은 다 고른 뒤에
  assert.equal(last().ladderPick.cols, LADDER_COLS); assert.ok(last().ladderLeft > 0);
  assert.equal(h.applyAction(seat, { type: 'draw' }).ok, false);
  assert.ok(h.applyAction(seat, { type: 'ladder', col: 2 }).ok);
  assert.equal(h.applyAction(other, { type: 'ladder', col: 2 }).ok, false);
  assert.ok(h.game.ladderPick);
  assert.ok(h.applyAction(other, { type: 'ladder', col: 5 }).ok);
  assert.equal(h.game.ladderPick, null);
  assert.deepEqual(last().event.ladder.starts, seat === 0 ? [2, 5] : [5, 2]);
  assert.ok(h.deadline);
  startLadder(g, 'event'); h.afterChange(true);
  timers.filter(t => t.ms === LADDER_MS).at(-1).f();
  assert.equal(h.game.ladderPick, null);
  assert.equal(new Set(last().event.ladder.starts).size, 2);
});

test('반사된 시간 도둑: 쓴 사람의 다음 차례는 제한시간이 절반', () => {
  const { h } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb'); h.setTurnLimit(30);
  h.start(seeded);
  if (h.game.ladderPick) h.endLadder();
  h.game.timeCut = true; h.armTimer();
  assert.ok(Math.abs(h.deadline - Date.now() - 15000) < 1000);
  h.game.timeCut = false; h.armTimer();
  assert.ok(Math.abs(h.deadline - Date.now() - 30000) < 1000);
});

test('채팅: 로비에서도 보내지고 모두에게 같은 목록이 가며, 빈 글·연타는 막는다', () => {
  const { h, sent } = mkHost();
  h.addHuman('A', 'ta'); h.addHuman('B', 'tb');
  assert.equal(h.applyAction(1, { type: 'chat', text: '  안녕   하세요 ' }).ok, true);
  const msgs = sent.filter(x => x.msg.t === 'chat');
  assert.deepEqual(msgs.map(x => x.seat).sort(), [0, 1]);
  assert.deepEqual(msgs[0].msg.items.map(i => [i.name, i.text]), [['B', '안녕 하세요']]);
  assert.equal(h.applyAction(1, { type: 'chat', text: '또' }).ok, false);   // 0.5초 안 연타
  assert.equal(h.applyAction(0, { type: 'chat', text: '   ' }).ok, false);
  assert.equal(h.applyAction(0, { type: 'chat', text: 'x'.repeat(200) }).ok, true);
  assert.equal(h.chatLog.at(-1).text.length, 80);
});
