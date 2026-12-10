// PeerJS를 메모리 내 가짜로 대체해 방장↔참가자 흐름을 검증
import { test } from 'node:test';
import assert from 'node:assert/strict';

const peers = new Map();
class FakeConn {
  constructor() { this.h = {}; this.open = false; this.peerSide = null; }
  on(ev, fn) { (this.h[ev] ||= []).push(fn); }
  emit(ev, ...a) { (this.h[ev] || []).forEach(f => f(...a)); }
  send(msg) { const m = JSON.parse(JSON.stringify(msg)); queueMicrotask(() => this.peerSide.emit('data', m)); }
  close() { if (!this.open) return; this.open = false; this.peerSide.open = false; const o = this.peerSide; queueMicrotask(() => { this.emit('close'); o.emit('close'); }); }
}
class FakePeer {
  constructor(id) {
    this.id = id || 'anon' + Math.random(); this.h = {}; this.disconnected = false;
    if (id && peers.has(id)) { queueMicrotask(() => this.emit('error', { type: 'unavailable-id' })); return; }
    peers.set(this.id, this); queueMicrotask(() => this.emit('open'));
  }
  on(ev, fn) { (this.h[ev] ||= []).push(fn); }
  emit(ev, ...a) { (this.h[ev] || []).forEach(f => f(...a)); }
  connect(id) {
    const a = new FakeConn(), b = new FakeConn(); a.peerSide = b; b.peerSide = a;
    queueMicrotask(() => { const host = peers.get(id); if (!host) { this.emit('error', { type: 'peer-unavailable' }); return; } a.open = b.open = true; host.emit('connection', b); a.emit('open'); });
    return a;
  }
  reconnect() { this.disconnected = false; }
  destroy() { if (peers.get(this.id) === this) peers.delete(this.id); }
}
globalThis.Peer = FakePeer;
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {} };
const tick = (n = 20) => new Promise(r => { let i = 0; const f = () => (++i >= n ? r() : queueMicrotask(f)); f(); });

const { HostSession, ClientSession } = await import('../js/net.js');
const { ladderWalk } = await import('../js/game.js');
// 순서 정하기가 사다리로 나오면 고르는 동안 행동이 막혀서 바로 넘긴다.
// 사다리는 1번을 받는 사람이 먼저 하므로, 방장에게 1번 칸을 골라 줘서 늘 방장(자리 0)부터 시작하게 한다(안 그러면 약 5번에 1번 테스트가 깨지고 멈춤)
const startNow = host => {
  host.start();
  const L = host.host.game.ladderPick;
  if (!L) return;
  const prizeAt = c => L.prizes[ladderWalk(L, c).at(-1)];
  const cols = [...Array(L.cols).keys()].sort((a, b) => prizeAt(a) - prizeAt(b));
  L.picks = L.picks.map((_, i) => cols[i]);
  host.host.endLadder();
};

function mkClient(code, name, token) {
  const c = { views: [], lobbies: [], errors: [], seat: -1 };
  c.s = new ClientSession({ code, name, token, onLobby: l => c.lobbies.push(l), onState: v => c.views.push(v), onError: e => c.errors.push(e), onJoined: j => { c.seat = j.seat; } });
  return c;
}

test('로비에서 한 명 나간 뒤 들어온 4번째도 제자리에서 행동이 먹는다', async () => {
  const h = { views: [], errors: [] };
  const host = new HostSession({ name: '방장', onLobby() {}, onState: v => h.views.push(v), onError: e => h.errors.push(e) });
  await tick();
  const code = host.code;
  const a = mkClient(code, 'A', 'ta'), b = mkClient(code, 'B', 'tb');
  await tick(60);
  assert.equal(a.seat, 1); assert.equal(b.seat, 2);
  a.s.destroy(); a.s.conn.close(); await tick(60);          // A 퇴장 → B가 자리 1로 당겨짐
  assert.equal(host.host.seats.length, 2);
  const c = mkClient(code, 'C', 'tc'), d = mkClient(code, 'D', 'td');
  await tick(60);
  assert.equal(host.host.seats.map(s => s.name).join(','), '방장,B,C,D');
  host.setTurnLimit(0); startNow(host); await tick(60);
  // 각자 받은 view.seat 이 실제 자리와 같아야 함
  assert.equal(b.views.at(-1).seat, 1); assert.equal(c.views.at(-1).seat, 2); assert.equal(d.views.at(-1).seat, 3);
  // 차례대로 뽑기: 방장 → B → C → D
  host.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 1);
  b.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 2, 'B의 뽑기가 자리 1로 처리돼야 함');
  c.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 3);
  d.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 0);
  assert.deepEqual([b, c, d].map(x => x.errors.length), [0, 0, 0]);
  [b, c, d].forEach(x => x.s.destroy()); host.destroy();
});

