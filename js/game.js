// 게임 상태 머신. DOM 몰라도 되는 순수 로직.
import { createTiles, shuffle, validateTurn, rackPenalty, HAND_SIZE, COLORS } from './rules.js';
import { planCpuTurn } from './cpu.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
const TOTAL_TILES = 106;
const MIN_POOL = 10;   // 나눠 주고도 뽑을 타일은 남게
/** 인원수에 맞춰 실제로 나눠 줄 수 있는 최대 장수(4명 24장, 3명 32장, 2명 48장) */
export function maxHandSize(players) { return Math.floor((TOTAL_TILES - MIN_POOL) / players); }

// ---------- 아이템·이벤트(방장이 켜는 재미 모드) ----------
export const ITEMS = {
  peek: { icon: '👀', name: '엿보기', desc: '상대 타일을 5초 동안 봐요' },
  swap: { icon: '🔄', name: '맞바꾸기', desc: '내 타일 1장을 주고 상대 타일 1장(무작위)을 받아요' },
  joker: { icon: '🃏', name: '조커 뺏기', desc: '상대 조커를 가져와요. 없으면 내가 2장 먹어요' },
  change: { icon: '🎨', name: '숫자·색 바꾸기', desc: '내 타일 1장을 원하는 타일로 바꿔요(더미에 남아 있을 때만)' },
};
const ITEM_KEYS = Object.keys(ITEMS);
export const MAX_ITEMS = ITEM_KEYS.length;   // 서로 다른 것만 가지니 종류 수가 곧 최대
/** 이미 가진 것과 겹치지 않는 아이템 하나(가진 게 MAX_ITEMS보다 적을 때만 부른다) */
const randItem = (rng, have = []) => { const left = ITEM_KEYS.filter(k => !have.includes(k)); return left[Math.floor(rng() * left.length)]; };
const startItems = (rng, count) => { const got = []; while (got.length < count) got.push(randItem(rng, got)); return got; };

export const EVENTS = {
  draw1: { icon: '🃏', name: '다 같이 1장', desc: '모두 한 장씩 뽑았어요' },
  free: { icon: '🔓', name: '자유 바퀴', desc: '이번 바퀴엔 30점 조건 없이 내고 바닥도 고칠 수 있어요' },
  draw2: { icon: '💸', name: '뽑기 2배', desc: '이번 바퀴에 못 내서 뽑으면 2장이에요' },
  pass1: { icon: '🔁', name: '한 장씩 넘기기', desc: '모두 무작위 한 장을 다음 사람에게 넘겼어요' },
  ice: { icon: '🧊', name: '얼음 바퀴', desc: '이번 바퀴엔 바닥 묶음을 다시 짤 수 없어요(새로 내기·붙이기만)' },
  lightning: { icon: '⚡', name: '번개 바퀴', desc: '이번 바퀴는 한 차례 30초예요' },
  gift: { icon: '🎁', name: '아이템 선물', desc: '모두 아이템을 하나씩 받았어요' },
  peace: { icon: '😇', name: '평화', desc: '아무 일도 없어요' },
};
export const EVENT_GAPS = [3, 5, 7, 10];   // 방장이 고르는 이벤트 간격(몇 바퀴마다)
export const EVENT_EVERY = 5;
/** 이번 판에 나올 수 있는 이벤트(아이템이 꺼져 있으면 선물 빼기, 제한시간 없는 같은 기기 모드면 번개 빼기) */
export function eventKinds({ items = false, timer = true } = {}) {
  return Object.keys(EVENTS).filter(k => (k !== 'gift' || items) && (k !== 'lightning' || timer));
}
const eventIs = (g, kind) => !!(g.event && g.event.kind === kind);

