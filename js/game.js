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
// side: atk = 공격(상대 방해), def = 방어·도움(막기·내 타일 돕기). 방장이 종류별로 처음 개수를 정한다
// when: mine = 내 차례에 씀, theirs = 남의 차례에 끼어들어 씀, auto = 들고만 있으면 저절로 막아 줌
export const ITEMS = {
  peek: { icon: '👀', name: '엿보기', side: 'def', when: 'mine', desc: '상대 타일을 5초 동안 봐요' },
  swap: { icon: '🔄', name: '맞바꾸기', side: 'def', when: 'mine', desc: '내 타일 1장을 주고 상대 타일 1장(무작위)을 받아요' },
  joker: { icon: '🃏', name: '조커 뺏기', side: 'atk', when: 'mine', desc: '상대 조커를 가져와요. 없으면 내가 2장 먹어요' },
  change: { icon: '🎨', name: '숫자·색 바꾸기', side: 'def', when: 'mine', desc: '내 타일 1장을 원하는 타일로 바꿔요(더미에 남아 있을 때만)' },
  trap: { icon: '🪤', name: '함정', side: 'atk', when: 'mine', desc: '몰래 깔아 둬요. 상대가 다음 차례에 못 내고 뽑으면 2장 더 먹어요' },
  redraw: { icon: '♻️', name: '바꿔 뽑기', side: 'def', when: 'mine', desc: '고른 내 타일 1~3장을 더미에 넣고 같은 수만큼 새로 뽑아요' },
  lighten: { icon: '📤', name: '덜어 내기', side: 'def', when: 'mine', desc: '고른 내 타일 2장을 더미에 넣고 1장만 뽑아요' },
  shake: { icon: '🌀', name: '흔들기', side: 'atk', when: 'mine', desc: '상대 타일 2장(무작위, 조커 빼고)을 더미에 넣고 새로 2장을 뽑게 해요' },
  gift: { icon: '📮', name: '떠넘기기', side: 'atk', when: 'mine', desc: '고른 내 타일 1장(조커 빼고)을 상대에게 넘겨요' },
  burden: { icon: '📦', name: '짐 얹기', side: 'atk', when: 'mine', desc: '상대가 더미에서 2장을 먹어요' },
  sleep: { icon: '💤', name: '잠재우기', side: 'atk', when: 'mine', desc: '상대가 다음 차례를 한 번 쉬어요' },
  stop: { icon: '⏹️', name: '강제 종료', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 상대 차례를 바로 끝내고, 이번 차례에 놓은 타일은 손으로 돌아가요' },
  meddle: { icon: '↩️', name: '훼방', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 상대가 이번 차례에 바꾼 바닥을 처음대로 되돌려요(차례·시간은 그대로)' },
  time: { icon: '⏳', name: '시간 도둑', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 상대 남은 시간을 절반으로 줄여요' },
  freeze: { icon: '🧊', name: '얼리기', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 상대 손 타일 2장(무작위)을 이번 차례에 못 내게 해요' },
  fog: { icon: '🌫️', name: '안개', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 상대 화면의 바닥이 8초 동안 뿌옇게 보여요' },
  lock: { icon: '🔒', name: '바닥 잠그기', side: 'atk', when: 'theirs', desc: '상대 차례에 써요. 이번 차례엔 바닥 묶음을 못 건드리고(붙이기·고치기 모두) 내 타일로 새 묶음만 낼 수 있어요' },
  extend: { icon: '⏱️', name: '시간 연장', side: 'def', when: 'mine', desc: '이번 차례 남은 시간을 30초 늘려요(제한시간 있는 판)' },
  freemeld: { icon: '🚀', name: '첫 내기 면제', side: 'def', when: 'mine', desc: '처음 내기 전에만 써요. 이번 차례엔 30점이 안 돼도 내 타일로 처음 낼 수 있어요' },
  shield: { icon: '🛡️', name: '방패', side: 'def', when: 'auto', desc: '들고만 있으면 상대 아이템을 1번 막아요(막기만 하고 끝)' },
  rewind: { icon: '⏪', name: '되돌리기', side: 'def', when: 'auto', desc: '들고만 있으면, 상대가 마지막 타일을 내 이기려 할 때 그 차례를 되돌려요(낸 타일은 손으로, 차례는 넘어감)' },
  mirror: { icon: '🪞', name: '반사', side: 'def', when: 'auto', desc: '들고만 있으면 상대 아이템을 1번 되돌려서 쓴 사람이 그 효과를 받아요(상대 차례에 쓰는 건 쓴 사람의 다음 차례에, 맞바꾸기·훼방은 1장 먹기)' },
};
const ITEM_KEYS = Object.keys(ITEMS);
/** 이미 가진 것과 겹치지 않는 아이템 하나. 다 가졌으면 null */
const randItem = (rng, have = [], keys = ITEM_KEYS) => { const left = keys.filter(k => !have.includes(k)); return left.length ? left[Math.floor(rng() * left.length)] : null; };
/** 고른 아이템(이번 판에 없는 것·겹친 것 빼고)에 n개가 될 때까지 서로 다른 아이템을 무작위로 채운다 */
const fillItems = (rng, picks, n, keys) => {
  const got = [...new Set(picks)].filter(k => keys.includes(k)).slice(0, n);
  while (got.length < n) { const k = randItem(rng, got, keys); if (!k) break; got.push(k); }
  return got;
};
/** 이번 판에 나올 아이템: 시간 도둑·시간 연장은 제한시간이 있는 판에만 */
export function itemKeysFor({ timed = false } = {}) { return ITEM_KEYS.filter(k => timed || (k !== 'time' && k !== 'extend')); }
export const OPENERS = ['wheel', 'ladder', 'dice', 'tiles'];   // 온라인 판 시작 때 누가 먼저인지 보여 주는 방법

// 이벤트 돌림판: 사람마다 바늘이 하나씩 있어 각자 가리킨 칸을 받는다. w = 칸 크기(클수록 잘 나옴), label = 돌림판에 쓰는 짧은 이름
export const EVENTS = {
  jackpot: { icon: '🃏', label: '대박 조커', name: '대박! 조커 받기', w: 1, tone: 'good', color: '#d4a017' },
  dump3: { icon: '✨', label: '3장 버림', name: '3장 버리기', w: 1, tone: 'good', color: '#1b7a34' },
  dump2: { icon: '🍀', label: '2장 버림', name: '2장 버리기', w: 2, tone: 'good', color: '#2f9e44' },
  dump1: { icon: '👋', label: '1장 버림', name: '1장 버리기', w: 2, tone: 'good', color: '#52b04f' },
  give1: { icon: '🎯', label: '1장 넘김', name: '상대에게 1장 넘기기', w: 2, tone: 'good', color: '#00897b' },
  item: { icon: '🎁', label: '아이템', name: '아이템 하나 받기', w: 2, tone: 'good', color: '#8a2be2' },
  peek: { icon: '👀', label: '엿보기', name: '상대 타일 엿보기', w: 2, tone: 'good', color: '#2466d6' },
  swap1: { icon: '🔁', label: '1장 교환', name: '상대와 1장 바꾸기', w: 2, tone: 'mid', color: '#5c6bc0' },
  miss: { icon: '😐', label: '꽝', name: '꽝', w: 3, tone: 'mid', color: '#707070' },
  draw1: { icon: '📥', label: '+1장', name: '1장 먹기', w: 3, tone: 'bad', color: '#e68a1a' },
  draw2: { icon: '📦', label: '+2장', name: '2장 먹기', w: 2, tone: 'bad', color: '#d9480f' },
  skip: { icon: '💤', label: '한 번 쉼', name: '한 번 쉬기', w: 1, tone: 'bad', color: '#455a64' },
  bust: { icon: '💀', label: '쪽박 +5', name: '쪽박! 5장 먹기', w: 1, tone: 'bad', color: '#1a1a1a' },
};
export const EVENT_GAP_MAX = 50;   // 방장이 정하는 이벤트 간격(몇 바퀴마다)의 최대
export const EVENT_EVERY = 5;
/** 이번 판 돌림판에 올릴 칸(아이템이 꺼져 있으면 아이템 칸 빼기) */
export function eventKinds({ items = false } = {}) {
  return Object.keys(EVENTS).filter(k => k !== 'item' || items);
}
/** 돌림판에서 각도 theta(위쪽에서 시계 방향)에 있는 칸. 화면도 같은 계산으로 그려야 바늘이 같은 칸에 멈춘다 */
export function wheelPick(layout, theta) {
  const total = layout.reduce((s, k) => s + EVENTS[k].w, 0);
  const th = ((theta % 360) + 360) % 360;
  let acc = 0;
  for (const k of layout) { acc += EVENTS[k].w; if (th < acc / total * 360) return k; }
  return layout[layout.length - 1];
}

export function createGame(playerDefs, rng = Math.random, opts = {}) {
  if (playerDefs.length < MIN_PLAYERS || playerDefs.length > MAX_PLAYERS) {
    throw new Error(`플레이어는 ${MIN_PLAYERS}~${MAX_PLAYERS}명이어야 합니다.`);
  }
  const pool = shuffle(createTiles(), rng);
  const itemKeys = itemKeysFor(opts);
  const players = playerDefs.map((d, i) => ({
    id: i,
    name: d.name || `플레이어 ${i + 1}`,
    type: d.type === 'cpu' ? 'cpu' : 'human',
    level: d.level === 'hard' ? 'hard' : 'normal',   // 컴퓨터 난이도
    wins: d.wins || 0,                                // 누적 승수
    items: opts.items && d.type !== 'cpu' ? fillItems(rng, d.items || [], opts.itemCount ?? 2, itemKeys) : [],   // 컴퓨터는 아이템을 안 쓴다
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
    itemKeys,
    eventsOn: !!opts.events,
    eventEvery: opts.eventEvery || EVENT_EVERY,
    eventKinds: opts.eventKinds || eventKinds({ items: !!opts.items }),
    event: null,     // 마지막 돌림판 { id, from, layout, angle, results, notes, peeks }
    seq: 0,          // 아이템·이벤트 알림 번호
    opener: OPENERS[Math.floor(rng() * OPENERS.length)],
    chooseLadder: !!opts.chooseLadder,   // 온라인: 사다리는 각자 출발 칸을 고른다(ladderPick). 아니면 바로 무작위 칸
  };
  if (g.chooseLadder && g.opener === 'ladder') startLadder(g, 'opener', rng);
  beginTurn(g);
  return g;
}

export function current(g) { return g.players[g.turn]; }

function beginTurn(g) {
  const p = current(g);
  g.snapshot = { table: g.table.map(s => s.slice()), rack: p.rack.slice() };
  g.history = [];
  g.itemUsed = false;
  g.interrupted = false;   // 이번 차례에 누가 끼어들기 아이템을 썼는지
  g.frozen = [];           // 얼리기로 이번 차례에 못 내는 타일 id
  g.locked = false;        // 바닥 잠그기
  g.timeCut = false;       // 반사된 시간 도둑: 이번 차례 시간 절반(방장 타이머가 읽음)
  g.meldFree = false;      // 첫 내기 면제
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
    rackBefore: g.snapshot.rack, rackAfter: p.rack, hasMelded: p.hasMelded, meldMin: g.meldFree ? 0 : undefined,
  });
  if (r.ok && g.locked) {
    const after = new Set(g.table.map(tableSetKey));
    if (!g.snapshot.table.every(s => after.has(tableSetKey(s)))) return { ok: false, reason: '🔒 바닥이 잠겨서 이번 차례엔 바닥 묶음을 못 건드려요. 내 타일로 새 묶음만 낼 수 있어요.', placed: r.placed };
  }
  return r;
}

/** 턴 종료 시도. 반환 { ok, reason } */
export function endTurn(g) {
  const p = current(g);
  const r = checkTurn(g);
  if (!r.ok) return r;
  if (p.rack.length === 0) {
    const holder = g.players.find(o => o !== p && (o.items || []).includes('rewind'));
    if (holder) return rewind(g, p, holder);
  }
  const placedIds = new Set(g.snapshot.rack.filter(t => !p.rack.includes(t)).map(t => t.id));
  const placed = g.table.flat().filter(t => placedIds.has(t.id));
  const names = placed.map(tileLabel).join(', ');
  const changedSets = rearrangedSetKeys(g.snapshot.table, g.table, placedIds);
  g.lastTurn = { seat: p.id, name: p.name, placed, meldValue: p.hasMelded ? null : r.meldValue, rearranged: changedSets.length > 0, changedSets, turnNo: ++g.turnNo };
  if (!p.hasMelded) { p.hasMelded = true; g.log.push(`${p.name} ${g.meldFree ? '🚀 첫 내기 면제로 처음 내기' : '처음 30점 내기 성공'} (${r.meldValue}점): ${names}`); }
  else g.log.push(`${p.name} 냄: ${names}`);
  if (p.rack.length === 0) return finish(g, p);
  g.players.forEach(x => { delete x._passedEmpty; });   // 누가 내면 '다 같이 넘김'을 처음부터 다시 센다
  advance(g);
  return { ok: true };
}

/** ⏪ 되돌리기: 마지막 타일을 내 이기려던 차례를 처음대로 돌리고 차례만 넘긴다(뽑지는 않는다) */
function rewind(g, p, holder) {
  holder.items.splice(holder.items.indexOf('rewind'), 1);
  resetTurn(g);
  g.lastTurn = { seat: p.id, name: p.name, placed: [], rewound: true, turnNo: ++g.turnNo };
  const text = `${holder.name}: ⏪ 되돌리기! ${p.name}의 마지막 수를 되돌렸어요`;
  g.itemEvent = { id: ++g.seq, seat: holder.id, text, notes: { [p.id]: '낸 타일이 다시 손으로 돌아왔어요.' }, fx: 'shake', target: p.id };
  g.log.push(text);
  advance(g);
  return { ok: true };
}

/** 뽑기(=패스). 턴 중 변경은 되돌린다. */
export function drawTile(g) {
  const p = current(g);
  resetTurn(g);
  g.lastTurn = { seat: p.id, name: p.name, placed: [], drew: g.pool.length > 0, turnNo: ++g.turnNo };
  if (g.pool.length) { const t = g.pool.shift(); p.rack.push(t); g.lastTurn.tile = t; g.log.push(`${p.name} 1장 뽑음`); }   // 무슨 타일인지는 뽑은 사람 화면에만(view)
  else g.log.push(`${p.name} 넘김 (남은 타일 없음)`);
  if (p.traps && p.traps.length) springTraps(g, p);
  if (g.pool.length === 0 && g.players.every(x => x._passedEmpty)) return finishByPenalty(g);
  if (g.pool.length === 0) p._passedEmpty = true;
  advance(g);
  return { ok: true };
}

export const COLOR_KO = { red: '빨강', blue: '파랑', black: '검정', orange: '주황' };
export function tileLabel(t) { return t.joker ? '조커' : `${COLOR_KO[t.color]} ${t.num}`; }
/** 묶음 하나의 키(타일 id 정렬) — 순서만 바뀐 묶음은 같은 묶음 */
export const tableSetKey = s => s.map(t => t.id).sort().join(',');
/** 다시 짠(새 타일만 더한 게 아닌) 묶음들의 키 목록 */
function rearrangedSetKeys(before, after, placedIds) {
  const beforeKeys = new Set(before.map(tableSetKey));
  return after.filter(s => { const rest = s.filter(t => !placedIds.has(t.id)); return rest.length > 0 && !beforeKeys.has(tableSetKey(rest)) && !beforeKeys.has(tableSetKey(s)); }).map(tableSetKey);
}
function advance(g) {
  current(g).traps = [];   // 함정은 걸린 사람의 다음 차례 한 번만
  g.turn = (g.turn + 1) % g.players.length;
  if (g.eventsOn) rollEvent(g);
  if (g.ladderPick) { beginTurn(g); return; }   // 다 고를 때까지 멈추고 finishLadder가 이어 간다
  nextTurn(g);
}
function nextTurn(g) {
  const p = current(g);
  if (p.skipNext) { p.skipNext = false; g.log.push(`${p.name} 한 번 쉬어 감`); return advance(g); }
  beginTurn(g);
  // 반사로 되돌아온 끼어들기 아이템은 쓴 사람의 다음(쉬어 가지 않은) 차례에 걸린다
  if (p.freezeNext) { const ice = pickN(p.rack, 2, Math.random); g.frozen = ice.map(t => t.id); p.freezeNext = false; g.log.push(`🧊 ${p.name} 타일 ${ice.length}장이 얼었어요(반사)`); }
  if (p.lockNext) { g.locked = true; p.lockNext = false; g.log.push(`🔒 ${p.name} 바닥이 잠겼어요(반사)`); }
  if (p.timeCut) { g.timeCut = true; p.timeCut = false; g.log.push(`⏳ ${p.name} 시간이 절반이에요(반사)`); }
}

/** eventEvery 바퀴마다 돌림판이나 사다리(반반). 돌림판: 칸 순서를 섞고 한 번 돌려, 자리마다 둘레에 고르게 놓인 바늘이 가리킨 칸을 받는다.
 *  사다리: 아래 칸마다 서로 다른 결과를 칸 크기 비율로 뽑고, 각자 고른 위 칸에서 내려가 닿은 칸을 받는다(차례 시작 전이라 손을 바로 바꿔도 된다) */
function rollEvent(g, rng = Math.random) {
  const n = g.players.length;
  // 쉬기로 차례를 건너뛰면 같은 turnNo로 다시 불리니 한 번만
  if (g.turnNo === 0 || g.turnNo % (g.eventEvery * n) !== 0 || !g.eventKinds.length || (g.event && g.event.from === g.turnNo)) return;
  if (rng() < 0.5) {
    const layout = shuffle(g.eventKinds, rng), angle = rng() * 360;
    applyEvent(g, { layout, angle }, g.players.map((_, i) => wheelPick(layout, i * 360 / n - angle)), rng);
  } else {
    startLadder(g, 'event', rng);
    if (!g.chooseLadder) settleLadder(g, rng);
  }
}
function applyEvent(g, shape, results, rng) {
  const notes = {}, say = (seat, s) => (notes[seat] ||= []).push(s);
  results.forEach((kind, i) => applyWheel(g, g.players[i], kind, say, rng));
  const peeks = {};
  results.forEach((kind, i) => { if (kind === 'peek') peeks[i] = g.players.filter((_, j) => j !== i).map(o => ({ name: o.name, tiles: o.rack.map(t => ({ ...t })) })); });
  g.event = { id: ++g.seq, from: g.turnNo, ...shape, results, notes: Object.fromEntries(Object.entries(notes).map(([k, v]) => [k, v.join(' ')])), peeks };
  g.log.push(`${shape.ladder ? '🪜' : '🎰'} 이벤트: ${results.map((k, i) => `${g.players[i].name} ${EVENTS[k].icon} ${EVENTS[k].name}`).join(', ')}`);
}
export const LADDER_COLS = 6, LADDER_ROWS = 7;
/** 사다리 출발 칸 고르기를 연다. rungs[줄] = 그 줄에서 오른쪽 칸과 이어진 왼쪽 칸 번호들(한 칸에 가로줄이 양쪽으로 붙지 않게), prizes[아래 칸],
 *  picks[자리] = 고른 출발 칸. 순서 정하기(opener)는 아래 칸이 번호(1~칸 수)라 가장 작은 번호에 닿은 사람부터. 컴퓨터는 바로 고른다 */
export function startLadder(g, kind, rng = Math.random) {
  const cols = Math.max(g.players.length, LADDER_COLS);
  const prizes = kind === 'opener' ? shuffle(Array.from({ length: cols }, (_, i) => i + 1), rng) : ladderPrizes(cols, g.eventKinds, rng);
  const L = g.ladderPick = { id: ++g.seq, kind, cols, rungs: ladderRungs(cols, rng), prizes, picks: g.players.map(() => null) };
  g.players.forEach((p, i) => { if (p.type === 'cpu') { const free = [...Array(cols).keys()].filter(c => !L.picks.includes(c)); L.picks[i] = free[Math.floor(rng() * free.length)]; } });
}
// 칸이 결과 종류보다 많을 때만 같은 결과가 다시 나온다
function ladderPrizes(cols, kinds, rng) {
  let left = [];
  return Array.from({ length: cols }, () => {
    if (!left.length) left = kinds.slice();
    let r = rng() * left.reduce((s, k) => s + EVENTS[k].w, 0);
    const k = left.find(x => (r -= EVENTS[x].w) < 0) || left.at(-1);
    left.splice(left.indexOf(k), 1);
    return k;
  });
}
/** 출발 칸 고르기(다른 사람이 안 고른 칸이면 바꿀 수 있음) */
export function pickLadder(g, seat, col) {
  const L = g.ladderPick;
  if (!Number.isInteger(col) || col < 0 || col >= L.cols) return { ok: false, error: '잘못된 칸' };
  if (L.picks.some((c, i) => c === col && i !== seat)) return { ok: false, error: '다른 사람이 먼저 고른 칸이에요.' };
  L.picks[seat] = col;
  return { ok: true };
}
/** 안 고른 사람은 남은 칸에서 무작위로 정해 사다리를 타고, 이벤트면 그 차례를, 순서 정하기면 첫 차례를 시작한다 */
export function finishLadder(g, rng = Math.random) {
  const kind = g.ladderPick.kind;
  settleLadder(g, rng);
  if (kind === 'event') nextTurn(g); else beginTurn(g);
}
function settleLadder(g, rng) {
  const L = g.ladderPick;
  g.ladderPick = null;
  const free = shuffle([...Array(L.cols).keys()].filter(c => !L.picks.includes(c)), rng);
  const ladder = { cols: L.cols, rungs: L.rungs, prizes: L.prizes, starts: L.picks.map(c => c ?? free.pop()) };
  const got = ladder.starts.map(c => L.prizes[ladderWalk(ladder, c).at(-1)]);
  if (L.kind === 'event') return applyEvent(g, { ladder }, got, rng);
  g.turn = got.indexOf(Math.min(...got));
  g.openerLadder = ladder;
  g.log.push(`🪜 순서 정하기: ${got.map((k, i) => `${g.players[i].name} ${k}번`).join(', ')} → ${current(g).name}부터`);
}
export function ladderRungs(cols, rng) {
  return Array.from({ length: LADDER_ROWS }, () => { const row = []; for (let c = 0; c < cols - 1; c++) if (!row.includes(c - 1) && rng() < 0.45) row.push(c); return row; });
}
/** c 칸에서 내려갈 때 줄마다 지난 뒤의 칸(첫 값은 출발, 끝 값이 도착). 화면도 이걸로 그려서 보이는 길과 받는 결과가 같다 */
export function ladderWalk(ladder, c) {
  const cs = [c];
  for (const row of ladder.rungs) { if (row.includes(c)) c++; else if (row.includes(c - 1)) c--; cs.push(c); }
  return cs;
}
const pickN = (arr, k, rng) => { const a = arr.slice(), out = []; while (out.length < k && a.length) out.push(a.splice(Math.floor(rng() * a.length), 1)[0]); return out; };
function applyWheel(g, pl, kind, say, rng) {
  const others = g.players.filter(x => x !== pl);
  const other = () => others[Math.floor(rng() * others.length)];
  // 이벤트만으로 이기지 않게 한 장은 남기고, 조커는 버리거나 넘기지 않는다
  const dump = k => {
    const out = pickN(pl.rack.filter(t => !t.joker), Math.min(k, pl.rack.length - 1), rng);
    pl.rack = pl.rack.filter(t => !out.includes(t));
    out.forEach(t => g.pool.splice(Math.floor(rng() * (g.pool.length + 1)), 0, t));
    say(pl.id, out.length ? `${out.map(tileLabel).join(', ')}을(를) 버렸어요.` : '버릴 타일이 없어요.');
  };
  const draw = k => {
    const got = g.pool.splice(0, k); pl.rack.push(...got);
    say(pl.id, got.length ? `${got.map(tileLabel).join(', ')}을(를) 먹었어요.` : '더미가 비어 안 먹었어요.');
  };
  switch (kind) {
    case 'jackpot': {
      const j = g.pool.findIndex(t => t.joker);
      if (j >= 0) { pl.rack.push(g.pool.splice(j, 1)[0]); say(pl.id, '조커를 받았어요!'); }
      else { say(pl.id, '더미에 조커가 없어 대신 3장 버려요.'); dump(3); }
      break;
    }
    case 'dump3': dump(3); break;
    case 'dump2': dump(2); break;
    case 'dump1': dump(1); break;
    case 'give1': {
      const to = other(), [t] = pickN(pl.rack.filter(x => !x.joker), pl.rack.length > 1 ? 1 : 0, rng);
      if (!t) { say(pl.id, '넘길 타일이 없어요.'); break; }
      pl.rack = pl.rack.filter(x => x !== t); to.rack.push(t);
      say(pl.id, `${tileLabel(t)}을(를) ${to.name}에게 넘겼어요.`); say(to.id, `${pl.name}이(가) ${tileLabel(t)}을(를) 넘겼어요.`);
      break;
    }
    case 'swap1': {
      const to = other(), [a] = pickN(pl.rack.filter(x => !x.joker), 1, rng), [b] = pickN(to.rack.filter(x => !x.joker), 1, rng);
      if (!a || !b) { say(pl.id, '바꿀 타일이 없어요.'); break; }
      pl.rack = pl.rack.filter(x => x !== a).concat(b); to.rack = to.rack.filter(x => x !== b).concat(a);
      say(pl.id, `${tileLabel(a)}을(를) 주고 ${to.name}의 ${tileLabel(b)}을(를) 받았어요.`); say(to.id, `${pl.name}이(가) ${tileLabel(b)}을(를) 가져가고 ${tileLabel(a)}을(를) 줬어요.`);
      break;
    }
    case 'item': {
      const it = pl.type === 'cpu' ? null : randItem(rng, pl.items, g.itemKeys);
      if (pl.type === 'cpu') say(pl.id, '컴퓨터는 아이템을 안 써요.');
      else if (!it) say(pl.id, '아이템이 꽉 차 있어요.');
      else { pl.items.push(it); say(pl.id, `${ITEMS[it].icon} ${ITEMS[it].name}을(를) 받았어요.`); }
      break;
    }
    case 'peek': say(pl.id, '상대 타일을 잠깐 볼 수 있어요.'); break;
    case 'miss': say(pl.id, '아무 일도 없어요.'); break;
    case 'draw1': draw(1); break;
    case 'draw2': draw(2); break;
    case 'bust': draw(5); break;
    case 'skip': pl.skipNext = true; say(pl.id, '다음 차례를 한 번 쉬어요.'); break;
  }
}

/** 다음 이벤트 룰렛까지 남은 바퀴(지금 바퀴 포함) */
export function lapsToEvent(g) { const n = g.players.length, period = g.eventEvery * n; return Math.ceil((period - g.turnNo % period) / n); }

// 지금 차례인 사람의 손이 바뀌면 차례 시작 기록도 같이 고쳐야 검증·처음대로가 맞는다
function rackOut(g, pl, tile) { pl.rack = pl.rack.filter(t => t.id !== tile.id); if (pl === current(g)) g.snapshot.rack = g.snapshot.rack.filter(t => t.id !== tile.id); }
function rackIn(g, pl, tile) { pl.rack.push(tile); if (pl === current(g)) g.snapshot.rack.push(tile); }

/** 막는 아이템(반사 먼저): 반사는 쓴 사람(from)에게 효과를 되돌리고, 방패는 막기만 한다. 막았으면 { text, fx?, target? }, 못 막았으면 null */
function defend(g, from, to, key, notes, rng = Math.random) {
  const k = ['mirror', 'shield'].find(x => to.items.includes(x));
  if (!k) return null;
  to.items.splice(to.items.indexOf(k), 1);
  const it = ITEMS[key];
  if (k === 'shield') return { text: `${to.name}: 🛡️ 방패로 ${from.name}의 ${it.icon} ${it.name}을(를) 막았어요` };
  return { text: `${to.name}: 🪞 반사! ${from.name}의 ${it.icon} ${it.name}이(가) 되돌아가 ${reflect(g, from, to, key, notes, rng)}`, fx: key === 'fog' ? 'fog' : 'mirror', target: from.id };
}
/** 반사된 효과를 쓴 사람(from)이 받는다. 상대 차례에 쓰는 아이템은 from의 다음 차례에, 되돌릴 게 없는 맞바꾸기·훼방은 1장 먹기. 되돌린 효과는 다시 막지 않는다 */
function reflect(g, from, to, key, notes, rng) {
  const eat = k => {
    const got = g.pool.splice(0, k); got.forEach(t => rackIn(g, from, t));
    if (got.length) notes[from.id] = `${got.map(tileLabel).join(', ')}을(를) 먹었어요.`;
    return `${from.name}이(가) ${got.length}장 먹었어요`;
  };
  const later = (flag, what) => { from[flag] = true; notes[from.id] = `다음 차례에 ${what}.`; return `${from.name}의 다음 차례에 ${what}`; };
  switch (key) {
    case 'burden': case 'trap': return eat(2);
    case 'sleep': case 'stop':
      from.skipNext = true; notes[from.id] = '다음 차례를 한 번 쉬어요.';
      return `${from.name}이(가) 다음 차례를 쉬어요`;
    case 'shake': {
      const out = pickN(from.rack.filter(t => !t.joker), 2, rng);
      const got = exchange(g, from, out, out.length, rng);
      notes[from.id] = `${out.map(tileLabel).join(', ')}이(가) 더미로 가고 ${got.map(tileLabel).join(', ')}을(를) 받았어요.`;
      return `${from.name}의 타일 ${out.length}장이 흔들렸어요`;
    }
    case 'gift': {   // 내 타일이 가는 대신 상대 타일 1장이 나에게 온다
      const [back] = to.rack.length > 1 ? pickN(to.rack.filter(t => !t.joker), 1, rng) : [];
      if (!back) return eat(1);
      rackOut(g, to, back); rackIn(g, from, back);
      notes[from.id] = `${to.name}의 ${tileLabel(back)}이(가) 넘어왔어요.`; notes[to.id] = `${tileLabel(back)}을(를) 넘겼어요.`;
      return `${to.name}의 타일 1장이 ${from.name}에게 넘어갔어요`;
    }
    case 'joker': {
      const jk = from.rack.find(t => t.joker);
      if (!jk) return eat(2);
      rackOut(g, from, jk); rackIn(g, to, jk); notes[from.id] = '조커를 뺏겼어요.';
      return `${to.name}이(가) ${from.name}의 조커를 가져갔어요`;
    }
    case 'peek':
      g.peek = { id: ++g.seq, seat: to.id, name: from.name, tiles: from.rack.map(t => ({ ...t })) };
      return `${to.name}이(가) ${from.name}의 타일을 봐요`;
    case 'time': return later('timeCut', '시간이 절반이에요');
    case 'freeze': return later('freezeNext', '타일 2장이 얼어요');
    case 'lock': return later('lockNext', '바닥이 잠겨요');
    case 'fog': notes[from.id] = '8초 동안 바닥이 뿌옇게 보여요.'; return `${from.name} 화면에 안개가 꼈어요`;
    default: return eat(1);
  }
}

/** 함정에 걸림(못 내고 뽑았을 때): 깔린 함정마다 2장 더, 방패·반사가 있으면 막는다 */
function springTraps(g, p) {
  const texts = [], notes = {}, by = p.traps[p.traps.length - 1];
  let hit = false, bounced = null;
  for (const s of p.traps) {
    const blocked = defend(g, g.players[s], p, 'trap', notes);
    if (blocked) { texts.push(blocked.text); if (blocked.fx) bounced = { fx: blocked.fx, target: blocked.target }; continue; }
    hit = true;
    const got = g.pool.splice(0, 2); p.rack.push(...got);
    texts.push(`🪤 ${p.name} 함정에 걸려 ${got.length}장 더 먹음`);
    notes[p.id] = got.length ? `${got.map(tileLabel).join(', ')}을(를) 더 먹었어요.` : '더미가 비어 더 먹지는 않았어요.';
  }
  p.traps = [];
  const text = texts.join(' · ');
  g.itemEvent = { id: ++g.seq, seat: by, text, notes, ...(hit || !bounced ? { fx: 'trap', target: p.id } : bounced) };
  g.log.push(text);
}

/** 손 타일 out을 더미 아무 데나 넣고 k장을 받는다. 방금 넣은 걸 도로 뽑지 않게 먼저 뽑고, 더미가 모자랄 때만 넣은 데서 마저 뽑는다 */
function exchange(g, pl, out, k, rng) {
  let got = g.pool.splice(0, k);
  for (const t of out) { rackOut(g, pl, t); g.pool.splice(Math.floor(rng() * (g.pool.length + 1)), 0, t); }
  if (got.length < k) got = got.concat(g.pool.splice(0, k - got.length));
  got.forEach(t => rackIn(g, pl, t));
  return got;
}

const tableKey = table => JSON.stringify(table.map(s => s.map(t => t.id)));

/** 남의 차례에 끼어드는 아이템: 지금 차례인 사람에게 쓴다. 한 차례에 한 번만(누가 쓰든). params.timed: 지금 차례에 제한시간이 걸려 있는지 */
function interrupt(g, p, key, params, rng) {
  const cur = current(g), it = ITEMS[key];
  if (cur === p) return { ok: false, error: `${it.icon} ${it.name}은(는) 상대 차례에 써요.` };
  if (cur.type === 'cpu') return { ok: false, error: '컴퓨터 차례엔 끼어들 수 없어요.' };
  if (g.interrupted) return { ok: false, error: '한 차례에 한 번만 끼어들 수 있어요.' };
  const idx = p.items.indexOf(key);
  if (idx < 0) return { ok: false, error: '그 아이템이 없어요.' };
  if (key === 'meddle' && tableKey(g.table) === tableKey(g.snapshot.table)) return { ok: false, error: `${cur.name}이(가) 아직 바닥을 안 바꿨어요.` };
  if (key === 'time' && !params.timed) return { ok: false, error: '지금 차례엔 제한시간이 없어서 못 써요.' };
  p.items.splice(idx, 1);
  g.interrupted = true;
  const notes = {};
  const d = defend(g, p, cur, key, notes, rng);
  let text = d && d.text, fx = d ? d.fx || null : null;
  if (!d) {
    fx = key;
    if (key === 'stop') {
      resetTurn(g);
      text = `${p.name}: ${it.icon} ${cur.name} 차례를 강제로 끝냈어요`;
      notes[cur.id] = '이번 차례에 놓은 타일은 손으로 돌아왔어요.';
    } else if (key === 'meddle') {
      resetTurn(g);
      text = `${p.name}: ${it.icon} ${cur.name}이(가) 바꾼 바닥을 처음대로 되돌렸어요`;
      notes[cur.id] = '차례와 남은 시간은 그대로예요. 다시 놓아 보세요.';
    } else if (key === 'time') {
      text = `${p.name}: ${it.icon} ${cur.name}의 남은 시간을 절반으로 줄였어요`;
    } else if (key === 'freeze') {
      const ice = pickN(cur.rack, 2, rng);
      g.frozen = ice.map(t => t.id);
      g.history = [];   // 한 수 취소로 얼기 전(언 타일이 바닥에 있던 때)으로 못 가게
      text = `${p.name}: ${it.icon} ${cur.name}의 타일 ${ice.length}장을 얼렸어요`;
      notes[cur.id] = `${ice.map(tileLabel).join(', ')}은(는) 이번 차례에 못 내요.`;
    } else if (key === 'lock') {
      g.locked = true;
      text = `${p.name}: ${it.icon} ${cur.name}의 바닥을 잠갔어요`;
      notes[cur.id] = '이번 차례엔 바닥 묶음을 못 건드려요(붙이기·고치기 모두). 내 타일로 새 묶음만 낼 수 있어요.';
    } else {
      text = `${p.name}: ${it.icon} ${cur.name} 화면에 안개를 뿌렸어요`;
      notes[cur.id] = '8초 동안 바닥이 뿌옇게 보여요.';
    }
  }
  g.itemEvent = { id: ++g.seq, seat: p.id, text, notes, fx, target: d && d.target != null ? d.target : cur.id };
  g.log.push(text);
  if (fx === 'stop') {
    g.lastTurn = { seat: cur.id, name: cur.name, placed: [], stopped: true, turnNo: ++g.turnNo };
    advance(g);
    return { ok: true, turnEnded: true };
  }
  return { ok: true, halve: fx === 'time' };
}

/** 아이템 사용. params: { target(자리), give(내 타일 id), color, num, timed } */
export function useItem(g, seat, key, params = {}, rng = Math.random) {
  const p = g.players[seat];
  const it = ITEMS[key];
  if (!g.itemsOn || g.phase !== 'playing' || !p || !it) return { ok: false, error: '아이템을 쓸 수 없어요.' };
  if (it.when === 'auto') return { ok: false, error: `${it.icon} ${it.name}은(는) 들고만 있으면 저절로 막아 줘요.` };
  if (it.when === 'theirs') return interrupt(g, p, key, params, rng);
  if (g.turn !== seat) return { ok: false, error: '아이템은 내 차례에만 쓸 수 있어요.' };
  if (g.itemUsed) return { ok: false, error: '아이템은 한 차례에 하나만 쓸 수 있어요.' };
  const idx = p.items.indexOf(key);
  if (idx < 0) return { ok: false, error: '그 아이템이 없어요.' };
  const others = g.players.filter(x => x !== p);
  const target = params.target != null ? g.players[params.target] : others.length === 1 ? others[0] : null;
  const self = ['change', 'redraw', 'lighten', 'extend', 'freemeld'].includes(key);   // 나한테만 쓰는 것: 상대를 안 고르고 상대 방패에도 안 막힌다
  if (!self && (!target || target === p)) return { ok: false, error: '누구에게 쓸지 골라 주세요.' };
  const give = params.give != null ? p.rack.find(t => t.id === params.give) : null;
  if (key === 'swap') {
    if (!give) return { ok: false, error: '줄 타일 1장을 먼저 골라 주세요.' };
    if (!target.rack.length) return { ok: false, error: '상대에게 타일이 없어요.' };
  }
  const picked = Array.isArray(params.tiles) ? p.rack.filter(t => params.tiles.includes(t.id)) : [];
  if (key === 'redraw' || key === 'lighten') {
    const [lo, hi] = key === 'lighten' ? [2, 2] : [1, 3];
    if (picked.length !== new Set(params.tiles).size || picked.length < lo || picked.length > hi) return { ok: false, error: `더미에 넣을 내 타일 ${key === 'lighten' ? '2장' : '1~3장'}을 골라 주세요.` };
  }
  if (key === 'shake' && !target.rack.some(t => !t.joker)) return { ok: false, error: '흔들 타일이 없어요.' };
  if (key === 'gift' && (!give || give.joker)) return { ok: false, error: '넘길 내 타일 1장을 먼저 골라 주세요(조커 제외).' };
  if (key === 'gift' && p.rack.length < 2) return { ok: false, error: '마지막 타일은 넘길 수 없어요.' };
  if (key === 'burden' && !g.pool.length) return { ok: false, error: '더미가 비어서 못 써요.' };
  if (key === 'extend' && !params.timed) return { ok: false, error: '지금 차례엔 제한시간이 없어서 못 써요.' };
  if (key === 'freemeld' && p.hasMelded) return { ok: false, error: '이미 처음 내기를 했어요.' };
  const notes = {};
  let text, only = null;   // only: 이 사람에게만 알리고 기록에도 안 남긴다
  const blocked = self || key === 'trap' ? null : defend(g, p, target, key, notes, rng);   // 함정은 걸릴 때 막는다(깔 때 막으면 들킨다)
  if (blocked) text = blocked.text;
  else if (key === 'peek') {
    g.peek = { id: ++g.seq, seat, name: target.name, tiles: target.rack.map(t => ({ ...t })) };
    text = `${p.name}: ${it.icon} ${target.name} 타일 엿보기`;
  } else if (key === 'trap') {
    (target.traps ||= []).push(seat);
    notes[seat] = `${target.name}이(가) 다음 차례에 못 내고 뽑으면 2장 더 먹어요.`;
    text = `🪤 ${target.name}에게 함정을 깔았어요`;
    only = seat;
  } else if (key === 'redraw' || key === 'lighten') {
    const got = exchange(g, p, picked, key === 'lighten' ? 1 : picked.length, rng);
    notes[seat] = `${picked.map(tileLabel).join(', ')}을(를) 넣고 ${got.map(tileLabel).join(', ')}을(를) 뽑았어요.`;
    text = `${p.name}: ${it.icon} ${picked.length}장 넣고 ${got.length}장 뽑기`;
  } else if (key === 'shake') {
    const out = pickN(target.rack.filter(t => !t.joker), 2, rng);
    const got = exchange(g, target, out, out.length, rng);
    notes[target.id] = `${out.map(tileLabel).join(', ')}이(가) 더미로 가고 ${got.map(tileLabel).join(', ')}을(를) 받았어요.`;
    text = `${p.name}: ${it.icon} ${target.name}의 타일 ${out.length}장을 흔들었어요`;
  } else if (key === 'gift') {
    rackOut(g, p, give); target.rack.push(give);
    notes[target.id] = `${p.name}이(가) ${tileLabel(give)}을(를) 넘겼어요.`;
    text = `${p.name}: ${it.icon} ${target.name}에게 1장 떠넘기기`;
  } else if (key === 'burden') {
    const got = g.pool.splice(0, 2); target.rack.push(...got);
    notes[target.id] = `${got.map(tileLabel).join(', ')}을(를) 먹었어요.`;
    text = `${p.name}: ${it.icon} ${target.name}에게 ${got.length}장 짐 얹기`;
  } else if (key === 'sleep') {
    target.skipNext = true;
    notes[target.id] = '다음 차례를 한 번 쉬어요.';
    text = `${p.name}: ${it.icon} ${target.name}을(를) 재웠어요`;
  } else if (key === 'extend') {
    text = `${p.name}: ${it.icon} 남은 시간 30초 늘리기`;
  } else if (key === 'freemeld') {
    g.meldFree = true;
    notes[seat] = '이번 차례엔 30점이 안 돼도 내 타일로 처음 낼 수 있어요.';
    text = `${p.name}: ${it.icon} 첫 내기 면제`;
  } else if (key === 'swap') {
    const got = target.rack[Math.floor(rng() * target.rack.length)];
    rackOut(g, p, give); rackIn(g, target, give); rackOut(g, target, got); rackIn(g, p, got);
    notes[seat] = `${tileLabel(give)}을(를) 주고 ${tileLabel(got)}을(를) 받았어요.`;
    notes[target.id] = `${tileLabel(got)}을(를) 주고 ${tileLabel(give)}을(를) 받았어요.`;
    text = `${p.name}: ${it.icon} ${target.name}와 1장 맞바꾸기`;
  } else if (key === 'joker') {
    const jk = target.rack.find(t => t.joker);
    if (jk) { rackOut(g, target, jk); rackIn(g, p, jk); notes[target.id] = '조커를 뺏겼어요.'; text = `${p.name}: ${it.icon} ${target.name}의 조커를 뺏었어요!`; }
    else {
      const got = g.pool.slice(0, 2), n = got.length;
      g.pool.splice(0, n); got.forEach(t => rackIn(g, p, t));
      if (n) notes[p.id] = `${got.map(tileLabel).join(', ')}을(를) 먹었어요.`;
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
  g.itemEvent = { id: ++g.seq, seat, text, notes, only, fx: blocked ? blocked.fx : null, target: blocked ? blocked.target : null };
  if (only == null) g.log.push(text);
  return { ok: true, extend: key === 'extend' };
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
