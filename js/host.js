// 방장(호스트) 로직: 자리 배정, 행동 검증·적용, 각 참가자 시점 view 전송. 네트워크 구현에 독립.
import { createGame, current, moveTiles, endTurn, drawTile, resetTurn, undoMove, runCpuTurn, useItem, pickLadder, finishLadder, EVENT_GAP_MAX, ITEMS, itemKeysFor } from './game.js';
import { buildView } from './view.js';
export const FIRST_TURN_DELAY = 5000;   // 판 시작 룰렛(약 4.5초)이 끝난 뒤 컴퓨터가 움직이게
export const EVENT_TURN_DELAY = 7000;   // 이벤트 돌림판(결과 보기까지 약 6.5초)
export const LADDER_MS = 5000;   // 사다리 출발 칸 고르는 시간. 지나면 안 고른 사람은 남은 칸에서 무작위
export const INTERRUPT_GRACE_MS = 5000;   // 차례가 시작되고(룰렛이 끝나고) 이만큼은 끼어들기 아이템을 못 씀. 시작하자마자 끊기 방지

export const TURN_LIMIT_RANGE = [10, 600];   // 직접 입력할 수 있는 한 차례 제한시간(초). 0은 제한 없음
export const HAND_SIZES = [7, 10, 12, 14, 16, 18, 20, 22, 24, 26, 28, 30];   // 처음 받는 타일 수. 인원이 많으면 maxHandSize로 줄여서 나눠 준다
export const CHAT_MAX = 80;
// 한 사람이 처음 받는 아이템 수. 서로 다른 아이템만 주니 종류 수가 끝
const ITEM_MAX = Object.keys(ITEMS).length;
export const DRAFT_MS = 20000;   // 판 시작 전 아이템 고르는 시간. 지나면 못 고른 칸은 무작위
const validCount = n => (Number.isInteger(n) && n >= 0 && n <= ITEM_MAX ? n : 0);
export const AWAY_WAIT_MS = 2 * 60 * 1000;   // 제한시간이 없을 때 끊긴 사람 차례를 대신 넘기기까지 기다리는 시간
const validGap = n => Number.isInteger(n) && n >= 1 && n <= EVENT_GAP_MAX ? n : 0;
const validLimit = sec => { const s = Math.round(Number(sec)); return s >= TURN_LIMIT_RANGE[0] && s <= TURN_LIMIT_RANGE[1] ? s : 0; };
export const IN_GAME = -2;   // addHuman 반환값: 게임 중이라 새 사람은 못 들어옴
export const EMOJIS = ['👍', '👏', '😂', '🤣', '😊', '😍', '😎', '🤔', '😮', '😱', '😭', '😡', '🥲', '🤯', '😴', '👀', '🔥', '💯', '🎉', '❤️', '💪', '🙏', '🤝', '⏰'];

export class GameHost {
  /**
   * @param {(seat:number, msg:object)=>void} send   자리 번호에게 메시지 전송
   * @param {{ setTimeout?:Function, clearTimeout?:Function }} timers
   */
  constructor(send, timers = {}) {
    this.send = send;
    // 테스트(node)에서 끊긴 사람 2분 대기 같은 타이머가 프로세스를 붙잡지 않게
    this.setTimeout = timers.setTimeout || ((f, ms) => { const t = setTimeout(f, ms); if (t && t.unref) t.unref(); return t; });
    this.clearTimeout = timers.clearTimeout || (id => clearTimeout(id));
    this.seats = [];       // { name, type:'human'|'cpu', token, connected, level }
    this.game = null;
    this.turnLimit = 30;    // 초, 0 = 없음
    this.touchLimit = null;   // 폰(터치 기기) 사람의 제한시간. null이면 turnLimit과 같게, 0은 없음
    this.handSize = 14;
    this.items = 0;   // 한 사람이 처음 받는 아이템 수(0이면 끔). 판 시작 전에 각자 고른다(seats[].picks)
    this.itemsRandom = false;   // 아이템 랜덤: 켜면 고르기 없이 무작위로 받고 바로 시작
    this.draft = null;   // 아이템 고르는 중 { until, rng, randomFirst }
    this.events = 0;   // 이벤트 룰렛: 몇 바퀴마다(0이면 끔)
    this.chatLog = [];     // { id, seat, name, text, at } 최근 50개
    this.chatSeq = 0;
    this._chatAt = {};
    this.deadline = null;
    this._timer = null;
    this.turnStartedAt = 0;   // 지금 차례가 화면에서 실제로 시작된 시각(룰렛 시간 포함)
    this.round = 0;        // 끝난 판 수
    this.onPersist = null; // 상태가 바뀔 때마다 호출(방장 새로고침 복구용)
  }