export function createGame(playerDefs, rng = Math.random, opts = {}) {
  if (playerDefs.length < MIN_PLAYERS || playerDefs.length > MAX_PLAYERS) {
    throw new Error(`플레이어는 ${MIN_PLAYERS}~${MAX_PLAYERS}명이어야 합니다.`);
  }
  const pool = shuffle(createTiles(), rng);
  const players = playerDefs.map((d, i) => ({
    id: i,
    name: d.name || `플레이어 ${i + 1}`,
    type: d.type === 'cpu' ? 'cpu' : 'human',
    level: d.level === 'hard' ? 'hard' : 'normal',   // 컴퓨터 난이도
    wins: d.wins || 0,                                // 누적 승수
    items: opts.items && d.type !== 'cpu' ? startItems(rng, opts.itemCount || 2) : [],   // 컴퓨터는 아이템을 안 쓴다
    rack: pool.splice(0, Math.min(opts.handSize || HAND_SIZE, maxHandSize(playerDefs.length))),
    hasMelded: false,
    score: 0,
    total: d.total || 0,   // 이전 판까지 누적 점수
  }));
  const g = {
    players, pool, table: [], turn: opts.first || 0,   // 먼저 할 사람(화면에선 룰렛으로 보여 준다)
    phase: 'playing', // playing | over
    winner: null,
    log: [],
    snapshot: null,
    history: [],
    round: opts.round || 1,
    turnNo: 0,
    itemsOn: !!opts.items,
    eventsOn: !!opts.events,
    eventEvery: opts.eventEvery || EVENT_EVERY,
    eventKinds: opts.eventKinds || eventKinds({ items: !!opts.items }),
    event: null,     // { id, kind, from, until, notes }
    seq: 0,          // 아이템·이벤트 알림 번호
  };
  beginTurn(g);
  return g;
}

export function current(g) { return g.players[g.turn]; }

function beginTurn(g) {
  const p = current(g);
  g.snapshot = { table: g.table.map(s => s.slice()), rack: p.rack.slice() };
  g.history = [];
  g.itemUsed = false;
}

/** 턴 시작 상태로 되돌리기 */
export function resetTurn(g) {
  const p = current(g);
  g.table = g.snapshot.table.map(s => s.slice());
  p.rack = g.snapshot.rack.slice();
  g.history = [];
}

/** 직전 한 수만 되돌리기(이번 차례 안에서). 되돌릴 게 없으면 false */
export function undoMove(g) {
  if (!g.history || g.history.length === 0) return false;
  const h = g.history.pop();
  g.table = h.table; current(g).rack = h.rack;
  return true;
}

/** 같은 색 숫자 묶음에 빈 번호가 생겼으면 이어지는 숫자끼리 나눈 조각들(3 4 5 8 9 10 → 3 4 5 / 8 9 10), 아니면 null */
export function splitAtGaps(tiles) {
  if (tiles.length < 2 || tiles.some(t => t.joker) || new Set(tiles.map(t => t.color)).size !== 1) return null;
  const sorted = tiles.slice().sort((a, b) => a.num - b.num);
  if (new Set(sorted.map(t => t.num)).size !== sorted.length) return null;
  const parts = [[sorted[0]]];
  for (const t of sorted.slice(1)) { const last = parts[parts.length - 1]; if (t.num === last[last.length - 1].num + 1) last.push(t); else parts.push([t]); }
  return parts.length > 1 ? parts : null;
}

/** 타일 이동: from/to = {kind:'rack'} | {kind:'set', index} | {kind:'new'}
 *  opts.splitGaps: 바닥 묶음 중간에서 뺀 자리가 비면 남은 타일을 나눈다(사람 조작만. 한 수 취소 한 번에 같이 되돌아감) */
export function moveTiles(g, tileIds, to, opts = {}) {
  const p = current(g);
  (g.history ||= []).push({ table: g.table.map(s => s.slice()), rack: p.rack.slice() });
  if (g.history.length > 60) g.history.shift();
  const ids = new Set(tileIds);
  const moving = [];
  p.rack = p.rack.filter(t => (ids.has(t.id) ? (moving.push(t), false) : true));
  const touched = [];
  g.table = g.table.map(s => { const rest = s.filter(t => (ids.has(t.id) ? (moving.push(t), false) : true)); if (rest.length !== s.length) touched.push(rest); return rest; });
  if (to.kind === 'rack') p.rack.push(...moving);
  else if (to.kind === 'new') g.table.push(moving);
  else g.table[to.index].push(...moving);
  if (opts.splitGaps) {
    const parts = new Map();
    for (const rest of touched) { if (to.kind === 'set' && g.table[to.index] === rest) continue; const sp = splitAtGaps(rest); if (sp) parts.set(rest, sp); }
    if (parts.size) g.table = g.table.flatMap(s => parts.get(s) || [s]);
  }
  g.table = g.table.filter(s => s.length > 0);
}

