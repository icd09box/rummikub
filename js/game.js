// 게임 상태 머신. DOM 몰라도 되는 순수 로직.
import { createTiles, shuffle, validateTurn, rackPenalty, HAND_SIZE } from './rules.js';
import { planCpuTurn } from './cpu.js';

export const MIN_PLAYERS = 2;
export const MAX_PLAYERS = 4;
const TOTAL_TILES = 106;
const MIN_POOL = 10;   // 나눠 주고도 뽑을 타일은 남게
/** 인원수에 맞춰 실제로 나눠 줄 수 있는 최대 장수(4명 24장, 3명 32장, 2명 48장) */
export function maxHandSize(players) { return Math.floor((TOTAL_TILES - MIN_POOL) / players); }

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
  };
  beginTurn(g);
  return g;
}

export function current(g) { return g.players[g.turn]; }

function beginTurn(g) {
  const p = current(g);
  g.snapshot = { table: g.table.map(s => s.slice()), rack: p.rack.slice() };
  g.history = [];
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
  return validateTurn({
    tableBefore: g.snapshot.table, tableAfter: g.table,
    rackBefore: g.snapshot.rack, rackAfter: p.rack, hasMelded: p.hasMelded,
  });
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
  if (!p.hasMelded) { p.hasMelded = true; g.log.push(`${p.name} 처음 30점 내기 성공 (${r.meldValue}점): ${names}`); }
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
  if (g.pool.length > 0) { p.rack.push(g.pool.shift()); g.log.push(`${p.name} 한 장 뽑음`); }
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
  beginTurn(g);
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