  // ---------- 저장·복구 ----------
  /** JSON으로 저장할 수 있는 전체 상태 */
  serialize() {
    return { seats: this.seats, game: this.game, turnLimit: this.turnLimit, touchLimit: this.touchLimit, handSize: this.handSize, items: this.items, itemsRandom: this.itemsRandom, events: this.events, round: this.round, savedAt: Date.now() };
  }
  /** serialize()한 상태로 되살림. 타이머·CPU 차례는 다시 돈다. */
  restore(data) {
    this.seats = data.seats.map(s => ({ ...s, connected: s.type === 'cpu' || s.token === 'host' }));
    this.turnLimit = data.turnLimit || 0; this.touchLimit = data.touchLimit ?? null; this.handSize = data.handSize || 14; this.items = validCount(data.items); this.itemsRandom = !!data.itemsRandom; this.events = validGap(data.events); this.round = data.round || 0;
    this.game = data.game || null;
    if (this.game) this.game.players.forEach((p, i) => { p.connected = this.seats[i].connected; });
    if (this.game && this.game.phase === 'playing') this.afterChange(true); else if (this.game) this.broadcastState(); else this.broadcastLobby();
  }
  persist() { if (this.onPersist) this.onPersist(this.serialize()); }

  // ---------- 로비 ----------
  addHuman(name, token, touch = false) {
    let idx = this.seats.findIndex(s => s.token === token);
    // 다른 브라우저·기기로 다시 들어오면 토큰이 달라지고, 폰에선 옛 연결이 끊긴 걸 늦게 알아채기도 해서 같은 닉네임이면 그 자리를 넘겨준다(방장 자리 제외)
    if (idx < 0) idx = this.seats.findIndex(s => s.type === 'human' && s.token !== 'host' && s.name === name);
    if (idx >= 0) {
      const s = this.seats[idx]; s.token = token; s.connected = true; s.touch = !!touch;   // 다른 기기로 다시 들어오면 그 기기 기준
      if (this.game) { this.game.players[idx].connected = true; this.afterChange(); } else this.broadcastLobby();
      return idx;
    }
    if (this.game) return IN_GAME;
    if (this.seats.length >= 4) return -1;
    this.seats.push({ name, type: 'human', token, connected: true, touch: !!touch });
    this.broadcastLobby();
    return this.seats.length - 1;
  }
  addCpu(level = 'normal') {
    if (this.game || this.seats.length >= 4) return false;
    const n = this.seats.filter(s => s.type === 'cpu').length + 1;
    this.seats.push({ name: level === 'hard' ? `컴퓨터 ${n} (어려움)` : `컴퓨터 ${n}`, type: 'cpu', token: null, connected: true, level: level === 'hard' ? 'hard' : 'normal' });
    this.broadcastLobby(); return true;
  }
  removeSeat(idx) {
    if (this.game || idx === 0) return;
    this.seats.splice(idx, 1); this.broadcastLobby();
  }
  setTurnLimit(sec) { this.turnLimit = validLimit(sec); this.broadcastLobby(); }
  setTouchLimit(sec) { this.touchLimit = sec == null ? null : validLimit(sec); this.broadcastLobby(); }
  /** 기기를 잘못 알아봤을 때 방장이 PC·폰을 바꿔 준다 */
  setTouch(seat, on) { const s = this.seats[seat]; if (this.game || !s || s.type !== 'human') return; s.touch = !!on; this.broadcastLobby(); }
  /** 그 자리 사람의 한 차례 제한시간(초, 0은 없음) */
  limitFor(seat) { const s = this.seats[seat]; return s && s.touch && this.touchLimit != null ? this.touchLimit : this.turnLimit; }
  setItems(n) { if (this.game) return; this.items = validCount(n); this.broadcastLobby(); }
  setItemsRandom(on) { if (this.game) return; this.itemsRandom = !!on; this.broadcastLobby(); }
  draftKeys() { return itemKeysFor({ timed: this.turnLimit > 0 || this.touchLimit > 0 }); }
  /** 아이템 고르기: 고른 것(최대 한 사람 몫)과 레디. 사람이 다 레디하면 바로 시작 */
  pick(seat, items, ready) {
    const s = this.seats[seat], keys = this.draftKeys();
    if (!this.draft || !s || s.type !== 'human') return { ok: false, error: '지금은 아이템을 고를 때가 아니에요.' };
    if (!Array.isArray(items) || new Set(items).size !== items.length || items.length > this.items || items.some(k => !keys.includes(k))) return { ok: false, error: `서로 다른 아이템을 ${this.items}개까지 고를 수 있어요.` };
    s.picks = items.slice(); s.ready = !!ready;
    if (this.seats.every(x => x.type !== 'human' || x.ready)) this.finishDraft();
    else this.broadcastLobby();
    return { ok: true };
  }
  finishDraft() {
    if (!this.draft) return;
    const { rng, randomFirst } = this.draft;
    this.clearTimeout(this._draftTimer);
    this.draft = null;
    if (this.seats.length < 2) { this.broadcastLobby(); return; }   // 고르는 사이 나가서 혼자 남으면 대기방으로
    this.launch(rng, randomFirst);
  }
  setEvents(n) { if (this.game) return; this.events = validGap(n); this.broadcastLobby(); }
  setHandSize(n) { if (this.game) return; this.handSize = HAND_SIZES.includes(n) ? n : 14; this.broadcastLobby(); }
  lobbyState() {
    return { t: 'lobby', players: this.seats.map(s => ({ name: s.name, type: s.type, connected: s.connected, wins: s.wins || 0, touch: !!s.touch, ready: !!s.ready })), turnLimit: this.turnLimit, touchLimit: this.touchLimit, handSize: this.handSize, items: this.items, itemsRandom: this.itemsRandom, events: this.events,
      draft: this.draft ? { remaining: Math.max(0, this.draft.until - Date.now()), count: this.items, keys: this.draftKeys() } : null };
  }
  broadcastLobby() { const l = this.lobbyState(); this.seats.forEach((s, i) => s.type === 'human' && this.send(i, l)); this.persist(); }