/** 현재 턴 검증 결과 (끝내기 전 미리보기용) */
export function checkTurn(g) {
  const p = current(g);
  const r = validateTurn({
    tableBefore: g.snapshot.table, tableAfter: g.table,
    rackBefore: g.snapshot.rack, rackAfter: p.rack, hasMelded: p.hasMelded || eventIs(g, 'free'),
  });
  if (r.ok && eventIs(g, 'ice')) {
    const rackIds = new Set(p.rack.map(t => t.id));
    const placedIds = new Set(g.snapshot.rack.filter(t => !rackIds.has(t.id)).map(t => t.id));
    if (rearrangedSetKeys(g.snapshot.table, g.table, placedIds).length) return { ok: false, reason: '🧊 얼음 바퀴: 이번 바퀴엔 바닥 묶음을 다시 짤 수 없어요. 새로 내거나 붙이기만 돼요.', placed: r.placed };
  }
  return r;
}

/** 턴 종료 시도. 반환 { ok, reason } */
export function endTurn(g) {
  const p = current(g);
  const r = checkTurn(g);
  if (!r.ok) return r;
  const placedIds = new Set(g.snapshot.rack.filter(t => !p.rack.includes(t)).map(t => t.id));
  const placed = g.table.flat().filter(t => placedIds.has(t.id));
  const names = placed.map(tileLabel).join(', ');
  const changedSets = rearrangedSetKeys(g.snapshot.table, g.table, placedIds);
  g.lastTurn = { seat: p.id, name: p.name, placed, meldValue: p.hasMelded ? null : r.meldValue, rearranged: changedSets.length > 0, changedSets, turnNo: ++g.turnNo };
  if (!p.hasMelded && r.meldValue == null) { p.hasMelded = true; g.log.push(`${p.name} 자유 바퀴에 처음 냄: ${names}`); }
  else if (!p.hasMelded) { p.hasMelded = true; g.log.push(`${p.name} 처음 30점 내기 성공 (${r.meldValue}점): ${names}`); }
  else g.log.push(`${p.name} 냄: ${names}`);
  if (p.rack.length === 0) return finish(g, p);
  advance(g);
  return { ok: true };
}

/** 뽑기(=패스). 턴 중 변경은 되돌린다. */
export function drawTile(g) {
  const p = current(g);
  resetTurn(g);
  g.lastTurn = { seat: p.id, name: p.name, placed: [], drew: g.pool.length > 0, turnNo: ++g.turnNo };
  const n = Math.min(eventIs(g, 'draw2') ? 2 : 1, g.pool.length);
  if (n > 0) { p.rack.push(...g.pool.splice(0, n)); g.log.push(`${p.name} ${n}장 뽑음`); }
  else g.log.push(`${p.name} 넘김 (남은 타일 없음)`);
  if (g.pool.length === 0 && g.players.every(x => x._passedEmpty)) return finishByPenalty(g);
  if (g.pool.length === 0) p._passedEmpty = true;
  advance(g);
  return { ok: true };
}

const COLOR_KO = { red: '빨강', blue: '파랑', black: '검정', orange: '주황' };
export function tileLabel(t) { return t.joker ? '조커' : `${COLOR_KO[t.color]} ${t.num}`; }
/** 다시 짠(새 타일만 더한 게 아닌) 묶음들의 키 목록 */
function rearrangedSetKeys(before, after, placedIds) {
  const key = s => s.map(t => t.id).sort().join(',');
  const beforeKeys = new Set(before.map(key));
  return after.filter(s => { const rest = s.filter(t => !placedIds.has(t.id)); return rest.length > 0 && !beforeKeys.has(key(rest)) && !beforeKeys.has(key(s)); }).map(key);
}
function advance(g) {
  g.turn = (g.turn + 1) % g.players.length;
  if (g.eventsOn) rollEvent(g);
  beginTurn(g);
}

