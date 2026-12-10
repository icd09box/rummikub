// 플레이어 1명 시점의 화면 상태(view). JSON으로 전송 가능해야 한다.
import { current, checkTurn, lapsToEvent } from './game.js';

const key = table => JSON.stringify(table.map(s => s.map(t => t.id)));

export function buildView(g, seat, extra = {}) {
  const me = g.players[seat];
  const changed = key(g.table) !== key(g.snapshot.table);
  const onTable = new Set(g.table.flat().map(t => t.id));
  return {
    seat,
    turn: g.turn,
    phase: g.phase,
    winner: g.winner,
    pool: g.pool.length,
    table: g.table,
    rack: me ? me.rack : [],
    newIds: g.snapshot.rack.filter(t => onTable.has(t.id)).map(t => t.id),   // 이번 턴 손패에서 바닥으로 나온 타일만(손에 남은 건 보내면 남의 패가 보인다)
    snapshotSetKeys: g.snapshot.table.map(s => s.map(t => t.id).sort().join(',')),
    changed,
    canUndo: !!(g.history && g.history.length),
    round: g.round || 1,
    check: changed && g.phase === 'playing' ? checkTurn(g) : null,
    players: g.players.map(p => ({
      name: p.name, type: p.type, count: p.rack.length, hasMelded: p.hasMelded,
      connected: p.connected !== false, score: p.score, total: p.total || 0, wins: p.wins || 0, level: p.level, itemCount: (p.items || []).length,
      rack: g.phase === 'over' ? p.rack : undefined,
    })),
    log: g.log.slice(-30),
    lastTurn: g.lastTurn || null,
    reaction: g.reaction || null,
    currentName: current(g).name,
    itemsOn: !!g.itemsOn,
    items: me ? (me.items || []) : [],
    itemUsed: !!g.itemUsed,
    itemEvent: g.itemEvent && (g.itemEvent.only == null || g.itemEvent.only === seat) ? { id: g.itemEvent.id, seat: g.itemEvent.seat, text: g.itemEvent.text, note: g.itemEvent.notes[seat] || null, fx: g.itemEvent.fx || null, target: g.itemEvent.target ?? null } : null,
    interrupted: !!g.interrupted,
    frozen: seat === g.turn ? g.frozen || [] : [],
    locked: !!g.locked,
    opener: g.opener || 'wheel',
    ladderPick: g.ladderPick ? { id: g.ladderPick.id, kind: g.ladderPick.kind, cols: g.ladderPick.cols, prizes: g.ladderPick.prizes, picks: g.ladderPick.picks } : null,   // 가로줄은 다 고른 뒤에 보여 준다
    openerLadder: g.openerLadder || null,
    peek: g.peek && g.peek.seat === seat ? g.peek : null,   // 엿본 내용은 쓴 사람에게만
    eventsOn: !!g.eventsOn,
    eventEvery: g.eventsOn ? g.eventEvery : 0,
    eventIn: g.eventsOn ? lapsToEvent(g) : 0,
    event: g.event ? { id: g.event.id, from: g.event.from, layout: g.event.layout, angle: g.event.angle, ladder: g.event.ladder || null, results: g.event.results, note: g.event.notes[seat] || null, peek: g.event.peeks[seat] || null } : null,
    ...extra,
  };
}