  canStart() { return !this.game && !this.draft && this.seats.length >= 2 && this.seats.length <= 4; }
  /** 아이템이 켜져 있으면 먼저 DRAFT_MS 동안 각자 고르고(레디), 꺼져 있거나 아이템 랜덤이면 바로 시작 */
  start(rng, randomFirst = false) {
    if (!this.canStart()) return false;
    this.seats.forEach(s => { s.picks = []; s.ready = false; });
    if (this.items > 0 && !this.itemsRandom) {
      this.draft = { until: Date.now() + DRAFT_MS, rng, randomFirst };
      this._draftTimer = this.setTimeout(() => this.finishDraft(), DRAFT_MS);
      this.broadcastLobby();
      return true;
    }
    this.launch(rng, randomFirst);
    return true;
  }
  launch(rng, randomFirst) {
    const totals = this._totals || [];
    const first = randomFirst ? Math.floor(Math.random() * this.seats.length) : 0;
    this.game = createGame(this.seats.map((s, i) => ({ name: s.name, type: s.type, level: s.level, total: totals[i] || 0, wins: s.wins || 0, items: s.picks || [] })), rng, { round: this.round + 1, first, handSize: this.handSize, items: this.items > 0, itemCount: this.items, timed: this.turnLimit > 0 || this.touchLimit > 0, events: this.events > 0, eventEvery: this.events, chooseLadder: true });
    this.game.players.forEach((p, i) => { p.connected = this.seats[i].connected; });
    this.seats.forEach(s => { s.picks = []; s.ready = false; });
    this.afterChange(true);
  }
  /** 판이 끝난 뒤 같은 사람들로 다음 판. 누적 점수는 이어진다. */
  rematch(rng, randomFirst = false) {
    if (!this.game || this.game.phase !== 'over') return false;
    this._totals = this.game.players.map(p => p.total);
    this.game.players.forEach((p, i) => { this.seats[i].wins = p.wins || 0; });
    this.round += 1;
    this.game = null;
    return this.start(rng, randomFirst);
  }

  // ---------- 접속 ----------
  disconnect(seat) {
    const s = this.seats[seat]; if (!s) return;
    s.connected = false;
    if (!this.game) { this.seats.splice(seat, 1); this.broadcastLobby(); return; }
    this.game.players[seat].connected = false;
    if (this.game.phase === 'playing' && this.game.turn === seat) this.awayDraw();
    this.afterChange();
  }