/** eventEvery 바퀴마다 이번 한 바퀴의 이벤트를 정한다(바퀴가 끝나면 사라짐) */
function rollEvent(g, rng = Math.random) {
  const n = g.players.length;
  if (g.event && g.turnNo >= g.event.until) g.event = null;
  if (g.turnNo === 0 || g.turnNo % (g.eventEvery * n) !== 0 || !g.eventKinds.length) return;
  const kind = g.eventKinds[Math.floor(rng() * g.eventKinds.length)];
  g.event = { id: ++g.seq, kind, from: g.turnNo, until: g.turnNo + n, notes: {} };
  if (kind === 'draw1') g.players.forEach(pl => { if (g.pool.length) pl.rack.push(g.pool.shift()); });
  if (kind === 'gift') g.players.forEach(pl => { if (pl.type !== 'cpu' && pl.items.length < MAX_ITEMS) pl.items.push(randItem(rng, pl.items)); });
  if (kind === 'pass1') {
    const picks = g.players.map(pl => pl.rack[Math.floor(rng() * pl.rack.length)]);
    g.players.forEach((pl, i) => { pl.rack = pl.rack.filter(t => t !== picks[i]); });
    g.players.forEach((pl, i) => {
      const from = (i - 1 + n) % n, got = picks[from];
      pl.rack.push(got);
      g.event.notes[i] = `${tileLabel(picks[i])}을(를) 넘기고 ${tileLabel(got)}을(를) 받았어요.`;
    });
  }
  const e = EVENTS[kind];
  g.log.push(`이벤트 ${e.icon} ${e.name}: ${e.desc}`);
}

/** 다음 이벤트 룰렛까지 남은 바퀴(지금 바퀴 포함) */
export function lapsToEvent(g) { const n = g.players.length, period = g.eventEvery * n; return Math.ceil((period - g.turnNo % period) / n); }

// 지금 차례인 사람의 손이 바뀌면 차례 시작 기록도 같이 고쳐야 검증·처음대로가 맞는다
function rackOut(g, pl, tile) { pl.rack = pl.rack.filter(t => t.id !== tile.id); if (pl === current(g)) g.snapshot.rack = g.snapshot.rack.filter(t => t.id !== tile.id); }
function rackIn(g, pl, tile) { pl.rack.push(tile); if (pl === current(g)) g.snapshot.rack.push(tile); }