test('폰(터치 기기)으로 들어오면 방장 쪽 자리에 폰으로 표시된다', async () => {
  const host = new HostSession({ name: '방장', touch: false, onLobby() {}, onState() {}, onError() {} });
  await tick();
  const p = { seat: -1 };
  p.s = new ClientSession({ code: host.code, name: '폰', token: 'tp', touch: true, onLobby() {}, onState() {}, onError() {}, onJoined: j => { p.seat = j.seat; } });
  const c = mkClient(host.code, 'PC', 'tc');
  await tick(60);
  assert.deepEqual(host.host.seats.map(x => !!x.touch), [false, true, false]);
  assert.deepEqual(host.host.lobbyState().players.map(x => x.touch), [false, true, false]);
  p.s.destroy(); c.s.destroy(); host.destroy();
});

test('연결이 끊기면 같은 토큰으로 자동 재접속해 자리를 되찾고 행동이 다시 먹는다', async () => {
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const a = mkClient(host.code, 'A', 'ta');
  await tick(60);
  host.setTurnLimit(0); startNow(host); await tick(40);
  host.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 1);
  // 끊김
  a.s.conn.close(); await tick(40);
  assert.equal(host.host.game.players[1].connected, false);
  // 재접속 타이머 대신 즉시
  a.s.reconnectNow(); await tick(80);
  assert.equal(host.host.game.players[1].connected, true);
  a.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 0);
  a.s.destroy(); host.destroy();
});

test('온라인: 추천대로 내기와 같은 순서의 move 묶음이 방장에서 정상 처리된다', async () => {
  const { planCpuTurn } = await import('../js/cpu.js');
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const a = mkClient(host.code, 'A', 'ta'); await tick(60);
  host.addCpu(); host.setTurnLimit(0); startNow(host); await tick(40);
  // 방장 차례: 손패를 30점짜리로 교체
  const g = host.host.game; const p = g.players[0];
  const mk = (c, n, id) => ({ id, color: c, num: n, joker: false });
  p.rack = [mk('red', 10, 901), mk('blue', 10, 902), mk('black', 10, 903), mk('red', 1, 904)]; g.snapshot.rack = p.rack.slice();
  const plan = planCpuTurn({ table: g.table, rack: p.rack, hasMelded: false });
  assert.equal(plan.action, 'play');
  host.dispatch({ type: 'move', ids: [901, 902, 903], to: { kind: 'new' } });
  const r = host.dispatch({ type: 'end' });
  assert.ok(r.ok); assert.equal(g.players[0].hasMelded, true);
  a.s.destroy(); host.destroy();
});

test('방장 저장본: 게임 중엔 localStorage에 남고, 복구하면 같은 코드로 참가자가 돌아온다', async () => {
  const store = new Map();
  const storage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const { loadHostSave } = await import('../js/net.js');
  const host = new HostSession({ name: '방장', storage, onLobby() {}, onState() {}, onError() {} });
  await tick();
  const c = mkClient(host.code, 'B', 'tokB'); await tick();
  host.addCpu(); host.setTurnLimit(0); startNow(host); await tick();
  const save = loadHostSave(storage);
  assert.ok(save && save.code === host.code && save.state.game.phase === 'playing');
  // 방장이 새로고침: 옛 peer 사라짐(저장본은 남아야 함)
  host.peer.destroy(); host.destroyed = true;
  assert.ok(loadHostSave(storage));
  const views = [];
  const host2 = new HostSession({ name: '방장', storage, restore: save, onLobby() {}, onState: v => views.push(v), onError() {} });
  await tick();
  assert.equal(host2.code, host.code);
  assert.equal(host2.host.seats[1].connected, false);
  // 참가자 재접속(같은 토큰) → 자리 1 복구, 상태 수신
  c.s.reconnectNow(); await tick(40);
  assert.equal(c.seat, 1);
  assert.equal(host2.host.seats[1].connected, true);
  assert.ok(c.views.at(-1).rack.length === 14);
  host2.destroy(); c.s.destroy();
  assert.equal(loadHostSave(storage), null);
});

test('게임 중: 새 닉네임은 거절, 같은 닉네임은 다른 기기에서도 원래 자리로 들어오고 옛 연결은 끝난다', async () => {
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const b = mkClient(host.code, 'B', 'tokB'); const bClosed = []; b.s.onClosed = m => bClosed.push(m);
  await tick();
  host.setTurnLimit(0); startNow(host); await tick();
  const c = mkClient(host.code, 'C', 'tokC'); const cClosed = []; c.s.onClosed = m => cClosed.push(m);
  await tick(40);
  assert.equal(c.seat, -1); assert.equal(cClosed.length, 1); assert.ok(c.s.destroyed);
  const rack = b.views.at(-1).rack.map(t => t.id);
  const b2 = mkClient(host.code, 'B', 'tokB2'); await tick(40);
  assert.equal(b2.seat, 1); assert.deepEqual(b2.views.at(-1).rack.map(t => t.id), rack);
  assert.equal(bClosed.length, 1); assert.ok(b.s.destroyed);
  host.dispatch({ type: 'draw' }); await tick(40);
  b2.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(host.host.game.turn, 0, '새 기기의 행동이 자리 1로 처리돼야 함');
  host.destroy(); b2.s.destroy();
});