  // ---------- 행동 ----------
  /** @returns {{ok:boolean, error?:string}} */
  applyAction(seat, a) {
    const g = this.game;
    if (!a || typeof a !== 'object') return { ok: false, error: '잘못된 요청' };
    if (a.type === 'react') return this.react(seat, a.emoji);
    if (a.type === 'chat') return this.chat(seat, a.text);
    if (a.type === 'pick') return this.pick(seat, a.items, a.ready);
    if (!g || g.phase !== 'playing') return { ok: false, error: '게임이 진행 중이 아닙니다.' };
    if (g.ladderPick) {
      if (a.type !== 'ladder') return { ok: false, error: '🪜 사다리 출발 칸을 고르는 중이에요.' };
      const r = pickLadder(g, seat, a.col);
      if (!r.ok) return r;
      if (g.players.every((p, i) => p.type === 'cpu' || p.connected === false || g.ladderPick.picks[i] != null)) this.endLadder();
      else this.broadcastState();
      return r;
    }
    if (a.type === 'item') return this.item(seat, a);
    if (g.turn !== seat) return { ok: false, error: '내 차례가 아닙니다.' };
    let turnEnded = false;
    switch (a.type) {
      case 'move': {
        if (!Array.isArray(a.ids) || !a.to || !['rack', 'set', 'new'].includes(a.to.kind)) return { ok: false, error: '잘못된 요청' };
        if (a.to.kind === 'rack') {
          const snap = new Set(g.snapshot.rack.map(t => t.id));
          if (!a.ids.every(id => snap.has(id))) return { ok: false, error: '이번 차례에 내가 낸 타일만 다시 가져올 수 있어요.' };
        }
        if (a.to.kind === 'set' && !(Number.isInteger(a.to.index) && a.to.index >= 0 && a.to.index < g.table.length)) return { ok: false, error: '잘못된 세트' };
        if (a.to.kind !== 'rack' && (g.frozen || []).some(id => a.ids.includes(id))) return { ok: false, error: '🧊 언 타일은 이번 차례에 못 내요.' };
        moveTiles(g, a.ids, a.to, { splitGaps: !!a.splitGaps }); break;
      }
      case 'reset': resetTurn(g); break;
      case 'undo': if (!undoMove(g)) return { ok: false, error: '되돌릴 수가 없어요.' }; break;
      case 'draw': drawTile(g); turnEnded = true; break;
      case 'end': { const r = endTurn(g); if (!r.ok) return { ok: false, error: r.reason }; turnEnded = true; break; }
      default: return { ok: false, error: '알 수 없는 행동' };
    }
    this.afterChange(turnEnded);
    return { ok: true };
  }

  /** 아이템: 내 차례 아이템과, 남의 차례에 끼어드는 아이템(차례 시작 직후엔 못 씀) */
  item(seat, a) {
    const g = this.game, it = Object.hasOwn(ITEMS, a.item) ? ITEMS[a.item] : null;
    if (a.target != null && !(Number.isInteger(a.target) && a.target >= 0 && a.target < g.players.length)) return { ok: false, error: '누구에게 쓸지 골라 주세요.' };
    if (it && it.when === 'theirs' && g.turn !== seat) {
      const wait = this.turnStartedAt + INTERRUPT_GRACE_MS - Date.now();
      if (wait > 0) return { ok: false, error: `상대 차례가 시작되고 조금 뒤에 쓸 수 있어요 (${Math.ceil(wait / 1000)}초 남음).` };
    }
    const r = useItem(g, seat, a.item, { target: a.target, give: a.give, tiles: a.tiles, color: a.color, num: a.num, timed: !!this.deadline });
    if (r.halve) this.runTimer(Math.floor((this.deadline - Date.now()) / 2));
    if (r.extend) this.runTimer(this.deadline - Date.now() + 30000);
    this.afterChange(!!r.turnEnded);   // 실패해도(숫자·색 바꾸기 헛걸음) 이번 차례 사용 여부가 바뀔 수 있다
    return r;
  }

  /** 이모지 반응: 차례와 무관, 자리마다 1.5초에 한 번 */
  react(seat, emoji) {
    const g = this.game; const s = this.seats[seat];
    if (!g || !s || !EMOJIS.includes(emoji)) return { ok: false, error: '보낼 수 없는 반응' };
    const now = Date.now();
    if (s.lastReact && now - s.lastReact < 1500) return { ok: true };
    s.lastReact = now;
    g.reaction = { seat, name: s.name, emoji, at: now };
    this.broadcastState();
    return { ok: true };
  }

  /** 채팅: 로비·게임·결과 화면 어디서나. 자리마다 0.5초에 한 번 */
  chat(seat, text) {
    const name = (this.seats[seat] || {}).name;
    text = String(text == null ? '' : text).replace(/\s+/g, ' ').trim().slice(0, CHAT_MAX);
    if (!name || !text) return { ok: false, error: '보낼 내용이 없어요.' };
    const now = Date.now();
    if (now - (this._chatAt[seat] || 0) < 500) return { ok: false, error: '너무 빨리 보내고 있어요.' };
    this._chatAt[seat] = now;
    this.chatLog.push({ id: ++this.chatSeq, name, text });
    if (this.chatLog.length > 50) this.chatLog.shift();
    this.broadcastChat();
    return { ok: true };
  }
  broadcastChat() {
    const m = { t: 'chat', items: this.chatLog };
    this.seats.forEach((s, i) => s.type === 'human' && this.send(i, m));
  }