/** 아이템 사용. params: { target(자리), give(내 타일 id), color, num } */
export function useItem(g, seat, key, params = {}, rng = Math.random) {
  const p = g.players[seat];
  if (!g.itemsOn || g.phase !== 'playing' || !p) return { ok: false, error: '아이템을 쓸 수 없어요.' };
  if (g.turn !== seat) return { ok: false, error: '아이템은 내 차례에만 쓸 수 있어요.' };
  if (g.itemUsed) return { ok: false, error: '아이템은 한 차례에 하나만 쓸 수 있어요.' };
  const idx = p.items.indexOf(key);
  if (idx < 0) return { ok: false, error: '그 아이템이 없어요.' };
  const it = ITEMS[key];
  const others = g.players.filter(x => x !== p);
  const target = params.target != null ? g.players[params.target] : others.length === 1 ? others[0] : null;
  if (key !== 'change' && (!target || target === p)) return { ok: false, error: '누구에게 쓸지 골라 주세요.' };
  const give = params.give != null ? p.rack.find(t => t.id === params.give) : null;
  const notes = {};
  let text;
  if (key === 'peek') {
    g.peek = { id: ++g.seq, seat, name: target.name, tiles: target.rack.map(t => ({ ...t })) };
    text = `${p.name}: ${it.icon} ${target.name} 타일 엿보기`;
  } else if (key === 'swap') {
    if (!give) return { ok: false, error: '줄 타일 1장을 먼저 골라 주세요.' };
    if (!target.rack.length) return { ok: false, error: '상대에게 타일이 없어요.' };
    const got = target.rack[Math.floor(rng() * target.rack.length)];
    rackOut(g, p, give); rackIn(g, target, give); rackOut(g, target, got); rackIn(g, p, got);
    notes[seat] = `${tileLabel(give)}을(를) 주고 ${tileLabel(got)}을(를) 받았어요.`;
    notes[target.id] = `${tileLabel(got)}을(를) 주고 ${tileLabel(give)}을(를) 받았어요.`;
    text = `${p.name}: ${it.icon} ${target.name}와 1장 맞바꾸기`;
  } else if (key === 'joker') {
    const jk = target.rack.find(t => t.joker);
    if (jk) { rackOut(g, target, jk); rackIn(g, p, jk); notes[target.id] = '조커를 뺏겼어요.'; text = `${p.name}: ${it.icon} ${target.name}의 조커를 뺏었어요!`; }
    else {
      const n = Math.min(2, g.pool.length);
      for (let i = 0; i < n; i++) rackIn(g, p, g.pool.shift());
      text = `${p.name}: ${it.icon} 조커 뺏기 실패, ${target.name}에게 조커가 없어 ${n}장 먹음`;
    }
  } else if (key === 'change') {
    if (!give || give.joker) return { ok: false, error: '바꿀 내 타일 1장을 먼저 골라 주세요(조커 제외).' };
    const num = Number(params.num);
    if (!COLORS.includes(params.color) || !(num >= 1 && num <= 13)) return { ok: false, error: '바꿀 숫자·색을 골라 주세요.' };
    if (give.color === params.color && give.num === num) return { ok: false, error: '지금 타일과 같아요.' };
    // 개수가 안 틀어지게 더미에 남은 같은 타일과 맞바꾼다. 없으면 이번 차례 사용 기회만 쓰고 아이템은 남긴다(여러 번 찔러 보며 상대 손 알아내기 방지)
    const pi = g.pool.findIndex(t => !t.joker && t.color === params.color && t.num === num);
    if (pi < 0) { g.itemUsed = true; return { ok: false, error: `${tileLabel({ color: params.color, num })}은(는) 더미에 없어요. 아이템은 남겨 둘 테니 다음 차례에 다시 써 보세요.` }; }
    const [want] = g.pool.splice(pi, 1);
    g.pool.splice(Math.floor(rng() * (g.pool.length + 1)), 0, give);
    rackOut(g, p, give); rackIn(g, p, want);
    notes[seat] = `${tileLabel(give)} → ${tileLabel(want)}로 바꿨어요.`;
    text = `${p.name}: ${it.icon} 타일 1장 바꾸기`;
  } else return { ok: false, error: '알 수 없는 아이템' };
  p.items.splice(idx, 1);
  g.itemUsed = true;
  g.history = [];   // 손이 바뀌어서 한 수 취소로 아이템 전 상태로 돌아가면 타일이 복제된다
  g.itemEvent = { id: ++g.seq, seat, text, notes };
  g.log.push(text);
  return { ok: true };
}

function finish(g, winner) {
  g.phase = 'over'; g.winner = winner.id;
  let total = 0;
  for (const p of g.players) if (p !== winner) { const pen = rackPenalty(p.rack); p.score = -pen; total += pen; }
  winner.score = total;
  winner.wins = (winner.wins || 0) + 1;
  g.players.forEach(p => { p.total += p.score; });
  g.log.push(`${winner.name} 승리!`);
  return { ok: true, over: true };
}

function finishByPenalty(g) {
  // 더미가 비고 모두 연속 패스: 손패 점수 최저가 승리
  const sorted = g.players.slice().sort((a, b) => rackPenalty(a.rack) - rackPenalty(b.rack));
  const winner = sorted[0];
  g.phase = 'over'; g.winner = winner.id;
  for (const p of g.players) p.score = -(rackPenalty(p.rack) - rackPenalty(winner.rack));
  winner.score = g.players.filter(p => p !== winner).reduce((s, p) => s - p.score, 0);
  winner.wins = (winner.wins || 0) + 1;
  g.players.forEach(p => { p.total += p.score; });
  g.log.push(`남은 타일 없음 — ${winner.name} 타일 점수가 가장 낮아 승리`);
  return { ok: true, over: true };
}

/** CPU 턴 실행 */
export function runCpuTurn(g) {
  const p = current(g);
  const plan = planCpuTurn({ table: g.table, rack: p.rack, hasMelded: p.hasMelded, level: p.level });
  if (plan.action === 'draw') return drawTile(g);
  g.table = plan.table; p.rack = plan.rack;
  const r = endTurn(g);
  if (!r.ok) { resetTurn(g); return drawTile(g); } // 안전망
  return r;
}