test('방장은 지난번 코드로 열고, 그 코드가 아직 서버에 남아 있으면 잠시 뒤 다시 시도해 같은 코드를 쓴다', async () => {
  const a = new HostSession({ name: '방장', code: 'FIXD1', onLobby() {}, onState() {}, onError() {} });
  await tick();
  assert.equal(a.code, 'FIXD1');
  const ready = [];
  const b = new HostSession({ name: '방장', code: 'FIXD1', onLobby() {}, onState() {}, onError() {}, onReady: c => ready.push(c) });
  await tick();
  assert.deepEqual(ready, []);
  a.destroy(); await new Promise(r => setTimeout(r, 2200));
  assert.deepEqual(ready, ['FIXD1']); assert.equal(b.code, 'FIXD1');
  b.destroy();
});

test('방장이 나가면 참가자에게 방이 닫혔다고 알리고, 그 코드로는 새로 못 들어온다', async () => {
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const closed = [];
  const b = mkClient(host.code, 'B', 'tokB');
  b.s.onClosed = m => closed.push(m);
  await tick(40);
  assert.equal(b.seat, 1);
  host.destroy(); await tick(40);
  assert.equal(closed.length, 1); assert.ok(b.s.destroyed);
  await new Promise(r => setTimeout(r, 450));   // 방장 peer가 실제로 사라진 뒤
  const late = []; const c = mkClient(host.code, 'C', 'tokC'); c.s.onClosed = m => late.push(m);
  await tick(40); c.s.reconnectNow(); await tick(40);
  assert.equal(late.length, 1); assert.ok(c.s.destroyed);
});

test('채팅이 방장↔참가자 사이에 오가고, 늦게 들어온 사람도 지난 대화를 받는다', async () => {
  const hostChats = [];
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onChat: i => hostChats.push(i), onError() {} });
  await tick();
  const b = mkClient(host.code, 'B', 'tokB'); const bChats = []; b.s.onChat = i => bChats.push(i);
  await tick(40);
  host.dispatch({ type: 'chat', text: '하이' }); await tick(20);
  b.s.dispatch({ type: 'chat', text: '반가워' }); await tick(40);
  assert.deepEqual(hostChats.at(-1).map(i => i.text), ['하이', '반가워']);
  assert.deepEqual(bChats.at(-1).map(i => i.text), ['하이', '반가워']);
  const c = mkClient(host.code, 'C', 'tokC'); const cChats = []; c.s.onChat = i => cChats.push(i);
  await tick(40);
  assert.deepEqual(cChats.at(-1).map(i => i.name), ['방장', 'B']);
  b.s.destroy(); c.s.destroy(); host.destroy();
});

// 날것의 연결: 정해진 앱 대신 아무 메시지나 보내는 참가자
function rawConn(code) {
  const p = new FakePeer(); const got = [];
  const conn = p.connect('rummikub-ko-' + code);
  conn.on('data', m => got.push(m));
  return { conn, got, send: m => conn.send(m) };
}

test('보안: 토큰 host로 들어와도 방장 자리를 못 가져가고, 한 연결로 자리 여러 개를 못 잡는다', async () => {
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const x = rawConn(host.code); await tick();
  x.send({ t: 'join', name: '침입', token: 'host' }); await tick(40);
  const joined = x.got.find(m => m.t === 'joined');
  assert.equal(joined.seat, 1);
  assert.notEqual(joined.token, 'host');
  assert.equal(host.host.seats[0].token, 'host');
  x.send({ t: 'join', name: '둘째', token: 'other' }); await tick(40);
  x.send({ t: 'join', name: '셋째', token: 'third' }); await tick(40);
  assert.equal(host.host.seats.length, 2, '연결 하나에 자리 하나');
  host.destroy();
});