  // ---------- 턴 진행 ----------
  afterChange(newTurn = false) {
    const g = this.game;
    if (g.ladderPick) return this.waitLadder();
    if (newTurn) {
      this.turnStartedAt = Date.now() + (g.turnNo === 0 ? FIRST_TURN_DELAY : g.event && g.event.from === g.turnNo ? EVENT_TURN_DELAY : 0);
      this.armTimer();
    }
    this.broadcastState();
    if (g.phase !== 'playing') { this.clearTimer(); return; }
    const p = current(g);
    if (newTurn && p.type === 'cpu') {
      // 판 시작·이벤트 룰렛이 도는 중이면 끝날 때까지 기다림
      const wait = g.turnNo === 0 ? FIRST_TURN_DELAY : g.event && g.event.from === g.turnNo ? EVENT_TURN_DELAY : 800;
      this.setTimeout(() => { if (g.phase === 'playing' && current(g) === p) { runCpuTurn(g); this.afterChange(true); } }, wait);
    } else if (newTurn && p.connected === false) this.awayDraw();
  }
  /** 사다리 출발 칸 고르는 동안은 차례 시계·컴퓨터를 멈추고 LADDER_MS 뒤에 마저 정한다(방장 새로고침으로 되살아나도 다시 잼) */
  waitLadder() {
    const g = this.game, L = g.ladderPick;
    if (this._ladderFor !== L) {
      this._ladderFor = L;
      this.clearTimer(); this.deadline = null;
      this.ladderUntil = Date.now() + LADDER_MS;
      this.setTimeout(() => { if (this.game === g && g.ladderPick === L) this.endLadder(); }, LADDER_MS);
    }
    this.broadcastState();
  }
  endLadder() { finishLadder(this.game); this.afterChange(true); }
  /** 끊긴 사람 차례: 폰에서 잠깐 다른 앱을 봐도 차례가 날아가지 않게 기다리다가, 그래도 안 오면 대신 뽑는다. 제한시간이 있으면 그 타이머에 맡긴다 */
  awayDraw() {
    if (this.limitFor(this.game.turn)) return;
    const g = this.game, p = current(g), no = g.turnNo;
    this.setTimeout(() => {
      if (this.game !== g || g.phase !== 'playing' || g.turnNo !== no || current(g) !== p || p.connected !== false) return;
      g.log.push(`${p.name} 연결이 끊겨 대신 한 장 뽑음`);
      drawTile(g); this.afterChange(true);
    }, AWAY_WAIT_MS);
  }
  armTimer() {
    this.clearTimer();
    const g = this.game;
    const limit = this.limitFor(g.turn);
    if (!limit || current(g).type === 'cpu') { this.deadline = null; return; }
    this.runTimer(limit * (g.timeCut ? 500 : 1000) + (g.event && g.event.from === g.turnNo ? EVENT_TURN_DELAY : 0));   // 이벤트 룰렛 보는 시간만큼 더 줌
  }
  /** 지금 차례가 ms 뒤에 끝나게(시간 도둑도 이걸로 줄인다) */
  runTimer(ms) {
    this.clearTimer();
    this.deadline = Date.now() + ms;
    const seat = this.game.turn;
    this._timer = this.setTimeout(() => {
      if (this.game.phase === 'playing' && this.game.turn === seat) {
        this.game.log.push(`${current(this.game).name} 시간이 지나 자동으로 한 장 뽑음`);
        drawTile(this.game); this.afterChange(true);
      }
    }, ms);
  }
  clearTimer() { if (this._timer) this.clearTimeout(this._timer); this._timer = null; }
  broadcastState() {
    // 시계가 다른 폰끼리 어긋나지 않게 절대 시각 대신 '남은 ms'를 보낸다
    const extra = { remaining: this.deadline ? Math.max(0, this.deadline - Date.now()) : null, ladderLeft: this.game.ladderPick ? Math.max(0, this.ladderUntil - Date.now()) : null };
    this.seats.forEach((s, i) => {
      if (s.type !== 'human') return;
      this.send(i, { t: 'state', view: buildView(this.game, i, extra) });
    });
    this.persist();
  }
}