test('보안: 남의 손패가 화면 데이터(newIds·frozen)로 새지 않고, 망가진 행동은 방장을 멈추지 않는다', async () => {
  const host = new HostSession({ name: '방장', onLobby() {}, onState() {}, onError() {} });
  await tick();
  const b = mkClient(host.code, 'B', 'tb');
  await tick(60);
  host.setTurnLimit(0); startNow(host); await tick(60);
  const g = host.host.game;
  assert.equal(g.turn, 0);
  const hostRack = new Set(g.players[0].rack.map(t => t.id));
  const v = b.views.at(-1);
  assert.equal(v.newIds.filter(id => hostRack.has(id)).length, 0, '방장 손패 id가 B에게 가면 안 됨');
  assert.deepEqual(v.frozen, []);
  // 방장이 한 묶음을 내면 그 타일만 newIds에 들어간다
  const [t1, t2, t3] = g.players[0].rack;
  host.dispatch({ type: 'move', ids: [t1.id, t2.id, t3.id], to: { kind: 'new' } }); await tick(40);
  assert.deepEqual([...b.views.at(-1).newIds].sort(), [t1.id, t2.id, t3.id].sort());
  host.dispatch({ type: 'reset' }); host.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(g.turn, 1);
  const before = g.players[1].rack.length + g.table.flat().length + g.pool.length;
  for (const action of [undefined, null, 'x', {}, { type: 'move', ids: [g.players[1].rack[0].id], to: { kind: 'weird' } }, { type: 'move', ids: [g.players[1].rack[0].id], to: { kind: 'set', index: 0.5 } }])
    b.s.conn.send({ t: 'action', action });
  await tick(60);
  assert.equal(g.players[1].rack.length + g.table.flat().length + g.pool.length, before, '타일 수가 그대로여야 함');
  b.s.dispatch({ type: 'draw' }); await tick(40);
  assert.equal(g.turn, 0, '그 뒤에도 정상 행동은 먹는다');
  b.s.destroy(); host.destroy();
});

test('둘이 한 판으로 같이 넘어가기: 방장이 넘기면 참가자에게 새 코드가 가고 방 저장본은 남지 않는다', async () => {
  const m = new Map(); const storage = { getItem: k => m.get(k) ?? null, setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k) };
  const host = new HostSession({ name: '방장', storage, onLobby() {}, onState() {}, onError() {} });
  await tick();
  const gotos = [];
  const a = mkClient(host.code, 'A', 'ta'); a.s.onGoto = msg => gotos.push(msg);
  await tick(60);
  host.handoff('duo', 'QWERT'); await tick();
  assert.deepEqual(gotos.map(g => [g.t, g.app, g.code]), [['goto', 'duo', 'QWERT']]);
  assert.equal(host.destroyed, true);
  assert.equal(storage.getItem('rummi-host-save'), null);
  a.s.destroy();
});

test('넘어온 참가자는 방장이 늦게 열려도 몇 번 더 찾아 들어간다', async () => {
  const code = 'LATE3';
  const c = { lobbies: [], closed: null };
  c.s = new ClientSession({ code, name: 'B', tries: 8, onLobby: l => c.lobbies.push(l), onState() {}, onError() {}, onClosed: msg => { c.closed = msg; } });
  c.s.scheduleReconnect = function () { if (this.destroyed || this.reconnectTimer) return; this.reconnectTimer = setTimeout(() => { this.reconnectTimer = null; this.reconnectNow(); }, 5); };
  await tick(20);
  await new Promise(r => setTimeout(r, 12));
  assert.equal(c.closed, null, '두 번 못 찾아도 아직 포기하지 않는다');
  const host = new HostSession({ name: '방장', code, onLobby() {}, onState() {}, onError() {} });
  assert.equal(host.code, code);
  for (let i = 0; i < 20 && !c.lobbies.length; i++) await new Promise(r => setTimeout(r, 10));
  assert.equal(c.closed, null);
  assert.deepEqual(c.lobbies.at(-1).players.map(p => p.name), ['방장', 'B']);
  c.s.destroy(); host.destroy();
});

test('방장이 그만하기(destroy)하면 참가자 연결이 끊겨도 방장 화면을 다시 그리거나 저장본을 다시 쓰지 않는다', async () => {
  const store = new Map();
  const storage = { getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => store.set(k, v), removeItem: k => store.delete(k) };
  const { loadHostSave } = await import('../js/net.js');
  let calls = 0;
  const host = new HostSession({ name: '방장', storage, onLobby() { calls++; }, onState() { calls++; }, onError() {} });
  await tick();
  const c = mkClient(host.code, 'B', 'tokB'); await tick();
  host.setTurnLimit(0); startNow(host); await tick();
  assert.ok(loadHostSave(storage));
  const before = calls;
  host.destroy(); await tick(40);
  for (const conn of host.conns.values()) conn.close();   // 참가자가 닫혀 나가며 방장 쪽에 'close'가 온다
  await tick(40);
  assert.equal(calls, before, '나간 뒤 방장 화면이 다시 그려지면 그만하기를 두 번 눌러야 한다');
  assert.equal(loadHostSave(storage), null, '나간 뒤 저장본이 되살아나면 홈에 이어하기가 남는다');
  c.s.destroy();
});
