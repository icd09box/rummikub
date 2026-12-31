import { createGame, current, moveTiles, endTurn, drawTile, resetTurn, undoMove, MIN_PLAYERS, MAX_PLAYERS, runCpuTurn, maxHandSize, ITEMS, EVENTS, ladderWalk, LADDER_ROWS, tileLabel, COLOR_KO, tableSetKey } from './game.js';
import { analyzeSet, COLORS, canExtend, offendingTiles } from './rules.js';
import { EMOJIS } from './host.js';
import { buildView } from './view.js';
import { planCpuTurn } from './cpu.js';
import { HostSession, ClientSession, makeToken, makeCode, loadHostSave, clearHostSave } from './net.js';
import { goTo, takeHandoff } from './handoff.js';

const $ = id => document.getElementById(id);
const screens = ['setup', 'lobby', 'handoff', 'game', 'over'];
function show(name) {
  for (const s of screens) $(s).classList.toggle('hidden', s !== name); document.body.classList.toggle('in-game', name === 'game'); document.body.classList.toggle('not-setup', name !== 'setup');
  if (name === 'game') armBackTrap();
  if (name === 'setup') resetChat();
  const online = session && mode !== 'local';
  $('chatBtn').classList.toggle('hidden', !(online && name !== 'setup' && (name !== 'lobby' || isWide())));   // 폰 대기방은 화면 안에 대화 칸이 있다
  // PC는 오른쪽에 작은 채팅창을 띄워 둔다(✕로 접으면 기억)
  if (online && (name === 'lobby' || name === 'game') && isWide() && !prefs.chatMin && !chatOpen()) toggleChat(true, false);
}
// 실제로 보이는 높이. 100dvh는 안드로이드 하단 내비게이션 바까지 포함하는 경우가 있다
function setAppH() { document.documentElement.style.setProperty('--app-h', Math.round(window.visualViewport ? visualViewport.height : innerHeight) + 'px'); }
setAppH(); addEventListener('resize', setAppH); window.visualViewport && visualViewport.addEventListener('resize', setAppH);
function esc(s) { return String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

// 폰·태블릿(손가락으로 조작)은 타일 옮기기가 느려서 방장이 제한시간을 따로 줄 수 있다
const IS_TOUCH = !!(window.matchMedia && matchMedia('(pointer: coarse)').matches);
let mode = 'local';        // local | host | client
// 판 시작·방 만들기·입장마다 올린다. 방장 이어하기는 session이 대입되기 전에 첫 화면이 와서 session.code로는 같은 판을 못 알아본다
let playNo = 0;
let session = null;        // HostSession | ClientSession
let game = null;           // local 모드 전용
let view = null;           // 현재 화면 상태
let selected = new Set();
let lastHumanShown = -1;
let sortMode = 'num';        // num | color
let freeLayout = { groups: [], bottom: [] };   // 묶음 칸 배치(타일 id). groups = 위 묶음 칸들
let pendingPlace = null;    // 바닥→내 타일로 가져올 때 놓을 자리
let rackZoned = false;      // 내 타일 칸이 위(묶음)·아래 두 구역으로 나뉘어 있는지
let lastTap = {};           // 두 번 클릭 판정용 { id, at }
let countdownTimer = null;
let countdownAt = null;           // 지금 세고 있는 마감 시각
let viewDeadline = null;          // 받은 view 기준 마감 시각. 화면만 다시 그릴 땐 이 값을 써야 남은 시간이 처음으로 안 돌아간다
let suggestIds = new Set();  // 추천으로 깜빡일 타일
let lastMoved = new Set();   // 직전 조작으로 옮긴 타일 id (놓은 곳 강조용)
let lastMovedAt = 0;
let tidy = false;            // 바닥 묶음을 정렬해서 보기(내 화면만)
let wasMyTurn = false;       // 내 차례 알림용
let shownTurnNo = 0;         // 상대 수 애니메이션을 한 번만
let prefs = { symbols: false, alert: true, pinpoint: true, rows: 'one', local: false, light: false, zones: true };
let lastOneWarned = new Set();   // 마지막 한 장 경고를 사람마다 한 번만
let warned10 = false;             // 10초 경고음 한 번만
let rackCollapsed = false;
let lastReactionAt = 0;
let localHand = 14;          // 같은 기기 모드에서 처음 받는 타일 수
try { prefs = { ...prefs, ...JSON.parse(localStorage.getItem('rummi-prefs') || '{}') }; } catch {}
function savePrefs() { try { localStorage.setItem('rummi-prefs', JSON.stringify(prefs)); } catch {} }
document.body.classList.toggle('symbols', prefs.symbols);
document.body.classList.toggle('light', prefs.light);

// ===== 상단 알림 띠 =====
let noticeTimer = null;
function showNotice(text, btn = null, onBtn = null, autoHideMs = 0) {
  $('noticeText').textContent = text;
  $('noticeBtn').classList.toggle('hidden', !btn); $('noticeBtn').textContent = btn || '';
  $('noticeBtn').onclick = () => { hideNotice(); onBtn && onBtn(); };
  $('notice').classList.remove('hidden');
  clearTimeout(noticeTimer);
  if (autoHideMs) noticeTimer = setTimeout(hideNotice, autoHideMs);
}
function hideNotice() { $('notice').classList.add('hidden'); clearTimeout(noticeTimer); }
$('noticeClose').addEventListener('click', hideNotice);

// ========== 설정 화면 ==========
document.querySelectorAll('.tab').forEach(btn => btn.addEventListener('click', () => {
  document.querySelectorAll('.tab').forEach(b => b.classList.toggle('active', b === btn));
  document.querySelectorAll('.tabpane').forEach(p => p.classList.toggle('hidden', p.id !== btn.dataset.pane));
}));

function renderSetupRows() {
  const n = Number($('playerCount').value);
  const rows = $('playerRows'); rows.innerHTML = '';
  for (let i = 0; i < n; i++) {
    const row = document.createElement('div'); row.className = 'player-row';
    row.innerHTML = `<span>${i + 1}</span><input type="text" placeholder="플레이어 ${i + 1}" maxlength="10" data-name>
      <select data-type><option value="human">사람</option><option value="cpu">컴퓨터</option><option value="hard">컴퓨터(어려움)</option></select>`;
    rows.appendChild(row);
  }
}
$('playerCount').addEventListener('change', renderSetupRows);
$('startBtn').addEventListener('click', () => {
  const defs = [...$('playerRows').children].map((row, i) => ({
    name: row.querySelector('[data-name]').value.trim() || `플레이어 ${i + 1}`,
    type: row.querySelector('[data-type]').value === 'human' ? 'human' : 'cpu',
    level: row.querySelector('[data-type]').value === 'hard' ? 'hard' : 'normal',
  }));
  if (defs.length < MIN_PLAYERS || defs.length > MAX_PLAYERS) return;
  localHand = Number($('localHandSize').value) || 14;
  mode = 'local'; playNo++; game = createGame(defs, Math.random, { first: Math.floor(Math.random() * defs.length), handSize: localHand }); selected.clear(); lastHumanShown = -1;
  showRoulette(game.players.map(p => p.name), game.turn, localFlow);
});

function startHost(name, restore = null, code = null) {
  mode = 'host'; playNo++; selected.clear(); customTurn = false; customEvents = false; customItems = false;
  $('lobbyCode').textContent = '연결 중…'; $('qr').innerHTML = '';
  show('lobby');
  try {
    session = new HostSession({
      name, restore, code: restore ? null : (code || (loadRoomPref().host || {}).code), touch: IS_TOUCH,
      onIdle: () => {
        showNotice('30분 동안 아무 움직임이 없어요. 2분 뒤에 방을 닫아요.', '계속하기', () => session && session.touch());
        setTimeout(() => { if (session && Date.now() - session.lastActive >= 30 * 60 * 1000) { session.destroy(); session = null; view = null; hideNotice(); show('setup'); checkResume(); } }, 2 * 60 * 1000);
      },
      onReady: code => {
        $('lobbyCode').textContent = code; saveRoomPref('host', code, name);
        const link = `${location.origin}${location.pathname}?room=${code}`;
        $('lobbyLink').textContent = link; renderQr(link);
      },
      onLobby: renderLobby,
      onState: onView,
      onChat,
      onError: msg => flash(msg),
      onStatus: st => setNetStatus(st),
    });
  } catch (e) { alert(e.message); show('setup'); return; }
  if (!restore) { renderLobby(session.host.lobbyState()); show('lobby'); }   // 이어하기는 생성 중에 이미 게임 화면을 그렸다
}
// 다른 탭의 '이어하기' 물음에 답하기
if ('BroadcastChannel' in window) {
  const hostCh = new BroadcastChannel('rummi-host');
  hostCh.onmessage = e => { if (e.data && e.data.t === 'ask' && session && mode === 'host' && session.code === e.data.code) hostCh.postMessage({ t: 'have', code: session.code }); };
}
function renderQr(link) {
  const box = $('qr'); box.innerHTML = '';
  if (typeof QRCode === 'undefined') return;
  try { new QRCode(box, { text: link, width: 140, height: 140, colorDark: '#000000', colorLight: '#ffffff', correctLevel: QRCode.CorrectLevel.M }); } catch {}
}
// 방장 새로고침 복구: 저장된 판이 있으면 '이어하기' 상자
function checkResume() {
  const save = loadHostSave();
  $('resumeBox').classList.toggle('hidden', !save);
  if (!save) return;
  const st = save.state;
  $('resumeInfo').textContent = `방 ${save.code} · ${st.seats.map(x => x.name).join(', ')} · ${st.game ? st.game.round || 1 : 1}판째`;
  $('resumeBtn').onclick = () => {
    // 다른 탭에서 이미 같은 방을 열어 두었는지 먼저 확인
    if ('BroadcastChannel' in window) {
      const ch = new BroadcastChannel('rummi-host'); let taken = false;
      ch.onmessage = e => { if (e.data && e.data.t === 'have' && e.data.code === save.code) taken = true; };
      ch.postMessage({ t: 'ask', code: save.code });
      setTimeout(() => { ch.close(); if (taken) showNotice('이 방이 다른 탭에서 이미 열려 있어요. 그 탭에서 계속하세요.', null, null, 6000); else startHost(save.name || '방장', save); }, 300);
    } else startHost(save.name || '방장', save);
  };
  $('resumeDrop').onclick = () => { clearHostSave(); checkResume(); };
}

$('hostBtn').addEventListener('click', () => startHost($('hostName').value.trim() || '방장'));
let joinTries = 2;   // 1v1에서 같이 넘어온 참가자는 방장이 열릴 때까지 몇 번 더 찾는다
$('joinBtn').addEventListener('click', () => {
  const code = $('joinCode').value.trim().toUpperCase();
  const name = $('joinName').value.trim() || '손님';
  if (code.length < 4) return;
  mode = 'client'; playNo++; selected.clear();
  let token = null;
  try { token = sessionStorage.getItem('rummi-token-' + code); } catch {}
  if (!token) { token = makeToken(); try { sessionStorage.setItem('rummi-token-' + code, token); } catch {} }
  $('lobbyCode').textContent = code; $('lobbyLink').textContent = ''; $('qr').innerHTML = '';
  try { sessionStorage.setItem('rummi-last-join', JSON.stringify({ code, name })); } catch {}
  saveRoomPref('join', code, name);
  $('lobbyStatus').textContent = '방에 들어가는 중…'; $('lobbyPlayers').innerHTML = ''; $('turnLimitView').textContent = '';
  show('lobby');
  session = new ClientSession({
    code, name, token, touch: IS_TOUCH, tries: joinTries,
    onGoto: msg => { forgetJoin(); goTo(msg.app, 'join', msg.code, name); },
    onVersion: () => showNotice('방장과 앱 버전이 달라요. 새로고침하면 맞춰져요.', '새로고침', () => location.reload()),
    onJoined: () => { $('lobbyStatus').textContent = '들어왔어요. 방장이 시작하길 기다리는 중…'; },
    onLobby: renderLobby,
    onState: onView,
    onChat,
    onError: msg => { $('lobbyStatus').textContent = msg; flash(msg); },
    onClosed: msg => { forgetJoin(); session = null; view = null; clearInterval(countdownTimer); countdownAt = null; document.title = '루미큐브'; $('status').textContent = ''; $('timer').textContent = ''; show('setup'); showNotice(msg, null, null, 8000); },
  });
  show('lobby');
});
$('leaveBtn').addEventListener('click', () => { forgetJoin(); session && session.destroy(); session = null; show('setup'); });
$('copyLinkBtn').addEventListener('click', async () => {
  const link = $('lobbyLink').textContent || `${location.origin}${location.pathname}?room=${$('lobbyCode').textContent}`;
  try { await navigator.clipboard.writeText(link); $('copyLinkBtn').textContent = '복사됨!'; } catch { $('copyLinkBtn').textContent = '길게 눌러 복사'; }
  setTimeout(() => { $('copyLinkBtn').textContent = '링크 복사'; }, 1500);
});
if (navigator.share) {
  $('shareBtn').classList.remove('hidden');
  $('shareBtn').addEventListener('click', () => {
    const link = $('lobbyLink').textContent || `${location.origin}${location.pathname}?room=${$('lobbyCode').textContent}`;
    navigator.share({ title: '루미큐브 같이 해요', text: `방 코드 ${$('lobbyCode').textContent}`, url: link }).catch(() => {});
  });
}

// 둘이 늘 같이 하는 경우가 많아, 방장은 지난번 코드로 다시 열고 참가자는 지난번 코드·이름이 채워진 채 시작한다
function loadRoomPref() { try { return JSON.parse(localStorage.getItem('rummi-room') || 'null') || {}; } catch { return {}; } }
function saveRoomPref(role, code, name) { const p = loadRoomPref(); p[role] = { code, name }; p.last = role; try { localStorage.setItem('rummi-room', JSON.stringify(p)); } catch {} }
const roomPref = loadRoomPref();
if (roomPref.host) { $('hostName').value = roomPref.host.name || ''; $('hostCodeNote').textContent = `지난번과 같은 방 코드 ${roomPref.host.code}로 열려요. 상대는 같은 코드로 들어오면 돼요.`; $('hostCodeNote').classList.remove('hidden'); }
if (roomPref.join) { $('joinCode').value = roomPref.join.code; $('joinName').value = roomPref.join.name; }
if (roomPref.last === 'join') document.querySelector('[data-pane="paneJoin"]').click();
// URL ?room=CODE 로 들어오면 참가 탭 자동 선택
const roomParam = new URLSearchParams(location.search).get('room');
const handoff = takeHandoff('rummikub');   // 1v1에서 같이 넘어왔으면 파일 맨 끝에서 바로 방을 열거나 들어간다
if (roomParam) { $('joinCode').value = roomParam.toUpperCase(); document.querySelector('[data-pane="paneJoin"]').click(); }
else if (!handoff) {
  // 참가자가 새로고침한 경우: 직전 방으로 자동 재입장(나가기를 누른 경우엔 기록이 지워져 있음)
  try { const j = JSON.parse(sessionStorage.getItem('rummi-last-join') || 'null'); if (j) { $('joinCode').value = j.code; $('joinName').value = j.name; document.querySelector('[data-pane="paneJoin"]').click(); setTimeout(() => $('joinBtn').click(), 50); } } catch {}
}
function forgetJoin() { try { sessionStorage.removeItem('rummi-last-join'); } catch {} }
// 게임 중 탭을 닫거나 새로고침하면 확인
window.addEventListener('beforeunload', e => { if (view && view.phase === 'playing') { e.preventDefault(); e.returnValue = ''; } });
// 게임 중 뒤로 가기(폰 스와이프 포함)는 바로 나가지 않고 묻는다: 게임 화면에 들어오면 기록을 하나 끼워 두고, 그게 빠지면 다시 끼우고 물음
let backTrap = false;
function armBackTrap() { if (backTrap) return; history.pushState({ rummiTrap: true }, ''); backTrap = true; }
window.addEventListener('popstate', () => {
  if (!backTrap) return;
  backTrap = false;
  if (!(view && view.phase === 'playing')) { history.back(); return; }   // 게임이 끝났으면 원래 뒤로 가기대로
  armBackTrap();
  askLeave();
});
function askLeave() {
  if ($('leaveAsk')) return;
  const note = mode === 'host' ? '나가면 방이 닫혀요.' : mode === 'client' ? '나가면 내 자리가 비어요.' : '지금 판은 사라져요.';
  const box = document.createElement('div'); box.id = 'leaveAsk'; box.className = 'modal';
  box.innerHTML = `<div class="modal-box leave-ask"><h3>정말 뒤로 가시겠어요?</h3><p>게임 중이에요. ${note}</p><div class="leave-btns"><button data-a="stay" class="primary">계속하기</button><button data-a="leave" class="ghost-btn">나가기</button></div></div>`;
  box.addEventListener('click', e => {
    const a = e.target.closest('[data-a]');
    if (e.target !== box && !a) return;
    box.remove();
    if (a && a.dataset.a === 'leave') goSetup();
  });
  document.body.appendChild(box);
}

// ========== 로비 ==========
function renderLobby(lobby) {
  const isHost = mode === 'host';
  $('lobbyPlayers').innerHTML = lobby.players.map((p, i) => `
    <div class="p">
      <span>${i + 1}. ${esc(p.name)}${p.type === 'cpu' ? ' <small>컴퓨터</small>' : isHost ? ` <button class="mini dev" data-dev="${i}" title="PC·폰 바꾸기">${p.touch ? '📱' : '💻'}</button>` : ` <small>${p.touch ? '📱' : '💻'}</small>`}${p.wins ? ` <span class="wins">🏆${Number(p.wins) || 0}</span>` : ''}${p.connected ? '' : ' <small>(끊김)</small>'}</span>
      ${isHost && i > 0 ? `<button class="mini" data-remove="${i}">내보내기</button>` : ''}
    </div>`).join('');
  $('lobbyPlayers').querySelectorAll('[data-remove]').forEach(b => b.addEventListener('click', () => session.removeSeat(Number(b.dataset.remove))));
  $('lobbyPlayers').querySelectorAll('[data-dev]').forEach(b => b.addEventListener('click', () => { const i = Number(b.dataset.dev); session.setTouch(i, !lobby.players[i].touch); }));
  $('hostControls').classList.toggle('hidden', !isHost);
  const preset = [0, 30, 60, 120].includes(lobby.turnLimit) && !customTurn;
  $('turnLimit').value = preset ? String(lobby.turnLimit) : 'custom';
  $('turnLimitCustom').classList.toggle('hidden', preset);
  if (!preset && lobby.turnLimit && document.activeElement !== $('turnLimitCustom')) $('turnLimitCustom').value = lobby.turnLimit;
  const tPreset = !customTouch && (lobby.touchLimit == null || [0, 30, 60, 90, 120, 180].includes(lobby.touchLimit));
  $('touchLimit').value = tPreset ? (lobby.touchLimit == null ? 'same' : String(lobby.touchLimit)) : 'custom';
  $('touchLimitCustom').classList.toggle('hidden', tPreset);
  if (!tPreset && lobby.touchLimit && document.activeElement !== $('touchLimitCustom')) $('touchLimitCustom').value = lobby.touchLimit;
  $('handSize').value = String(lobby.handSize || 14);
  const items = lobby.items || 0;
  const iPreset = !customItems && [0, 1, 2, 3, 4].includes(items);
  $('itemCount').value = iPreset ? String(items) : 'custom';
  $('itemCustom').classList.toggle('hidden', iPreset);
  if (!iPreset && items && document.activeElement !== $('itemCustom')) $('itemCustom').value = items;
  $('itemRandom').checked = !!lobby.itemsRandom;
  $('itemRandom').disabled = !items;   // 아이템이 없음이면 고를 것도 없다
  const ePreset = !customEvents && [0, 3, 5, 7, 10].includes(lobby.events || 0);
  $('eventsMode').value = ePreset ? String(lobby.events || 0) : 'custom';
  $('eventsCustom').classList.toggle('hidden', ePreset);
  if (!ePreset && lobby.events && document.activeElement !== $('eventsCustom')) $('eventsCustom').value = lobby.events;
  const hand = lobby.handSize || 14, cap = maxHandSize(Math.max(2, lobby.players.length));
  const sec = s => (s ? `${s}초` : '없음');
  const limits = lobby.touchLimit == null || lobby.touchLimit === lobby.turnLimit ? (lobby.turnLimit ? `턴 제한 ${lobby.turnLimit}초` : '턴 제한 없음') : `턴 제한 💻 ${sec(lobby.turnLimit)} · 📱 ${sec(lobby.touchLimit)}`;
  $('turnLimitView').textContent = `${limits} · 처음 타일 ${hand}장${hand > cap ? ` (${lobby.players.length}명이라 ${cap}장씩)` : ''}${items ? ` · 아이템 ${items}개씩(${lobby.itemsRandom ? '무작위로 받음' : '판 시작 전에 각자 고름'})` : ''}${lobby.events ? ` · 이벤트 룰렛 ${lobby.events}바퀴마다` : ''}`;
  if (isHost) {
    const n = lobby.players.length;
    $('lobbyStart').disabled = n < 2;
    $('addCpuBtn').disabled = n >= 4;
    $('toDuoBtn').classList.toggle('hidden', lobby.players.filter(p => p.type !== 'cpu').length > 2);
    $('lobbyStatus').textContent = n < 2 ? '같이 할 사람을 기다리는 중 (2~4명)' : `${n}명 모였어요. 시작할 수 있어요`;
  }
  renderDraft(lobby.draft, lobby.players);
  renderLadderPick(null);
}
// ========== 아이템 고르기(판 시작 전, 방장이 정한 시간 안에 각자 고르고 레디) ==========
let draftPicks = [], draftReady = false, draftUntil = 0, draftTick = null, draftInfo = '';
function renderDraft(d, players) {
  let box = $('draftBox');
  if (!d) { if (box) box.remove(); clearInterval(draftTick); draftTick = null; return; }
  if (!box) {
    draftPicks = []; draftReady = false; draftInfo = '';
    box = document.createElement('div'); box.id = 'draftBox'; box.className = 'modal draft';
    document.body.appendChild(box);
    box.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.k) {
        const k = b.dataset.k, it = ITEMS[k];
        if (draftPicks.includes(k)) draftPicks = draftPicks.filter(x => x !== k);
        else if (draftPicks.length >= box._count) { draftInfo = `${box._count}개까지 고를 수 있어요. 고른 걸 눌러 빼고 바꾸세요.`; return paintDraft(box); }
        else draftPicks.push(k);
        draftInfo = `${it.icon} ${it.name}: ${it.desc}`;
      } else if (b.classList.contains('draft-ready')) draftReady = !draftReady;
      session.dispatch({ type: 'pick', items: draftPicks, ready: draftReady });
      paintDraft(box);
    });
    draftTick = setInterval(() => { const el = box.querySelector('.draft-left'); if (el) el.textContent = Math.max(0, Math.ceil((draftUntil - Date.now()) / 1000)); }, 250);
  }
  draftUntil = Date.now() + d.remaining;
  box._count = Number(d.count) || 0; box._keys = d.keys; box._players = players;
  paintDraft(box);
}
function paintDraft(box) {
  const chips = side => box._keys.filter(k => ITEMS[k].side === side).map(k => { const it = ITEMS[k]; return `<button class="draft-item ${side}${draftPicks.includes(k) ? ' on' : ''}" data-k="${k}" title="${esc(it.desc)}"${draftReady ? ' disabled' : ''}>${it.icon} ${esc(it.name)}</button>`; }).join('');
  const who = box._players.filter(p => p.type === 'human').map(p => `<span>${esc(p.name)} ${p.ready ? '✅' : '⏳'}</span>`).join('');
  box.innerHTML = `<div class="modal-box"><h3>🎒 아이템 고르기 <small><span class="draft-left">${Math.max(0, Math.ceil((draftUntil - Date.now()) / 1000))}</span>초</small></h3>
    <p class="muted small">${box._count}개까지 골라요. 시간이 지나면 못 고른 칸은 무작위로 채워요.</p>
    <div class="draft-head">⚔️ 공격</div><div class="draft-grid">${chips('atk')}</div>
    <div class="draft-head">🛡️ 방어·도움</div><div class="draft-grid">${chips('def')}</div>
    <p class="draft-info">${esc(draftInfo || '아이템을 누르면 설명이 여기 나와요.')}</p>
    <div class="draft-foot"><span>${draftPicks.length}/${box._count}개 골랐어요</span><button class="draft-ready ${draftReady ? '' : 'primary'}">${draftReady ? '레디 취소' : '레디'}</button></div>
    <div class="draft-who">${who}</div></div>`;
}
$('addCpuBtn').addEventListener('click', () => session.addCpu($('cpuLevel').value));
let customTurn = false;   // '직접 입력'을 골라 둔 동안은 숫자를 넣기 전이라도 그 칸을 보여 준다
$('turnLimit').addEventListener('change', () => {
  customTurn = $('turnLimit').value === 'custom';
  if (customTurn) { $('turnLimitCustom').classList.remove('hidden'); $('turnLimitCustom').focus(); return; }
  session.setTurnLimit(Number($('turnLimit').value));
});
$('turnLimitCustom').addEventListener('change', () => {
  const n = Math.round(Number($('turnLimitCustom').value));
  if (!n) return;
  const s = Math.min(600, Math.max(10, n));
  $('turnLimitCustom').value = s;
  session.setTurnLimit(s);
});
let customTouch = false;
$('touchLimit').addEventListener('change', () => {
  const v = $('touchLimit').value;
  customTouch = v === 'custom';
  if (customTouch) { $('touchLimitCustom').classList.remove('hidden'); $('touchLimitCustom').focus(); return; }
  session.setTouchLimit(v === 'same' ? null : Number(v));
});
$('touchLimitCustom').addEventListener('change', () => {
  const n = Math.round(Number($('touchLimitCustom').value));
  if (!n) return;
  const s = Math.min(600, Math.max(10, n));
  $('touchLimitCustom').value = s;
  session.setTouchLimit(s);
});
$('handSize').addEventListener('change', () => session.setHandSize(Number($('handSize').value)));
let customItems = false;
$('itemCustom').max = Object.keys(ITEMS).length;   // 아이템 종류가 늘면 같이 늘어난다
$('itemCount').addEventListener('change', () => {
  customItems = $('itemCount').value === 'custom';
  if (customItems) { $('itemCustom').classList.remove('hidden'); $('itemCustom').focus(); return; }
  session.setItems(Number($('itemCount').value));
});
$('itemCustom').addEventListener('change', () => {
  const n = Math.round(Number($('itemCustom').value));
  if (!n) return;
  const s = Math.min(Object.keys(ITEMS).length, Math.max(1, n));
  $('itemCustom').value = s;
  session.setItems(s);
});
$('itemRandom').addEventListener('change', () => session.setItemsRandom($('itemRandom').checked));
let customEvents = false;
$('eventsMode').addEventListener('change', () => {
  customEvents = $('eventsMode').value === 'custom';
  if (customEvents) { $('eventsCustom').classList.remove('hidden'); $('eventsCustom').focus(); return; }
  session.setEvents(Number($('eventsMode').value));
});
$('eventsCustom').addEventListener('change', () => {
  const n = Math.round(Number($('eventsCustom').value));
  if (!n) return;
  const s = Math.min(50, Math.max(1, n));
  $('eventsCustom').value = s;
  session.setEvents(s);
});
$('lobbyStart').addEventListener('click', () => session.start(true));   // 먼저 할 사람은 무작위(룰렛으로 보여 줌)

// ========== 로컬(핫시트) 흐름 ==========
function localFlow() {
  if (game.phase === 'over') return onView(buildView(game, game.turn));
  const p = current(game);
  if (p.type === 'cpu') {
    onView(buildView(game, -1), true);
    $('status').textContent = `${p.name}(컴퓨터) 생각 중…`;
    const pn = playNo;   // 그사이 처음 화면으로 나갔거나 새 판을 열었으면 이 컴퓨터 차례는 버린다
    setTimeout(() => { if (pn !== playNo || mode !== 'local') return; runCpuTurn(game); localFlow(); }, 700);
    return;
  }
  const humans = game.players.filter(x => x.type === 'human').length;
  if (humans > 1 && lastHumanShown !== p.id) { $('handoffName').textContent = p.name; show('handoff'); return; }
  onView(buildView(game, game.turn));
}
$('handoffBtn').addEventListener('click', () => { lastHumanShown = current(game).id; onView(buildView(game, game.turn)); });

function localDispatch(a) {
  switch (a.type) {
    case 'move': moveTiles(game, a.ids, a.to, { splitGaps: !!a.splitGaps }); break;
    case 'reset': resetTurn(game); break;
    case 'undo': if (!undoMove(game)) return flash('되돌릴 수가 없어요.'); break;
    case 'draw': {
      drawTile(game);
      const t = game.lastTurn.tile;
      localFlow();
      if (t && game.players.filter(x => x.type === 'human').length === 1) showDrawn(t);
      return;
    }
    case 'end': { const r = endTurn(game); if (!r.ok) return flash(r.reason); return localFlow(); }
  }
  onView(buildView(game, game.turn));
}

function dispatch(a) {
  if (a.type === 'move' && a.to.kind !== 'rack' && view && (view.frozen || []).some(id => a.ids.includes(id))) return flash('🧊 언 타일은 이번 차례에 못 내요.');
  suggestIds.clear();
  if (a.type === 'move') a.splitGaps = true;
  if (a.type === 'move' && a.to.kind !== 'rack') { lastMoved = new Set(a.ids); lastMovedAt = Date.now(); }
  else if (a.type !== 'move') lastMoved.clear();
  if (mode === 'local') return localDispatch(a);
  session.dispatch(a);
}

// ========== 화면 ==========
let helpChecked = false;
function onView(v, cpuView = false) {
  view = v;
  viewDeadline = v.remaining != null ? Date.now() + v.remaining : null;
  if (!cpuView && v.phase === 'playing') { const k = layoutKey(); if (layoutLoadedFor !== k) { layoutLoadedFor = k; loadLayout(); } }
  renderDraft(null);
  renderLadderPick(v);
  if (v.phase === 'over') return renderOver(v);
  show('game'); render(cpuView);
  if (!helpChecked && !cpuView) { helpChecked = true; maybeShowHelp(); }
  // 온라인: 판이 막 시작했으면(아직 아무도 안 둠) 누가 먼저인지 룰렛으로
  const rk = playNo + '-' + v.round;
  if (mode !== 'local' && v.phase === 'playing' && !v.lastTurn && !v.ladderPick && rouletteShownFor !== rk) { rouletteShownFor = rk; showOpener(v.opener, v.players.map(p => p.name), v.turn, v.openerLadder); }
  if (!cpuView) showFunEvents(v, rk);
}
// 아이템·이벤트 알림은 판마다 처음 받은 상태를 '이미 본 것'으로 두고(재접속 때 다시 안 뜨게) 그 뒤 새 번호만 띄운다
let funSeen = { key: null, item: 0, peek: 0, event: 0, drew: 0 };
function showFunEvents(v, rk) {
  const lt = v.lastTurn, drewNo = lt && lt.tile && lt.seat === v.seat ? lt.turnNo : 0;
  if (funSeen.key !== rk) {
    const fresh = !v.lastTurn;   // 막 시작한 판이면 놓친 게 없다
    funSeen = { key: rk, item: fresh ? 0 : (v.itemEvent ? v.itemEvent.id : 0), peek: fresh ? 0 : (v.peek ? v.peek.id : 0), event: fresh ? 0 : (v.event ? v.event.id : 0), drew: drewNo };
  }
  if (drewNo > funSeen.drew) { funSeen.drew = drewNo; showDrawn(lt.tile); }
  if (v.event && v.event.id > funSeen.event) {
    funSeen.event = v.event.id;
    const ev = v.event, mine = ev.results[v.seat];
    const who = v.players.map((p, i) => (i === v.seat ? '나' : p.name.replace(/ \(어려움\)$/, '')));
    (ev.ladder ? climbLadder : spinWheel)({
      title: ev.ladder ? '이벤트 사다리!' : '이벤트 룰렛!',
      ladder: ev.ladder, who, labels: ev.ladder && ev.ladder.prizes.map(k => EVENTS[k]),
      segs: ev.ladder ? null : ev.layout.map(k => ({ icon: EVENTS[k].icon, text: EVENTS[k].label, color: EVENTS[k].color, size: EVENTS[k].w })),
      pointers: who.map(label => ({ label })),
      finalAngle: ev.angle,
      result: ev.results.map((k, i) => `<div class="wl ${EVENTS[k].tone}">${esc(who[i])}: <b>${esc(EVENTS[k].icon + ' ' + EVENTS[k].name)}</b></div>`).join(''),
      hold: 3000,
      done: () => {
        if (mine && ev.note) showToast(`${EVENTS[mine].icon} ${EVENTS[mine].name}`, ev.note);
        if (ev.peek) showReveal(ev.peek);
        if (mine === 'bust' || mine === 'draw2') { document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 600); }
      },
    });
  }
  if (v.itemEvent && v.itemEvent.id > funSeen.item) {
    funSeen.item = v.itemEvent.id;
    showToast(v.itemEvent.text, v.itemEvent.note);
    if (v.itemEvent.fx && v.itemEvent.target === v.seat) itemFx(v.itemEvent.fx);
  }
  if (v.peek && v.peek.id > funSeen.peek) { funSeen.peek = v.peek.id; showPeek(v.peek); }
}
/** 내가 당한 끼어들기 아이템: 안개는 바닥을 잠깐 가리고, 나머지는 화면 흔들기 */
const FOG_MS = 8000;
let fogTimer = null;
function itemFx(fx) {
  if (fx === 'fog') {
    document.body.classList.add('fog');
    clearTimeout(fogTimer); fogTimer = setTimeout(() => document.body.classList.remove('fog'), FOG_MS);
  } else { document.body.classList.add('shake'); setTimeout(() => document.body.classList.remove('shake'), 600); }
  try { navigator.vibrate && navigator.vibrate([80, 40, 80]); } catch {}
}
/** 내가 뽑은 타일: 알림으로 알려 주고 손패에서 잠깐 빛나게 */
let drawnMark = { id: null, until: 0 };
function showDrawn(t) {
  showToast(`📥 ${tileLabel(t)} 먹었어요`);
  drawnMark = { id: t.id, until: Date.now() + 4000 };
  const el = document.querySelector(`#rack .tile[data-id="${t.id}"]`);
  if (el) el.classList.add('drawn');
}
function showToast(head, body) {
  const el = document.createElement('div'); el.className = 'reaction chat event';
  el.innerHTML = `<b>${esc(head)}</b>${body ? `<span>${esc(body)}</span>` : ''}`;
  $('reactions').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function showPeek(pk) {
  const box = document.createElement('div'); box.className = 'modal peek';
  box.innerHTML = `<div class="modal-box"><h3>👀 ${esc(pk.name)}의 타일 (${pk.tiles.length}장)</h3><div class="pick-tiles">${sortRack(pk.tiles).map(t => `<span class="tile ${t.joker ? 'joker' : esc(t.color)}">${t.joker ? '☺' : esc(t.num)}</span>`).join('')}</div><p class="muted small"><span class="left">5</span>초 뒤 닫혀요 (누르면 바로 닫힘)</p></div>`;
  document.body.appendChild(box);
  let n = 5;
  const iv = setInterval(() => { n--; const l = box.querySelector('.left'); if (l) l.textContent = n; if (n <= 0) close(); }, 1000);
  const close = () => { clearInterval(iv); box.remove(); };
  box.addEventListener('click', close);
}
/** 고르기 창(누구에게 쓸지, 어떤 타일로 바꿀지) */
function showChooser(title, html, onPick) {
  const box = document.createElement('div'); box.className = 'modal chooser';
  box.innerHTML = `<div class="modal-box"><h3>${esc(title)}</h3>${html}<button class="ghost-btn" data-cancel>취소</button></div>`;
  document.body.appendChild(box);
  box.addEventListener('click', e => {
    if (e.target === box || e.target.closest('[data-cancel]')) return box.remove();
    const b = e.target.closest('[data-pick]'); if (!b) return;
    box.remove(); onPick(b.dataset.pick);
  });
}
function renderItems(v, myTurn) {
  const bar = $('itemBar');
  bar.classList.toggle('hidden', !v.itemsOn);
  if (!v.itemsOn) { bar.innerHTML = ''; return; }
  const cur = v.players[v.turn];
  const can = { mine: myTurn && !v.itemUsed, theirs: !myTurn && v.phase === 'playing' && cur && cur.type !== 'cpu' && !v.interrupted, auto: true };
  bar.innerHTML = v.items.length
    ? v.items.map((k, i) => `<button class="mini item ${ITEMS[k].when}" data-item="${k}" data-i="${i}" title="${esc(ITEMS[k].desc)}" ${can[ITEMS[k].when] ? '' : 'disabled'}>${ITEMS[k].icon}<span class="nm"> ${ITEMS[k].name}</span></button>`).join('')
    : '<span class="muted small">아이템 없음</span>';
  bar.querySelectorAll('[data-item]').forEach(b => b.addEventListener('click', () => useItemClick(b.dataset.item)));
}
function useItemClick(key) {
  const v = view, it = ITEMS[key];
  if (!v) return;
  if (it.when === 'auto') return flash(`${it.icon} ${it.name}: ${it.desc}`);
  if (it.when === 'theirs') return v.seat === v.turn ? flash(`${it.icon} ${it.name}은(는) 상대 차례에 써요.`) : dispatch({ type: 'item', item: key });
  if (v.seat !== v.turn) return flash('아이템은 내 차례에만 쓸 수 있어요.');
  if (v.itemUsed) return flash('아이템은 한 차례에 하나만 쓸 수 있어요.');
  const rackIds = new Set(v.rack.map(t => t.id));
  const mine = [...selected].filter(id => rackIds.has(id));
  const send = extra => { selected.clear(); dispatch({ type: 'item', item: key, ...extra }); };
  const others = v.players.map((p, i) => i).filter(i => i !== v.seat);
  const withTarget = extra => others.length === 1 ? send({ ...extra, target: others[0] })
    : showChooser(`${ITEMS[key].icon} 누구에게 쓸까요?`, `<div class="choices">${others.map(i => `<button data-pick="${i}">${esc(v.players[i].name)} <small>${v.players[i].count}장</small></button>`).join('')}</div>`, t => send({ ...extra, target: Number(t) }));
  if (key === 'peek' || key === 'joker' || key === 'trap' || key === 'shake' || key === 'burden' || key === 'sleep') return withTarget({});
  if (key === 'extend' || key === 'freemeld') return send({});
  if (key === 'redraw' || key === 'lighten') {
    const ok = key === 'lighten' ? mine.length === 2 : mine.length >= 1 && mine.length <= 3;
    return ok ? send({ tiles: mine }) : flash(`${it.icon} 더미에 넣을 내 타일 ${key === 'lighten' ? '2장' : '1~3장'}을 먼저 눌러 고른 뒤 다시 누르세요.`);
  }
  if (mine.length !== 1) return flash(key === 'swap' ? '🔄 줄 타일 1장을 먼저 눌러 고른 뒤 다시 누르세요.' : key === 'gift' ? '📮 넘길 내 타일 1장을 먼저 눌러 고른 뒤 다시 누르세요.' : '🎨 바꿀 내 타일 1장을 먼저 눌러 고른 뒤 다시 누르세요.');
  if (key === 'swap' || key === 'gift') return withTarget({ give: mine[0] });
  const give = v.rack.find(t => t.id === mine[0]);
  if (give.joker) return flash('조커는 바꿀 수 없어요.');
  const grid = COLORS.map(c => `<div class="pick-row">${Array.from({ length: 13 }, (_, i) => i + 1).map(n => `<button class="tile ${c}${c === give.color && n === give.num ? ' same' : ''}" data-pick="${c}-${n}">${n}</button>`).join('')}</div>`).join('');
  showChooser(`🎨 ${give.num} → 어떤 타일로 바꿀까요?`, `<div class="pick-grid">${grid}</div><p class="muted small">더미에 남아 있을 때만 바뀌어요.</p>`, val => { const [color, num] = val.split('-'); send({ give: give.id, color, num: Number(num) }); });
}
let rouletteShownFor = null;
/** 누가 먼저 할지 보여 주기: 방장이 판마다 고른 방법(돌림판·사다리·주사위·타일 뽑기). 사다리는 각자 고른 칸으로 방장이 정한 길 그대로,
 *  나머지는 결과(first)만 정해져 있고 그림은 기기마다 따로 */
function showOpener(kind, names, first, ladder) {
  const who = names.map(x => x.replace(/ \(어려움\)$/, ''));
  if (kind === 'ladder' && ladder) return climbLadder({ title: '누가 먼저 할까요? 🪜', ladder, labels: openerLabels(ladder.prizes), who, result: `<b>${esc(who[first])}</b>부터 시작!<br><small>아래 번호가 작은 사람부터</small>`, hold: 1600 });
  if (kind === 'dice' || kind === 'tiles') return openReveal(kind, who, first);
  showRoulette(names, first);
}
/** 주사위(두 개 합)나 더미에서 한 장씩 뽑아 큰 사람부터. first가 가장 크게 나오도록 숫자를 정해 두고 하나씩 펼친다 */
function openReveal(kind, who, first) {
  const dice = kind === 'dice', rnd = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
  const top = dice ? rnd(8, 12) : rnd(9, 13);
  const vals = who.map((_, i) => (i === first ? top : rnd(dice ? 2 : 1, top - 1)));
  const pair = s => { const a = rnd(Math.max(1, s - 6), Math.min(6, s - 1)); return [a, s - a]; };
  const box = document.createElement('div'); box.className = 'modal roulette';
  box.innerHTML = `<div class="modal-box"><h3>누가 먼저 할까요? ${dice ? '🎲' : '🀄'}</h3><p class="muted small">${dice ? '주사위 두 개를 굴려 합이 큰 사람부터' : '더미에서 한 장씩 뽑아 숫자가 큰 사람부터'}</p>
    <div class="reveal">${who.map((name, i) => `<div class="rv"><div class="rv-name">${esc(name)}</div><div class="rv-face">${dice ? '<span class="die roll">?</span><span class="die roll">?</span>' : '<span class="tile back"></span>'}</div><div class="rv-sum">&nbsp;</div></div>`).join('')}</div>
    <div class="result">&nbsp;</div></div>`;
  document.body.appendChild(box);
  const rows = [...box.querySelectorAll('.rv')], timers = [];
  let closed = false;
  const close = () => { if (closed) return; closed = true; timers.forEach(clearTimeout); clearInterval(roll); box.remove(); };
  box.addEventListener('click', close);
  const settled = new Set();
  const roll = setInterval(() => rows.forEach((r, i) => { if (dice && !settled.has(i)) r.querySelectorAll('.die').forEach(d => { d.textContent = rnd(1, 6); }); }), 90);
  const gap = Math.min(600, 1800 / who.length);
  rows.forEach((r, i) => timers.push(setTimeout(() => {
    settled.add(i);
    if (dice) { const [a, b] = pair(vals[i]); const ds = r.querySelectorAll('.die'); ds[0].textContent = a; ds[1].textContent = b; ds.forEach(d => d.classList.remove('roll')); r.querySelector('.rv-sum').textContent = `합 ${vals[i]}`; }
    else { const t = r.querySelector('.tile'); t.className = `tile ${COLORS[rnd(0, COLORS.length - 1)]} flip`; t.textContent = vals[i]; }
    beep(900 + vals[i] * 40, 0.08, null, 0.12);
  }, 900 + i * gap)));
  timers.push(setTimeout(() => {
    clearInterval(roll);
    rows[first].classList.add('win');
    const res = box.querySelector('.result'); res.innerHTML = `<b>${esc(who[first])}</b>부터 시작!`; res.classList.add('pop');
    celebrate(box.querySelector('.reveal'));
    timers.push(setTimeout(close, 1300));
  }, 900 + who.length * gap + 200));
}
const WHEEL_COLORS = ['#d33', '#2466d6', '#e68a1a', '#2f8f3a'];
/** 누가 먼저 할지: 이름을 되풀이해 8칸 남짓 돌림판(같은 사람은 같은 색)을 돌려 first에서 멈춘다 */
function showRoulette(names, first, done = () => {}) {
  const short = names.map(x => x.replace(/ \(어려움\)$/, ''));
  const rep = Math.ceil(8 / short.length);
  const segs = Array.from({ length: short.length * rep }, (_, i) => ({ who: i % short.length, text: short[i % short.length], color: WHEEL_COLORS[i % short.length], size: 1 }));
  const picks = segs.map((s, i) => (s.who === first ? i : -1)).filter(i => i >= 0);
  const t = picks[Math.floor(Math.random() * picks.length)], step = 360 / segs.length;
  const theta = (t + 0.2 + Math.random() * 0.6) * step;   // 칸 가장자리는 피해서
  spinWheel({ title: '누가 먼저 할까요?', segs, pointers: [{}], finalAngle: (360 - theta) % 360, result: `<b>${esc(short[first])}</b>부터 시작!`, hold: 1300, done });
}
/** 돌림판: 살짝 감았다가 빠르게 돌고, 칸을 넘을 때마다 바늘이 튀며 딸깍, 조금 지나쳤다 되돌아와 멈춘 뒤 꽃가루.
 *  segs [{ icon?, text, color, size }] 칸 크기 비율, pointers [{ label? }] 둘레에 고르게(첫 바늘이 위),
 *  finalAngle 0~360: 멈췄을 때 원판이 돈 각도(바늘 i가 가리키는 칸 = i*360/바늘 수 - finalAngle 위치의 칸) */
function spinWheel({ title, segs, pointers, finalAngle, result, hold = 1300, done = () => {} }) {
  const total = segs.reduce((s, x) => s + x.size, 0);
  let acc = 0;
  const arcs = segs.map(x => { const a0 = acc / total * 360; acc += x.size; return { ...x, a0, a1: acc / total * 360 }; });
  const segAt = th => { th = ((th % 360) + 360) % 360; const i = arcs.findIndex(s => th < s.a1); return i < 0 ? arcs.length - 1 : i; };
  const phis = pointers.map((_, i) => i * 360 / pointers.length);
  const R = 92;
  const pt = (a, r) => `${(r * Math.sin(a * Math.PI / 180)).toFixed(2)} ${(-r * Math.cos(a * Math.PI / 180)).toFixed(2)}`;
  const wedges = arcs.map((s, i) => {
    const span = s.a1 - s.a0, mid = s.a0 + span / 2, len = Math.max(2, [...s.text].length);
    const half = r => r * Math.sin(Math.min(span, 90) / 2 * Math.PI / 180);
    // 칸이 좁아도 읽히게 글자는 바깥에서 가운데 쪽으로 세로로 쓴다
    const fs = Math.max(6, Math.min(12, 40 / len, half(50) * 1.5));
    return `<g class="seg" data-i="${i}"><path d="M0 0L${pt(s.a0, R)}A${R} ${R} 0 ${span > 180 ? 1 : 0} 1 ${pt(s.a1, R)}Z" fill="${s.color}"/>`
      + `<g transform="rotate(${mid.toFixed(2)})">${s.icon ? `<text y="-80" font-size="${Math.min(13, half(80) * 1.6).toFixed(1)}">${esc(s.icon)}</text>` : ''}`
      + `<text transform="translate(0 ${s.icon ? -48 : -54}) rotate(90)" font-size="${fs.toFixed(1)}">${esc(s.text)}</text></g></g>`;
  }).join('');
  const bulbs = Array.from({ length: 20 }, (_, i) => { const [x, y] = pt(i * 18, 97.5).split(' '); return `<circle class="bulb${i % 2 ? ' odd' : ''}" r="2.6" cx="${x}" cy="${y}"/>`; }).join('');
  const ptrs = pointers.map((p, i) => `<div class="ptr" style="transform:rotate(${phis[i]}deg)"><div class="pointer"></div>${p.label ? `<span class="ptr-tag" style="transform:translateX(-50%) rotate(${-phis[i]}deg)">${esc(p.label)}</span>` : ''}</div>`).join('');
  const box = document.createElement('div'); box.className = 'modal roulette';
  box.innerHTML = `<div class="modal-box"><h3>${esc(title)}</h3>
    <div class="wheel${pointers.length > 1 ? ' multi' : ''}"><svg class="rim" viewBox="-104 -104 208 208"><circle r="102" class="rim-ring"/>${bulbs}</svg>
    <div class="disc"><svg viewBox="-92 -92 184 184"><circle r="92" fill="#14110a"/>${wedges}</svg></div><div class="hub">🎲</div>${ptrs}</div>
    <div class="result">&nbsp;</div></div>`;
  document.body.appendChild(box);
  const wheel = box.querySelector('.wheel'), disc = box.querySelector('.disc'), ptrEls = [...box.querySelectorAll('.pointer')];
  let closed = false;
  const close = () => { if (closed) return; closed = true; box.remove(); done(); };
  box.addEventListener('click', close);
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const wind = reduce ? 0 : 260, dur = reduce ? 900 : 3000, ov = 7;
  const end = 360 * (reduce ? 2 : 6) + finalAngle;
  const angleAt = ms => {
    if (ms < wind) return -10 * Math.sin(ms / wind * Math.PI / 2);   // 뒤로 살짝 감기
    const t = Math.min(1, (ms - wind) / dur), k = 0.86;
    if (t < k) return -10 + (end + ov + 10) * (1 - (1 - t / k) ** 4);
    return end + ov * (1 + Math.cos(Math.PI * (t - k) / (1 - k))) / 2;   // 조금 지나쳤다가 되돌아옴
  };
  const start = performance.now(), last = phis.map(() => null);
  let lastTick = 0;
  const frame = now => {
    if (closed) return;
    const ms = now - start, a = angleAt(ms);
    disc.style.transform = `rotate(${a}deg)`;
    let crossed = false;
    phis.forEach((phi, i) => {
      const s = segAt(phi - a);
      if (last[i] !== null && s !== last[i]) { crossed = true; ptrEls[i].classList.remove('flick'); void ptrEls[i].offsetWidth; ptrEls[i].classList.add('flick'); }
      last[i] = s;
    });
    if (crossed && now - lastTick > 45) { lastTick = now; beep(1500, 0.03, null, 0.08); }
    if (ms < wind + dur) return requestAnimationFrame(frame);
    const wins = new Set(phis.map(phi => segAt(phi - finalAngle)));
    for (const i of wins) { const w = box.querySelector(`.seg[data-i="${i}"]`); w.parentNode.appendChild(w); w.classList.add('win'); }
    wheel.classList.add('done');
    const res = box.querySelector('.result');
    res.innerHTML = result; res.classList.add('pop');
    celebrate(wheel);
    setTimeout(close, hold);
  };
  requestAnimationFrame(frame);
}
/** 결과 나올 때 꽃가루·소리·진동 */
function celebrate(el) {
  for (let i = 0; i < 36; i++) {
    const c = document.createElement('i'); c.className = 'confetti';
    const ang = Math.random() * Math.PI * 2, dist = 90 + Math.random() * 110;
    c.style.cssText = `--x:${(Math.cos(ang) * dist).toFixed(0)}px;--y:${(Math.sin(ang) * dist + 60).toFixed(0)}px;--r:${Math.floor(Math.random() * 720 - 360)}deg;background:${['#d33', '#2466d6', '#e68a1a', '#2f8f3a', '#8a2be2', '#ffd54a'][i % 6]};animation-delay:${(Math.random() * 0.12).toFixed(2)}s`;
    el.appendChild(c);
  }
  beep(784, 0.35, 1046);
  try { navigator.vibrate && navigator.vibrate([40, 30, 80]); } catch {}
}
const LADDER_INK = ['#ffd54a', '#4fc3f7', '#ff8a65', '#ce93d8'];
const LAD = { GAP: 56, PAD: 30, TOP: 34, ROW: 26 };
const ladderName = s => ([...s].length > 5 ? [...s].slice(0, 4).join('') + '…' : s);   // '컴퓨터 1'까지는 다 보이게
const openerLabels = nums => nums.map(n => ({ icon: ['🥇', '🥈', '🥉'][n - 1] || '🙂', label: `${n}번`, color: n === 1 ? '#c99a06' : '#56655a' }));
const prizeBoxes = (labels, X, BOT) => labels.map((x, c) => `<g class="prize" data-c="${c}"><rect x="${X(c) - 26}" y="${BOT + 4}" width="52" height="38" rx="7" fill="${x.color}"/>`
  + `<text x="${X(c)}" y="${BOT + 18}" font-size="13">${esc(x.icon)}</text><text x="${X(c)}" y="${BOT + 34}" font-size="10">${esc(x.label)}</text></g>`).join('');
/** 사다리 출발 칸 고르기(방장이 정한 몇 초 동안): 가로줄은 가려 두고 아래 결과만 보여 준다. 빈 칸을 누르면 고르고, 다른 빈 칸을 누르면 바꾼다 */
let ladderTick = null;
function renderLadderPick(v) {
  let box = $('ladderPick');
  const L = v && v.ladderPick;
  if (!L) { if (box) { box.remove(); clearInterval(ladderTick); } return; }
  if (!box) {
    box = document.createElement('div'); box.id = 'ladderPick'; box.className = 'modal roulette';
    box.addEventListener('click', e => { const c = e.target.closest('[data-col]'); if (c) session.dispatch({ type: 'ladder', col: Number(c.dataset.col) }); });
    document.body.appendChild(box);
    clearInterval(ladderTick);
    ladderTick = setInterval(() => { const el = box.querySelector('.lp-left'); if (el) el.textContent = `${Math.max(0, Math.ceil((box.until - Date.now()) / 1000))}초`; }, 200);
  }
  box.until = Date.now() + (v.ladderLeft || 0);
  const who = v.players.map((p, i) => (i === v.seat ? '나' : p.name.replace(/ \(어려움\)$/, '')));
  const { cols, picks } = L, W = LAD.PAD * 2 + LAD.GAP * (cols - 1), BOT = LAD.TOP + LAD.ROW * (LADDER_ROWS + 1), H = BOT + 44, X = c => LAD.PAD + c * LAD.GAP;
  const rails = Array.from({ length: cols }, (_, c) => `<line class="rail" x1="${X(c)}" y1="${LAD.TOP}" x2="${X(c)}" y2="${BOT}"/>`).join('');
  const cover = `<rect class="lp-cover" x="${X(0) - 16}" y="${LAD.TOP + 14}" width="${X(cols - 1) - X(0) + 32}" height="${BOT - LAD.TOP - 28}" rx="10"/><text class="lp-q" x="${W / 2}" y="${(LAD.TOP + BOT) / 2}">?</text>`;
  const slots = Array.from({ length: cols }, (_, c) => {
    const i = picks.indexOf(c);
    if (i >= 0) return `<g class="lp-slot"><circle cx="${X(c)}" cy="${LAD.TOP - 4}" r="9" fill="${LADDER_INK[i % 4]}"/><text class="who" x="${X(c)}" y="${LAD.TOP - 18}" fill="${LADDER_INK[i % 4]}">${esc(ladderName(who[i]))}</text></g>`;
    return `<g class="lp-slot free" data-col="${c}"><rect x="${X(c) - LAD.GAP / 2}" y="0" width="${LAD.GAP}" height="${BOT}" fill="transparent"/><circle cx="${X(c)}" cy="${LAD.TOP - 4}" r="9"/><text x="${X(c)}" y="${LAD.TOP - 3}">▼</text></g>`;
  }).join('');
  const labels = L.kind === 'opener' ? openerLabels(L.prizes) : L.prizes.map(k => EVENTS[k]);
  box.innerHTML = `<div class="modal-box"><h3>${L.kind === 'opener' ? '누가 먼저 할까요? 🪜' : '이벤트 사다리! 🪜'}</h3>
    <p class="muted small">출발할 칸을 눌러요 · <b class="lp-left">${Math.ceil((v.ladderLeft || 0) / 1000)}초</b> 안에 안 고르면 남은 칸에서 무작위${L.kind === 'opener' ? '<br>아래 번호가 작은 사람부터 해요' : ''}</p>
    <div class="ladder"><svg viewBox="0 0 ${W} ${H}">${rails}${cover}${prizeBoxes(labels, X, BOT)}${slots}</svg></div>
    <p class="lp-state">${who.map((name, i) => `${esc(name)} ${picks[i] != null ? '✅' : '⏳'}`).join(' · ')}</p></div>`;
}
/** 사다리 타기: 각자 출발 칸에서 선이 동시에 내려가며 가로줄을 탈 때마다 딸깍, 닿은 아래 칸이 결과 */
function climbLadder({ title, ladder, labels, who, result, hold = 1300, done = () => {} }) {
  const { cols, rungs, starts } = ladder, { GAP, PAD, TOP, ROW } = LAD;
  const W = PAD * 2 + GAP * (cols - 1), BOT = TOP + ROW * (rungs.length + 1), H = BOT + 44;
  const X = c => PAD + c * GAP, Y = r => TOP + ROW * (r + 1);
  const rails = Array.from({ length: cols }, (_, c) => `<line class="rail" x1="${X(c)}" y1="${TOP}" x2="${X(c)}" y2="${BOT}"/>`).join('');
  const bars = rungs.map((row, r) => row.map(c => `<line class="rail" x1="${X(c)}" y1="${Y(r)}" x2="${X(c + 1)}" y2="${Y(r)}"/>`).join('')).join('');
  const ends = starts.map(c => ladderWalk(ladder, c));
  const trails = ends.map((cs, i) => {
    let d = `M${X(cs[0])} ${TOP}`;
    cs.slice(1).forEach((c, r) => { if (c !== cs[r]) d += `L${X(cs[r])} ${Y(r)}L${X(c)} ${Y(r)}`; });
    return `<path class="trail" pathLength="1" stroke="${LADDER_INK[i % 4]}" d="${d}L${X(cs.at(-1))} ${BOT}"/>`;
  }).join('');
  const tags = starts.map((c, i) => `<text class="who" x="${X(c)}" y="${TOP - 12}" fill="${LADDER_INK[i % 4]}">${esc(ladderName(who[i]))}</text>`).join('');
  const boxes = prizeBoxes(labels, X, BOT);
  const box = document.createElement('div'); box.className = 'modal roulette';
  box.innerHTML = `<div class="modal-box"><h3>${esc(title)}</h3><div class="ladder"><svg viewBox="0 0 ${W} ${H}">${rails}${bars}${boxes}${trails}${tags}</svg></div><div class="result">&nbsp;</div></div>`;
  document.body.appendChild(box);
  const lad = box.querySelector('.ladder');
  let closed = false;
  const timers = [];
  const close = () => { if (closed) return; closed = true; timers.forEach(clearTimeout); box.remove(); done(); };
  box.addEventListener('click', close);
  const reduce = window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  const dur = reduce ? 900 : 3400;
  lad.style.setProperty('--dur', dur + 'ms');
  // 선이 고른 속도로 그려지니 길이 비율로 가로줄 타는 순간을 잡아 딸깍
  box.querySelectorAll('.trail').forEach(p => {
    const len = p.getTotalLength(), segs = p.getAttribute('d').match(/L[^L]+/g) || [];
    let at = 0, prev = p.getPointAtLength(0);
    for (const s of segs) {
      const [x, y] = s.slice(1).split(' ').map(Number);
      const turn = y === prev.y;
      if (turn) timers.push(setTimeout(() => beep(1500, 0.03, null, 0.08), at / len * dur));
      at += Math.hypot(x - prev.x, y - prev.y); prev = { x, y };
    }
  });
  lad.classList.add('go');
  timers.push(setTimeout(() => {
    const wins = new Set(ends.map(cs => cs.at(-1)));
    box.querySelectorAll('.prize').forEach(p => p.classList.toggle('win', wins.has(Number(p.dataset.c))));
    lad.classList.add('done');
    const res = box.querySelector('.result');
    res.innerHTML = result; res.classList.add('pop');
    celebrate(lad);
    timers.push(setTimeout(close, hold));
  }, dur + 150));
}
/** 이벤트 돌림판 '엿보기' 결과: 상대들 손 타일을 잠깐 */
function showReveal(groups) {
  const box = document.createElement('div'); box.className = 'modal peek';
  box.innerHTML = `<div class="modal-box"><h3>👀 상대 타일</h3>${groups.map(gr => `<p><b>${esc(gr.name)}</b> (${gr.tiles.length}장)</p><div class="pick-tiles">${sortRack(gr.tiles).map(t => `<span class="tile ${t.joker ? 'joker' : esc(t.color)}">${t.joker ? '☺' : esc(t.num)}</span>`).join('')}</div>`).join('')}<p class="muted small"><span class="left">6</span>초 뒤 닫혀요 (누르면 바로 닫힘)</p></div>`;
  document.body.appendChild(box);
  let n = 6;
  const iv = setInterval(() => { n--; const l = box.querySelector('.left'); if (l) l.textContent = n; if (n <= 0) close(); }, 1000);
  const close = () => { clearInterval(iv); box.remove(); };
  box.addEventListener('click', close);
}

function tileEl(t, opts = {}) {
  const el = document.createElement('div');
  el.className = `tile ${t.joker ? 'joker' : t.color}`;
  el.textContent = t.joker ? '☺' : t.num;
  if (selected.has(t.id)) el.classList.add('selected');
  if (opts.isNew) el.classList.add('new');
  if (opts.lastPlaced) el.classList.add('last-placed');
  if (suggestIds.has(t.id)) el.classList.add('suggest');
  if (opts.justMoved) el.classList.add('just-moved');
  if (t.id === drawnMark.id && Date.now() < drawnMark.until) el.classList.add('drawn');
  if (opts.bad) el.classList.add('bad');
  el.dataset.id = t.id;
  if (opts.draggable) attachDrag(el, t.id);
  return el;
}

// ========== 드래그 앤 드롭 (포인터 이벤트: 마우스·터치 공용) ==========
let drag = null;
function attachDrag(el, id) {
  el.addEventListener('pointerdown', e => {
    if (e.button !== undefined && e.button !== 0) return;
    const srcSet = el.closest('.set');
    const fromSet = srcSet ? Number(srcSet.dataset.idx) : -1;
    const inRack = !!el.closest('#rack');
    drag = { id, startX: e.clientX, startY: e.clientY, moved: false, ghost: null, pointerId: e.pointerId, source: el, fromSet, inRack, scrolling: false, scrollStart: inRack ? $('rack').scrollLeft : 0 };
    try { el.setPointerCapture && el.setPointerCapture(e.pointerId); } catch {}
  });
}
document.addEventListener('pointermove', e => {
  if (!drag) return;
  const dx = e.clientX - drag.startX, dy = e.clientY - drag.startY;
  // 내 타일 칸에서 옆으로 미는 건 스크롤, 위로 들어 올리는 게 꺼내기
  if (drag.scrolling) { $('rack').scrollLeft = drag.scrollStart - dx; return; }
  if (!drag.moved) {
    if (Math.hypot(dx, dy) < 6) return;
    if (drag.inRack && !rackZoned && $('rack').scrollWidth > $('rack').clientWidth && Math.abs(dx) > Math.abs(dy) * 1.2) { drag.scrolling = true; $('rack').scrollLeft = drag.scrollStart - dx; return; }
    drag.moved = true;
    const ids = selected.has(drag.id) ? [...selected] : [drag.id];
    drag.ids = ids;
    const g = document.createElement('div'); g.className = 'drag-ghost';
    g.textContent = ids.length > 1 ? `${ids.length}장` : drag.source.textContent;
    g.classList.add(...[...drag.source.classList].filter(c => ['red','blue','black','orange','joker'].includes(c)));
    document.body.appendChild(g); drag.ghost = g;
    drag.source.classList.add('dragging');
    document.body.classList.add('is-dragging');
  }
  drag.ghost.style.transform = `translate(${e.clientX - 20}px, ${e.clientY - 28}px)`;
  autoScroll(e.clientY);
  highlightDropTarget(e.clientX, e.clientY);
}, { passive: true });
document.addEventListener('pointerup', e => {
  if (!drag) return;
  const d = drag; drag = null;
  document.body.classList.remove('is-dragging');
  document.querySelectorAll('.drop-hover').forEach(x => x.classList.remove('drop-hover'));
  if (d.scrolling) { if (Math.abs(e.clientX - d.startX) > 6) suppressNextClick(); return; }
  if (!d.moved) return; // 클릭은 click 핸들러가 처리
  e.preventDefault();
  suppressNextClick();
  d.ghost && d.ghost.remove(); d.source.classList.remove('dragging');
  const target = dropTargetAt(e.clientX, e.clientY);
  if (!target) return render();
  if (target.kind === 'set' && target.index === d.fromSet) return render();
  if (target.kind === 'rack' && rackZoned) {
    const place = rackPlacement(e.clientX, e.clientY, d.ids);
    if (d.inRack) { applyPlacement(d.ids, place); selected.clear(); return render(); }
    const mine = d.ids.filter(id => new Set(view.newIds).has(id));
    if (!mine.length) { flash('이번 차례에 내가 낸 타일만 다시 가져올 수 있어요.'); return render(); }
    pendingPlace = { ids: mine, ...place }; selected.clear();
    return dispatch({ type: 'move', ids: mine, to: { kind: 'rack' } });
  }
  if (target.kind === 'rack' && d.inRack) return render();   // 묶음 칸이 꺼져 있으면 늘 정렬 순서
  if (!(view.seat === view.turn)) { flash('내 차례가 아니에요. 지금은 내 타일 정리만 할 수 있어요.'); return render(); }
  if (target.kind === 'rack') {
    const newIds = new Set(view.newIds);
    const mine = d.ids.filter(id => newIds.has(id));
    if (mine.length !== d.ids.length) flash('이번 차례에 내가 낸 타일만 다시 가져올 수 있어요.');
    if (!mine.length) return render();
    selected.clear(); return dispatch({ type: 'move', ids: mine, to: { kind: 'rack' } });
  }
  selected.clear();
  moveActions(d.ids, target.kind === 'new' ? smartTarget(d.ids, e.clientX, e.clientY, d.fromSet) : target).forEach(dispatch);
});

/** 고른 타일이 맞는 묶음 여러 개로 딱 나뉘면(4 5 6 + 9 9 9) 그 묶음들, 아니면 null */
function splitIntoSets(tiles) {
  if (tiles.length < 6 || tiles.length > 16) return null;
  const [first, ...rest] = tiles;
  for (let mask = 0; mask < 1 << rest.length; mask++) {
    const pick = [first, ...rest.filter((_, i) => mask & (1 << i))];
    const left = rest.filter((_, i) => !(mask & (1 << i)));
    if (pick.length < 3 || left.length < 3 || !analyzeSet(pick).ok) continue;
    const more = analyzeSet(left).ok ? [left] : splitIntoSets(left);
    if (more) return [pick, ...more];
  }
  return null;
}
/** 놓기 → 실제로 보낼 move 목록. 여러 묶음 한꺼번에 내기·긴 연속 묶음 가운데 끼워 나누기를 알아서 처리 */
function moveActions(ids, to) {
  if (to.kind === 'new') {
    const byId = new Map([...view.table.flat(), ...view.rack].map(t => [t.id, t]));
    const tiles = ids.map(id => byId.get(id)).filter(Boolean);
    const parts = !analyzeSet(tiles).ok && splitIntoSets(tiles);
    if (parts) return parts.map(p => ({ type: 'move', ids: p.map(t => t.id), to: { kind: 'new' } }));
  }
  return [moveAction(ids, to)];
}
/** 7 8 9 10 11에 같은 색 9를 놓으면 7 8 9 / 9 10 11로 알아서 나눈다(양쪽 다 3장 이상일 때만) */
function moveAction(ids, to) {
  const plain = { type: 'move', ids, to };
  if (to.kind !== 'set' || ids.length !== 1) return plain;
  const tile = [...view.table.flat(), ...view.rack].find(t => t.id === ids[0]);
  const set = view.table[to.index];
  if (!tile || tile.joker || !set) return plain;
  const a = analyzeSet(set);
  if (!a.ok || a.kind !== 'run') return plain;
  const real = a.ordered.filter(t => !t.joker);
  if (real[0].color !== tile.color) return plain;
  const start = real[0].num - a.ordered.indexOf(real[0]), end = start + a.ordered.length - 1;
  if (tile.num - start < 2 || end - tile.num < 2) return plain;
  const right = a.ordered.filter((t, i) => start + i > tile.num).map(t => t.id);
  return { type: 'move', ids: [tile.id, ...right], to: { kind: 'new' } };
}

/** 빈 곳에 놓았을 때: 붙을 수 있는 세트 중 가장 가까운 것, 없으면 새 세트 */
function smartTarget(ids, x, y, excludeIdx = -1) {
  const byId = new Map([...view.table.flat(), ...view.rack].map(t => [t.id, t]));
  const tiles = ids.map(id => byId.get(id)).filter(Boolean);
  const idSet = new Set(ids);
  let best = null, bestDist = Infinity;
  view.table.forEach((set, idx) => {
    if (idx === excludeIdx) return;
    const rest = set.filter(t => !idSet.has(t.id));
    if (rest.length === 0 || !canExtend(rest, tiles)) return;
    const el = setEl(idx); if (!el) return;
    const r = el.getBoundingClientRect();
    const dx = Math.max(r.left - x, 0, x - r.right), dy = Math.max(r.top - y, 0, y - r.bottom);
    const dist = Math.hypot(dx, dy);
    if (dist < bestDist) { bestDist = dist; best = idx; }
  });
  if (best === null || bestDist > 160) return { kind: 'new' };
  return { kind: 'set', index: best };
}
// 드래그 중엔 터치 스크롤·당겨서 새로고침을 원천 차단(passive:false 필수)
document.addEventListener('touchmove', e => { if (drag) e.preventDefault(); }, { passive: false });
document.addEventListener('pointercancel', () => { if (drag) { drag.ghost && drag.ghost.remove(); drag.source.classList.remove('dragging'); drag = null; document.body.classList.remove('is-dragging'); } });

let suppressClick = false;
function suppressNextClick() { suppressClick = true; setTimeout(() => { suppressClick = false; }, 0); }
document.addEventListener('click', e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);
function autoScroll(y) {
  const t = $('table'); const r = t.getBoundingClientRect();
  if (y < r.top + 40) t.scrollTop -= 12; else if (y > r.bottom - 40) t.scrollTop += 12;
}
function dropTargetAt(x, y) {
  const tr = $('table').getBoundingClientRect();
  if (y > tr.bottom) return { kind: 'rack' };          // 바닥 아래는 전부 '내 타일로'
  const el = document.elementFromPoint(x, y);
  if (!el) return null;
  const set = el.closest('.set');
  if (set && set.parentElement === $('table')) return { kind: 'set', index: Number(set.dataset.idx) };
  if (el.closest('#table')) return { kind: 'new' };
  if (el.closest('#rack') || el.closest('#rackBar')) return { kind: 'rack' };
  return null;
}
function highlightDropTarget(x, y) {
  document.querySelectorAll('.drop-hover').forEach(el => el.classList.remove('drop-hover'));
  const t = dropTargetAt(x, y);
  if (!t) return;
  if (t.kind === 'set') { const el = setEl(t.index); el && el.classList.add('drop-hover'); }
  else if (t.kind === 'new') $('table').classList.add('drop-hover');
  else {
    $('rack').classList.add('drop-hover'); $('rackBar').classList.add('drop-hover');
    if (rackZoned) { const z = document.elementFromPoint(x, y); const zone = z && z.closest('.zone'); zone && zone.classList.add('drop-hover'); }
  }
}
function setEl(idx) { return $('table').querySelector(`.set[data-idx="${idx}"]`); }
/** 바닥 묶음 표시 순서: 정리 모드면 연속 묶음(색→시작 숫자) → 같은 숫자 묶음(숫자) → 아직 안 맞는 묶음 */
function displayOrder(table) {
  const idx = table.map((_, i) => i);
  if (!tidy) return idx;
  const keyOf = set => {
    const a = analyzeSet(set);
    if (!a.ok) return [2, 0, 0];
    const real = a.ordered.filter(t => !t.joker);
    if (a.kind === 'run') return [0, COLORS.indexOf(real[0].color), real[0].num - a.ordered.indexOf(real[0])];
    return [1, real[0].num, 0];
  };
  const keys = table.map(keyOf);
  return idx.sort((x, y) => keys[x][0] - keys[y][0] || keys[x][1] - keys[y][1] || keys[x][2] - keys[y][2] || x - y);
}
/** 묶음 칸 배치를 현재 손패에 맞춰 정리(없어진 id 제거, 새 id는 아래 줄 끝에) */
function layoutKey() { return 'rummi-layout-' + (session ? (session.code + '-' + view.seat) : 'local-' + view.seat); }
function saveLayout() { try { sessionStorage.setItem(layoutKey(), JSON.stringify({ mode: sortMode, layout: freeLayout })); } catch {} }
function loadLayout() { try { const d = JSON.parse(sessionStorage.getItem(layoutKey()) || 'null'); if (d && d.layout) { freeLayout = { groups: d.layout.groups || [], bottom: d.layout.bottom || [] }; sortMode = d.mode === 'color' ? 'color' : 'num'; } } catch {} }
let layoutLoadedFor = null;
function freeOrder(rack) {
  const byId = new Map(rack.map(t => [t.id, t]));
  const has = new Set(rack.map(t => t.id));
  freeLayout.groups = freeLayout.groups.map(g => g.filter(id => has.has(id))).filter(g => g.length);
  freeLayout.bottom = freeLayout.bottom.filter(id => has.has(id));
  const placed = new Set([...freeLayout.groups.flat(), ...freeLayout.bottom]);
  const missing = rack.filter(t => !placed.has(t.id)).map(t => t.id);
  if (pendingPlace && missing.length) {
    const ids = missing.filter(id => pendingPlace.ids.includes(id));
    applyPlacement(ids, pendingPlace);
    missing.filter(id => !ids.includes(id)).forEach(id => freeLayout.bottom.push(id));
  } else freeLayout.bottom.push(...sortRack(rack.filter(t => missing.includes(t.id))).map(t => t.id));
  pendingPlace = null;
  saveLayout();
  return { groups: freeLayout.groups.map(g => g.map(id => byId.get(id))), bottom: freeLayout.bottom.map(id => byId.get(id)) };
}
/** zone: 'bottom' | 'g<번호>'(위 묶음 칸) | 'gnew'(새 칸 만들기) */
function applyPlacement(ids, { zone, index }) {
  const idSet = new Set(ids);
  const groups = freeLayout.groups.map(g => g.filter(id => !idSet.has(id)));
  freeLayout.bottom = freeLayout.bottom.filter(id => !idSet.has(id));
  if (zone === 'gnew') groups.push(ids.slice());
  else { const arr = zone === 'bottom' ? freeLayout.bottom : groups[Number(zone.slice(1))]; arr.splice(Math.min(index, arr.length), 0, ...ids); }
  freeLayout.groups = groups.filter(g => g.length);
}
/** 내 타일 칸 안의 좌표 → 어느 구역의 몇 번째 자리인지 */
function rackPlacement(x, y, movingIds) {
  const moving = new Set(movingIds);
  const zones = [...$('rack').querySelectorAll('.zone')];
  const dist = z => { const r = z.getBoundingClientRect(); return Math.hypot(Math.max(r.left - x, 0, x - r.right), Math.max(r.top - y, 0, y - r.bottom)); };
  const zoneEl = zones.length ? zones.reduce((a, b) => (dist(b) < dist(a) ? b : a)) : $('rack');   // 묶음 칸이 옆으로 나란히 있어서 x까지 본다
  const tiles = [...zoneEl.querySelectorAll('.tile')].filter(t => !moving.has(Number(t.dataset.id)));
  let index = 0;
  for (const t of tiles) {
    const r = t.getBoundingClientRect(); const cy = (r.top + r.bottom) / 2, cx = (r.left + r.right) / 2;
    if (cy + r.height / 2 < y) index++;                       // 윗줄에 있는 타일
    else if (Math.abs(cy - y) <= r.height / 2 + 3 && cx < x) index++;  // 같은 줄에서 왼쪽
  }
  return { zone: zoneEl.dataset.zone || 'bottom', index };
}
function sortRack(rack) {
  const ci = t => (t.joker ? 99 : COLORS.indexOf(t.color));
  const r = rack.slice();
  if (sortMode === 'num') r.sort((a, b) => (a.joker - b.joker) || a.num - b.num || ci(a) - ci(b));
  else r.sort((a, b) => (a.joker - b.joker) || ci(a) - ci(b) || a.num - b.num);
  return r;
}

function render(cpuView = false) {
  if (drag && drag.moved) return;   // 남의 차례에 들어온 화면 갱신이 끌던 타일을 지우지 않게. 놓을 때 다시 그린다
  const v = view;
  const myTurn = !cpuView && v.seat === v.turn;
  const newIds = new Set(v.newIds);
  const lastIds = new Set(v.lastTurn && v.lastTurn.seat !== v.seat ? v.lastTurn.placed.map(t => t.id) : []);
  const fly = v.lastTurn && v.lastTurn.seat !== v.seat && v.lastTurn.turnNo && v.lastTurn.turnNo !== shownTurnNo;   // 새로 들어온 상대 수
  if (v.lastTurn && v.lastTurn.turnNo) shownTurnNo = v.lastTurn.turnNo;
  let flyIdx = 0, flySet = null;

  const banner = $('lastTurn');
  const lt = v.lastTurn;
  if (lt && lt.seat !== v.seat) {
    if (lt.placed.length) {
      const names = lt.placed.map(tileLabel).join(', ');
      banner.innerHTML = `<b>${esc(lt.name)}</b>이(가) 방금 냄: <span class="lt-tiles">${esc(names)}</span> (${lt.placed.length}장)${lt.meldValue != null ? ` · 처음 30점 내기 ${Number(lt.meldValue) || 0}점` : ''}${lt.rearranged ? ' · 바닥 묶음도 다시 짬' : ''}`;
    } else banner.innerHTML = `<b>${esc(lt.name)}</b>이(가) ${lt.stopped ? '강제 종료로 차례를 넘김' : lt.rewound ? '⏪ 되돌리기에 걸려 마지막 수가 취소됨' : lt.drew ? '못 내서 한 장 뽑음' : '넘김'}`;
  } else banner.textContent = '다른 사람이 낸 수가 여기 보여요';   // 줄이 생겼다 없어지면 바닥·버튼 위치가 흔들려서 늘 켜 둔다
  banner.classList.toggle('empty', !(lt && lt.seat !== v.seat));
  banner.classList.remove('hidden');
  const table = $('table'); table.innerHTML = '';
  displayOrder(v.table).forEach(idx => {
    const set = v.table[idx];
    const a = analyzeSet(set);
    const el = document.createElement('div');
    el.className = 'set' + (a.ok ? '' : ' invalid');
    el.dataset.idx = idx;
    const setKey = tableSetKey(set);
    if (!v.snapshotSetKeys.includes(setKey)) el.classList.add('changed');
    if (v.lastTurn && v.lastTurn.seat !== v.seat && (v.lastTurn.changedSets || []).includes(setKey)) el.classList.add('rearranged');
    const fresh = Date.now() - lastMovedAt < 1500;
    if (fresh && set.some(t => lastMoved.has(t.id))) el.classList.add('just-dropped');
    const bad = new Set(!a.ok && prefs.pinpoint ? offendingTiles(set) : []);
    (a.ok ? a.ordered : set).forEach(t => {
      const te = tileEl(t, { isNew: newIds.has(t.id), lastPlaced: lastIds.has(t.id), draggable: myTurn, justMoved: fresh && lastMoved.has(t.id), bad: bad.has(t.id) });
      if (fly && lastIds.has(t.id)) { te.classList.add('fly-in'); te.style.animationDelay = `${Math.min(flyIdx++, 8) * 70}ms`; flySet ||= el; }
      el.appendChild(te);
    });
    if (myTurn) el.addEventListener('click', e => onSetClick(e, idx));
    table.appendChild(el);
  });

  if (flySet) setTimeout(() => { try { flySet.scrollIntoView({ block: 'nearest', behavior: 'smooth' }); } catch {} }, 50);
  const rack = $('rack'); rack.innerHTML = '';
  rack.classList.toggle('two', prefs.rows === 'two');
  rack.classList.toggle('collapsed', rackCollapsed);
  $('rackBar').classList.toggle('collapsed', rackCollapsed);
  $('rackInfo').textContent = cpuView ? '' : `내 타일 ${v.rack.length}장${rackCollapsed ? ' (접힘 — 여기로 끌어오면 돌아와요)' : ''}`;
  $('rackToggle').textContent = rackCollapsed ? '▲ 타일 칸 올리기' : '▼ 타일 칸 내리기';
  $('rowsBtn').classList.toggle('on', prefs.rows === 'two');
  $('emojiBtn').classList.toggle('hidden', mode === 'local');
  if (v.reaction && v.reaction.at !== lastReactionAt) { lastReactionAt = v.reaction.at; showReaction(v.reaction); }
  // 묶음 칸(위)은 기본으로 켜 둔다. 위 칸 묶음은 그대로, 아래 칸만 정렬
  const o = cpuView ? null : freeOrder(v.rack);
  const free = !cpuView && prefs.zones;
  rackZoned = free;
  rack.classList.toggle('free', free);
  const frozen = new Set(myTurn ? v.frozen || [] : []);
  const mkTile = t => {
    const el = tileEl(t, { draggable: !cpuView });   // 남의 차례에도 내 타일 정리 가능
    if (frozen.has(t.id)) el.classList.add('frozen');
    // dblclick은 첫 클릭의 render()로 타일이 새로 그려지면 안 와서, 같은 타일 연속 클릭으로 판단
    if (!cpuView) el.addEventListener('click', () => {
      const now = Date.now();
      if (free && lastTap.id === t.id && now - lastTap.at < 400) {
        lastTap = {}; selected.delete(t.id);
        const inGroup = freeLayout.groups.some(g => g.includes(t.id));
        const n = freeLayout.groups.length;
        applyPlacement([t.id], { zone: inGroup ? 'bottom' : n ? 'g' + (n - 1) : 'gnew', index: Infinity });
        return render();
      }
      lastTap = { id: t.id, at: now };
      toggle(t.id); render();   // 남의 차례에도 여러 장 골라 한꺼번에 정리
    });
    return el;
  };
  if (free) {
    o.bottom = sortRack(o.bottom);
    const mkZone = (key, cls, tiles, parent) => {
      const z = document.createElement('div'); z.className = 'zone ' + cls; z.dataset.zone = key;
      tiles.forEach(t => z.appendChild(mkTile(t)));
      parent.appendChild(z);
    };
    const row = document.createElement('div'); row.className = 'zone-row';
    o.groups.forEach((g, i) => mkZone('g' + i, 'top', g, row));
    mkZone('gnew', 'top new' + (o.groups.length ? ' slim' : ''), [], row);   // 여기 놓으면 칸이 하나 더 생김
    rack.appendChild(row);
    mkZone('bottom', 'bottom', o.bottom, rack);
  } else for (const t of sortRack(v.rack)) rack.appendChild(mkTile(t));

  $('players').innerHTML = v.players.map((x, i) => `
    <div class="p ${i === v.turn ? 'active' : ''} ${x.count === 1 && v.phase === 'playing' ? 'last-one' : ''}">
      <span>${esc(x.name)}${x.type === 'cpu' && !/컴퓨터/.test(x.name) ? ' <small>컴퓨터</small>' : ''}${i === v.seat ? ' <small>(나)</small>' : ''}${x.wins ? ` <span class="wins">🏆${Number(x.wins) || 0}</span>` : ''}${x.connected ? '' : ' <small>끊김</small>'}</span>
      <span class="meta">${Number(x.count) || 0}장${x.hasMelded ? '' : ' · 30점 전'}${v.itemsOn ? ` · 🎒${Number(x.itemCount) || 0}` : ''}</span>
    </div>`).join('');
  $('poolCount').textContent = v.pool;
  const ei = $('eventInfo');
  ei.classList.toggle('hidden', !v.eventsOn || v.phase !== 'playing' || cpuView);
  if (v.eventsOn) { ei.textContent = v.eventIn > 1 ? `🎰 이벤트까지 ${v.eventIn}바퀴` : '🎰 이번 바퀴 끝나면 이벤트'; ei.title = `${v.eventEvery}바퀴마다 이벤트 룰렛이 돌아요(1바퀴 = 모두 한 번씩)`; }
  // 마지막 한 장 경고(사람마다 한 번)
  v.players.forEach((x, i) => {
    if (x.count === 1 && v.phase === 'playing' && !lastOneWarned.has(i) && i !== v.seat) {
      lastOneWarned.add(i); showNotice(`⚠ ${x.name}이(가) 한 장 남았어요!`, null, null, 4000);
      try { navigator.vibrate && navigator.vibrate([60, 40, 60, 40, 120]); } catch {}
    }
    if (x.count > 1) lastOneWarned.delete(i);
  });
  $('log').innerHTML = v.log.slice().reverse().map(esc).join('<br>');

  const me = v.players[v.seat];
  if (cpuView) $('status').textContent = '';
  else if (myTurn) $('status').textContent = '내 차례';
  else { const cur = v.players[v.turn]; $('status').textContent = cur && cur.type === 'cpu' ? `${cur.name.replace(/ \(어려움\)$/, '')} 생각 중…` : `${v.currentName} 차례${cur && !cur.connected ? ' · 끊김, 기다리는 중' : ''}`; }   // 좁은 상단바에 맞게 짧게
  renderItems(v, myTurn && !cpuView);
  $('table').classList.toggle('locked', !!v.locked);

  renderSelectionBar();
  const hint = $('hint');
  const freshNote = Date.now() - lastMovedAt < 1500 && lastMoved.size ? describeMove(v) : '';
  if (freshNote) { hint.textContent = freshNote; hint.className = 'hint good'; }
  else if (!v.changed) { hint.textContent = myTurn ? (me && !me.hasMelded ? '처음엔 내 타일만으로 30점 이상 내야 해요. 타일을 끌어서 바닥에 놓으세요.' : '타일을 끌어서 바닥에 놓으세요. 맞는 묶음 옆에 놓으면 알아서 붙어요.') : ''; hint.className = 'hint'; }
  else if (v.check) {
    const r = v.check;
    hint.textContent = r.ok ? `좋아요! "내 차례 끝"을 누르세요 (${r.placed}장 냄${r.meldValue != null ? `, 처음 내기 ${r.meldValue}점` : ''})` : r.reason;
    hint.className = 'hint ' + (r.ok ? 'good' : 'bad');
  }
  for (const id of ['resetBtn', 'drawBtn', 'endBtn']) $(id).disabled = !myTurn;
  $('undoBtn').disabled = !myTurn || !v.canUndo;
  $('tidyBtn').classList.toggle('on', tidy);
  // 내 차례가 새로 시작되면 알림(온라인만)
  if (myTurn && !wasMyTurn && mode !== 'local') notifyTurn();
  wasMyTurn = myTurn;
  document.title = myTurn && mode !== 'local' ? '● 내 차례 - 루미큐브' : '루미큐브';
  const allowSuggest = v.players.every((p, i) => i === v.seat || p.type === 'cpu');   // 나 빼고 전부 컴퓨터일 때만
  $('suggestBtn').classList.toggle('hidden', !allowSuggest);
  $('autoPlayBtn').classList.toggle('hidden', !allowSuggest);
  $('suggestBtn').disabled = $('autoPlayBtn').disabled = !myTurn;
  $('sortBtn').disabled = cpuView; $('sortBtn').textContent = { num: '숫자순', color: '색깔순' }[sortMode];
  $('rowsBtn').classList.toggle('hidden', free);   // 묶음 칸이 켜져 있으면 줄 수 설정은 의미 없음
  $('zonesBtn').textContent = free ? '묶음 칸 끄기' : '묶음 칸 켜기';
  $('zonesBtn').classList.toggle('hidden', cpuView);
  if (!myTurn) { const mine = new Set(v.rack.map(t => t.id)); for (const id of selected) if (!mine.has(id)) selected.delete(id); }   // 남의 차례엔 내 타일 선택만 남긴다
  startCountdown(viewDeadline);
}

let audioCtx = null;
document.addEventListener('pointerdown', () => { if (!audioCtx && prefs.alert && 'AudioContext' in window) { try { audioCtx = new AudioContext(); } catch {} } }, { once: false });
function beep(freq = 660, dur = 0.3, freq2 = null, vol = 0.25) {
  if (!prefs.alert || !audioCtx) return;
  try {
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(freq, audioCtx.currentTime); if (freq2) o.frequency.setValueAtTime(freq2, audioCtx.currentTime + 0.12);
    g.gain.setValueAtTime(0.0001, audioCtx.currentTime); g.gain.exponentialRampToValueAtTime(vol, audioCtx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, audioCtx.currentTime + dur);
    o.connect(g).connect(audioCtx.destination); o.start(); o.stop(audioCtx.currentTime + dur + 0.02);
  } catch {}
}
function notifyTurn() {
  if (!prefs.alert) return;
  try { navigator.vibrate && navigator.vibrate([150, 80, 150]); } catch {}
  beep(660, 0.3, 880);
}
function startCountdown(deadline) {
  // 같은 차례에 새 상태가 오면 전달 지연만큼 조금 다를 뿐이니 세던 걸 그대로 둔다(10초 경고음도 다시 안 울리게)
  if (deadline && countdownAt && Math.abs(deadline - countdownAt) < 1500) return;
  clearInterval(countdownTimer); countdownAt = deadline;
  const el = $('timer');
  if (!deadline) { el.textContent = ''; return; }
  warned10 = false;
  const tick = () => {
    const s = Math.max(0, Math.ceil((deadline - Date.now()) / 1000));
    el.textContent = `⏱ ${s}초`; el.classList.toggle('urgent', s <= 10);
    if (s <= 10 && !warned10 && view && view.seat === view.turn) { warned10 = true; beep(440, 0.25); try { navigator.vibrate && navigator.vibrate([80, 60, 80]); } catch {} }
    if (s <= 0) clearInterval(countdownTimer);
  };
  tick(); countdownTimer = setInterval(tick, 250);
}

function renderSelectionBar() {
  const bar = $('selbar');
  if (selected.size === 0) { bar.classList.add('hidden'); return; }
  const byId = new Map([...view.table.flat(), ...view.rack].map(t => [t.id, t]));
  const ids = [...selected];
  const names = ids.slice(0, 3).map(id => tileLabel(byId.get(id))).join(', ') + (ids.length > 3 ? ` 외 ${ids.length - 3}장` : '');
  const onTable = new Set(view.table.flat().map(t => t.id));
  const fromTable = ids.some(id => onTable.has(id));
  bar.innerHTML = `<span class="sel-label">${esc(names)} 선택됨 — 끌어서 옮기세요. 더 누르면 같이 옮겨요.</span>
    ${fromTable ? '<button data-act="split">떼어서 따로 두기</button>' : ''}
    <button data-act="cancel" class="ghost">선택 해제</button>`;
  bar.classList.remove('hidden');
  if (fromTable) bar.querySelector('[data-act="split"]').addEventListener('click', () => { const move = [...selected]; selected.clear(); dispatch({ type: 'move', ids: move, to: { kind: 'new' } }); });
  bar.querySelector('[data-act="cancel"]').addEventListener('click', () => { selected.clear(); render(); });
}
function describeMove(v) {
  const idx = v.table.findIndex(set => set.some(t => lastMoved.has(t.id)));
  if (idx < 0) return '';
  const set = v.table[idx];
  const moved = set.filter(t => lastMoved.has(t.id)).map(tileLabel).join(', ');
  const rest = set.filter(t => !lastMoved.has(t.id));
  if (rest.length === 0) return `${moved} → 따로 두었어요`;
  const a = analyzeSet(set);
  const label = a.ok ? (a.kind === 'group' ? `${rest[0].joker ? set.find(t=>!t.joker).num : rest[0].num} 묶음` : `${COLOR_KO[(rest.find(t=>!t.joker)||set.find(t=>!t.joker)).color]} 연속 묶음`) : `${rest.slice(0,3).map(tileLabel).join(', ')} 옆`;
  return `${moved} → ${label}에 붙였어요 (${set.length}장)`;
}
function toggle(id) { selected.has(id) ? selected.delete(id) : selected.add(id); }
function setNetStatus(st) {
  const el = $('netStatus');
  if (st === 'ok') { el.textContent = ''; el.className = 'net'; }
  else if (st === 'connecting') { el.textContent = '연결 중…'; el.className = 'net warn'; }
  else { el.textContent = '연결 끊김 · 다시 연결 중…'; el.className = 'net bad'; }
}
function flash(msg) { const h = $('hint'); h.textContent = msg; h.className = 'hint bad'; }

// ========== 조작 ==========
function onSetClick(e, idx) {
  const tileNode = e.target.closest('.tile');
  if (tileNode) {
    // 바닥 타일을 이미 골라 둔 상태면 다른 바닥 타일도 같이 고르기(여러 묶음에서 한꺼번에 떼기). 내 타일만 골랐으면 그 묶음에 붙이기
    const id = Number(tileNode.dataset.id);
    const onTable = new Set(view.table.flat().map(t => t.id));
    if (selected.size === 0 || selected.has(id) || [...selected].some(s => onTable.has(s))) { toggle(id); return render(); }
  }
  if (selected.size === 0) return;
  moveActions([...selected], { kind: 'set', index: idx }).forEach(dispatch); selected.clear();
}
function computePlan() {
  const v = view; const me = v.players[v.seat];
  return planCpuTurn({ table: v.table, rack: v.rack, hasMelded: me.hasMelded });
}
function noPlayMessage() {
  const me = view.players[view.seat];
  return me.hasMelded ? '지금 낼 수 있는 조합이 안 보여요. "못 내면 뽑기"를 누르세요.' : '내 타일만으로 30점을 못 만들어요. "못 내면 뽑기"를 누르세요.';
}
$('autoPlayBtn').addEventListener('click', () => {
  const plan = computePlan();
  const hint = $('hint');
  if (plan.action === 'draw') { suggestIds.clear(); render(); hint.textContent = noPlayMessage(); hint.className = 'hint'; return; }
  const rackIds = new Set(view.rack.map(t => t.id));
  // 기존 묶음 번호는 덧붙이기만 하므로 안 바뀌고, 새 묶음은 뒤에 붙으니 미리 다 계산해도 안전
  const steps = [];
  for (const set of plan.table) {
    const mine = set.filter(t => rackIds.has(t.id)).map(t => t.id);
    if (!mine.length) continue;
    const rest = set.filter(t => !rackIds.has(t.id)).map(t => t.id);
    let to = { kind: 'new' };
    if (rest.length) {
      const idx = view.table.findIndex(s => rest.every(id => s.some(t => t.id === id)));
      if (idx < 0) continue;
      to = { kind: 'set', index: idx };
    }
    steps.push({ ids: mine, to });
  }
  suggestIds.clear();
  for (const st of steps) dispatch({ type: 'move', ids: st.ids, to: st.to });
  const placed = steps.reduce((n, st) => n + st.ids.length, 0);
  lastMoved = new Set(steps.flatMap(st => st.ids)); lastMovedAt = Date.now();
  if (mode === 'local') {
    render();
    const r = view.check;
    hint.textContent = `추천대로 ${placed}장 내려놓았어요. ${r && r.ok ? '확인하고 "내 차례 끝"을 누르세요.' : (r ? r.reason : '')}`;
    hint.className = 'hint ' + (r && r.ok ? 'good' : 'bad');
  } else {
    hint.textContent = `추천대로 ${placed}장 내려놓는 중…`; hint.className = 'hint good';
  }
});
$('suggestBtn').addEventListener('click', () => {
  const v = view;
  const plan = computePlan();
  const hint = $('hint');
  if (plan.action === 'draw') {
    suggestIds.clear(); render();
    hint.textContent = noPlayMessage();
    hint.className = 'hint'; return;
  }
  const rackIds = new Set(v.rack.map(t => t.id));
  const parts = [];
  suggestIds = new Set();
  for (const set of plan.table) {
    const mine = set.filter(t => rackIds.has(t.id));
    if (!mine.length) continue;
    mine.forEach(t => suggestIds.add(t.id));
    const rest = set.filter(t => !rackIds.has(t.id));
    const names = mine.map(tileLabel).join(', ');
    if (rest.length === 0) parts.push(`${names} → 새 묶음`);
    else parts.push(`${names} → ${rest.slice(0, 2).map(tileLabel).join(', ')} 묶음에`);
  }
  render();
  hint.textContent = '추천: ' + parts.join(' / ') + ' (깜빡이는 타일을 끌어다 놓으세요)';
  hint.className = 'hint good';
});
$('resetBtn').addEventListener('click', () => { selected.clear(); dispatch({ type: 'reset' }); });
$('undoBtn').addEventListener('click', () => { selected.clear(); dispatch({ type: 'undo' }); });
$('tidyBtn').addEventListener('click', () => { tidy = !tidy; render(); });
$('rowsBtn').addEventListener('click', () => { prefs.rows = prefs.rows === 'two' ? 'one' : 'two'; savePrefs(); render(); });
$('rackToggle').addEventListener('click', () => { rackCollapsed = !rackCollapsed; render(); });
$('zonesBtn').addEventListener('click', () => {
  prefs.zones = !prefs.zones;
  savePrefs(); render();
});

// ========== 이모지 반응(온라인) ==========
$('emojiBar').innerHTML = EMOJIS.map(e => `<button data-emoji="${e}">${e}</button>`).join('');
$('emojiBtn').addEventListener('click', () => $('emojiBar').classList.toggle('hidden'));
$('emojiBar').querySelectorAll('[data-emoji]').forEach(b => b.addEventListener('click', () => {
  $('emojiBar').classList.add('hidden');
  if (session) session.dispatch({ type: 'react', emoji: b.dataset.emoji });
}));
document.addEventListener('click', e => { if (!e.target.closest('#emojiBar') && !e.target.closest('#emojiBtn')) $('emojiBar').classList.add('hidden'); });
// ========== 채팅(온라인) ==========
let chatItems = [], chatSeen = 0, chatUnread = 0;
function myName() { return session ? session.name : ''; }
function chatOpen() { return !$('chatPanel').classList.contains('hidden'); }
function inLobby() { return !$('lobby').classList.contains('hidden'); }
function isWide() { return matchMedia('(min-width: 721px)').matches; }
function renderChat() {
  const me = myName();
  const html = chatItems.length
    ? chatItems.map(it => `<div class="msg${it.name === me ? ' mine' : ''}"><b>${esc(it.name)}</b><span>${esc(it.text)}</span></div>`).join('')
    : '<p class="muted small">아직 대화가 없어요.</p>';
  for (const id of ['chatList', 'lobbyChatList']) { $(id).innerHTML = html; $(id).scrollTop = $(id).scrollHeight; }
  $('chatBadge').textContent = chatUnread > 9 ? '9+' : String(chatUnread);
  $('chatBadge').classList.toggle('hidden', !chatUnread);
}
function onChat(items) {
  const me = myName();
  const fresh = items.filter(it => it.id > chatSeen);
  chatSeen = items.length ? items[items.length - 1].id : chatSeen;
  const history = !chatItems.length && fresh.length > 1;   // 들어오자마자 받은 지난 대화는 띄우지 않음
  chatItems = items;
  // 이모지 반응처럼 보낸 사람 포함 모두에게 화면 위에 띄운다(채팅창이나 대기방 대화 칸이 보이고 있으면 안 띄움)
  const shown = chatOpen() || (inLobby() && !isWide());
  if (!history && !shown) fresh.slice(-3).forEach(showChatToast);
  const others = fresh.filter(it => it.name !== me);
  if (!chatOpen() && others.length) {
    if (!shown) chatUnread += others.length;
    if (!history) { try { navigator.vibrate && navigator.vibrate(30); } catch {} }
  }
  renderChat();
}
function showChatToast(it) {
  const el = document.createElement('div'); el.className = 'reaction chat';
  el.innerHTML = `<b>${esc(it.name)}</b><span>${esc(it.text)}</span>`;
  el.addEventListener('click', () => toggleChat(true));
  $('reactions').appendChild(el);
  setTimeout(() => el.remove(), 4000);
}
function toggleChat(open = !chatOpen(), focus = true) {
  $('chatPanel').classList.toggle('hidden', !open);
  if (open) { chatUnread = 0; renderChat(); $('emojiBar').classList.add('hidden'); if (focus && matchMedia('(pointer: fine)').matches) setTimeout(() => $('chatInput').focus(), 0); }   // 폰은 키보드가 화면을 가려서 읽기만 할 땐 안 띄움
}
function resetChat() { chatItems = []; chatSeen = 0; chatUnread = 0; $('chatPanel').classList.add('hidden'); renderChat(); }
$('chatBtn').addEventListener('click', () => { toggleChat(); if (isWide()) { prefs.chatMin = !chatOpen(); savePrefs(); } });
$('chatClose').addEventListener('click', () => { toggleChat(false); if (isWide()) { prefs.chatMin = true; savePrefs(); } });
for (const [form, input] of [['chatForm', 'chatInput'], ['lobbyChatForm', 'lobbyChatInput']]) {
  $(form).addEventListener('submit', e => {
    e.preventDefault();
    const text = $(input).value.trim();
    if (!text || !session) return;
    session.dispatch({ type: 'chat', text });
    $(input).value = '';
  });
}
renderChat();
document.addEventListener('pointerdown', e => { if (chatOpen() && !isWide() && !e.target.closest('#chatPanel') && !e.target.closest('#chatBtn') && !e.target.closest('.reaction.chat')) toggleChat(false); });

function showReaction(r) {
  const el = document.createElement('div'); el.className = 'reaction';
  el.innerHTML = `<b>${esc(r.name)}</b><span class="e">${esc(r.emoji)}</span>`;
  $('reactions').appendChild(el);
  setTimeout(() => el.remove(), 2700);
  if (r.seat !== view.seat) { try { navigator.vibrate && navigator.vibrate(40); } catch {} }
}
$('sortBtn').addEventListener('click', () => {
  sortMode = sortMode === 'num' ? 'color' : 'num';
  saveLayout();
  render();
});
$('drawBtn').addEventListener('click', () => { selected.clear(); dispatch({ type: 'draw' }); });
$('endBtn').addEventListener('click', () => { selected.clear(); dispatch({ type: 'end' }); });
// PC 단축키. 마우스로 누른 버튼에 포커스가 남아 있으면 Enter·Space가 그 버튼까지 누르므로 기본 동작은 막는다
document.addEventListener('keydown', e => {
  if ($('game').classList.contains('hidden') || e.isComposing || e.altKey) return;
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
  if (document.querySelector('.modal:not(.hidden)')) return;
  const press = id => { e.preventDefault(); const b = $(id); if (!b.disabled && !b.classList.contains('hidden')) b.click(); };
  if (e.ctrlKey || e.metaKey) { if (e.code === 'KeyZ' && !e.shiftKey) press('undoBtn'); return; }
  if (e.key === 'Escape') { if (selected.size) { selected.clear(); render(); } }
  else if (e.key === 'Enter') press('endBtn');
  else if (e.code === 'Space') {
    // 뽑기는 이번 차례에 옮긴 걸 전부 되돌리니, 옮긴 게 있으면 실수로 누른 걸로 보고 막는다
    if (view && view.changed) { e.preventDefault(); flash('타일을 옮긴 상태라 Space로는 안 뽑아요. 정말 뽑으려면 버튼을 누르세요.'); }
    else press('drawBtn');
  }
  else if (e.code === 'KeyZ') press('undoBtn');
  else if (e.code === 'KeyS') press('sortBtn');
});

// ========== 종료 ==========
function renderOver(v) {
  clearInterval(countdownTimer); countdownAt = null;
  $('timer').textContent = ''; $('timer').classList.remove('urgent');   // 결과 화면엔 남은 시간이 의미 없음
  wasMyTurn = false; document.title = '루미큐브';
  const tileHtml = t => `<span class="tile ${t.joker ? 'joker' : esc(t.color)}">${t.joker ? '☺' : esc(t.num)}</span>`;
  $('finalTable').innerHTML = v.table.length
    ? v.table.map(s => { const a = analyzeSet(s); return `<div class="final-set">${(a.ok ? a.ordered : s).map(tileHtml).join('')}</div>`; }).join('')
    : '<p class="muted small">바닥에 낸 묶음이 없어요.</p>';
  const w = v.players[v.winner];
  const round = v.round || 1;
  $('roundInfo').textContent = `${round}판째 결과`;
  $('winnerText').textContent = `${w.name} 승리!`;
  const sign = n => (n > 0 ? '+' : '') + (Number(n) || 0);
  const multi = round > 1;
  $('scoreTable').innerHTML = `<tr><th>플레이어</th><th>남은 타일</th><th>이번 판</th>${multi ? '<th>누적</th><th>승</th>' : ''}</tr>` +
    v.players.map((p, i) => `<tr class="${i === v.winner ? 'winner' : ''}"><td>${esc(p.name)}</td><td>${Number(p.count) || 0}장</td><td>${sign(p.score)}</td>${multi ? `<td class="total">${sign(p.total || 0)}</td><td>${Number(p.wins) || 0}</td>` : ''}</tr>`).join('');
  const canRematch = mode !== 'client';
  $('rematchBtn').classList.toggle('hidden', !canRematch);
  $('rematchWait').classList.toggle('hidden', canRematch);
  show('over');
}
$('finalTableBtn').addEventListener('click', () => {
  const open = $('finalTable').classList.toggle('hidden') === false;
  $('finalTableBtn').textContent = open ? '마지막 바닥 접기' : '마지막 바닥 보기';
});
$('shareResultBtn').addEventListener('click', async () => {
  const v = view; if (!v) return;
  const c = document.createElement('canvas'); const W = 720, rowH = 64; const H = 200 + rowH * v.players.length + 60; c.width = W; c.height = H;
  const x = c.getContext('2d');
  x.fillStyle = '#15201a'; x.fillRect(0, 0, W, H); x.fillStyle = '#8fdb24'; x.fillRect(0, 0, W, 14);
  x.fillStyle = '#eef3ea'; x.font = 'bold 40px -apple-system, "Apple SD Gothic Neo", "Noto Sans KR", sans-serif'; x.textAlign = 'center';
  x.fillText(`🏆 ${v.players[v.winner].name} 승리!`, W / 2, 90);
  x.fillStyle = '#a9b8a5'; x.font = '22px -apple-system, "Apple SD Gothic Neo", sans-serif'; x.fillText(`루미큐브 · ${v.round || 1}판째 결과`, W / 2, 130);
  const multi = (v.round || 1) > 1;
  x.textAlign = 'left'; x.font = '24px -apple-system, "Apple SD Gothic Neo", sans-serif';
  const cols = multi ? [40, 330, 470, 600] : [40, 400, 560];
  x.fillStyle = '#a9b8a5'; ['플레이어', '남은 타일', '이번 판', '누적'].slice(0, cols.length).forEach((h, i) => x.fillText(h, cols[i], 180));
  v.players.forEach((p, i) => {
    const y = 180 + rowH * (i + 1);
    x.fillStyle = i === v.winner ? '#8fdb24' : '#eef3ea'; x.font = (i === v.winner ? 'bold ' : '') + '26px -apple-system, "Apple SD Gothic Neo", sans-serif';
    const vals = [p.name, `${p.count}장`, (p.score > 0 ? '+' : '') + p.score, multi ? (p.total > 0 ? '+' : '') + (p.total || 0) : null].filter(z => z !== null);
    vals.forEach((t, k) => x.fillText(String(t), cols[k], y));
  });
  x.fillStyle = '#5a6a5c'; x.font = '18px -apple-system, sans-serif'; x.fillText('icd09box.github.io/rummikub', 40, H - 24);
  const blob = await new Promise(r => c.toBlob(r, 'image/png'));
  const file = new File([blob], 'rummikub-result.png', { type: 'image/png' });
  if (navigator.canShare && navigator.canShare({ files: [file] })) { try { await navigator.share({ files: [file], title: '루미큐브 결과' }); return; } catch {} }
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'rummikub-result.png'; a.click();
});
$('rematchBtn').addEventListener('click', () => {
  selected.clear(); lastMoved.clear();
  if (mode === 'local') {
    const v = view;
    game = createGame(v.players.map(p => ({ name: p.name, type: p.type, level: p.level, total: p.total || 0, wins: p.wins || 0 })), Math.random, { round: (v.round || 1) + 1, first: Math.floor(Math.random() * v.players.length), handSize: localHand });
    lastHumanShown = -1; return showRoulette(game.players.map(p => p.name), game.turn, localFlow);
  }
  if (mode === 'host') session.rematch(true);
});
// 처음 화면으로: 방을 닫거나 나가고 진행 중인 표시를 모두 지운다(그만하기·🏠 공용)
function goSetup() {
  forgetJoin(); session && session.destroy(); session = null; view = null; playNo++;
  clearInterval(countdownTimer); countdownAt = null; document.title = '루미큐브'; $('status').textContent = ''; $('timer').textContent = '';
  hideNotice(); show('setup'); checkResume();
}
$('againBtn').addEventListener('click', goSetup);
// 위쪽 🏠: 어느 화면에서든 처음 화면으로. 게임 중이면 알림 띠의 '나가기'로 한 번 더 확인
$('homeBtn').addEventListener('click', () => {
  if (view && view.phase === 'playing') return showNotice(mode === 'host' ? '게임 중이에요. 나가면 방이 닫혀요.' : mode === 'client' ? '게임 중이에요. 나가면 내 자리가 비어요.' : '게임 중이에요. 그만할까요?', '나가기', goSetup, 6000);
  goSetup();
});

// 도움말
$('helpBtn').addEventListener('click', () => $('help').classList.remove('hidden'));
$('helpClose').addEventListener('click', () => { $('help').classList.add('hidden'); try { localStorage.setItem('rummi-help-seen', '1'); } catch {} });
$('help').addEventListener('click', e => { if (e.target === $('help')) $('helpClose').click(); });
$('symbolToggle').checked = prefs.symbols; $('alertToggle').checked = prefs.alert;
$('symbolToggle').addEventListener('change', () => { prefs.symbols = $('symbolToggle').checked; document.body.classList.toggle('symbols', prefs.symbols); savePrefs(); });
$('alertToggle').addEventListener('change', () => { prefs.alert = $('alertToggle').checked; savePrefs(); });
$('localToggle').checked = prefs.local;
$('tabLocal').classList.toggle('hidden', !prefs.local);
$('localToggle').addEventListener('change', () => {
  prefs.local = $('localToggle').checked; savePrefs();
  $('tabLocal').classList.toggle('hidden', !prefs.local);
  if (!prefs.local && $('tabLocal').classList.contains('active')) document.querySelector('[data-pane="paneHost"]').click();
});
$('lightToggle').checked = prefs.light;
$('lightToggle').addEventListener('change', () => { prefs.light = $('lightToggle').checked; document.body.classList.toggle('light', prefs.light); document.querySelector('meta[name="theme-color"]').content = prefs.light ? '#d9e6d3' : '#15201a'; savePrefs(); });
$('pinpointToggle').checked = prefs.pinpoint;
$('pinpointToggle').addEventListener('change', () => { prefs.pinpoint = $('pinpointToggle').checked; savePrefs(); if (view && view.phase === 'playing') render(); });
function maybeShowHelp() { let seen = false; try { seen = !!localStorage.getItem('rummi-help-seen'); } catch {} if (!seen) $('help').classList.remove('hidden'); }

renderSetupRows();
show('setup');
checkResume();
// 홈 화면 추가(PWA): 같은 기기 모드는 오프라인도 됨
if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
  navigator.serviceWorker.register('sw.js').then(reg => {
    // 새 버전이 설치되면 알림(게임 중엔 방해 안 되게 띠만)
    reg.addEventListener('updatefound', () => {
      const w = reg.installing; if (!w) return;
      w.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) showNotice('새 버전이 있어요.', '새로고침', () => location.reload()); });
    });
  }).catch(() => {});
}

// ========== 1v1(옛 둘이 한 판)로 같이 넘어가기 ==========
// 방장이 누르면 새 방 코드를 정해 참가자에게 알리고, 둘 다 1v1 대기방으로 간다(코드 입력 없이).
$('toDuoBtn').addEventListener('click', () => {
  if (!session || mode !== 'host' || session.destroyed) return;
  const code = makeCode(), name = session.name || $('hostName').value.trim() || '방장';
  session.handoff('duo', code);
  setTimeout(() => goTo('duo', 'host', code, name), 300);   // 참가자에게 알림이 먼저 가도록 잠깐 기다린다
});
// 1v1에서 넘어온 경우(모든 준비가 끝난 맨 끝에서 실행)
if (handoff) {
  $('resumeBox').classList.add('hidden');
  if (handoff.role === 'host') { $('hostName').value = handoff.name || ''; startHost(handoff.name || '방장', null, handoff.code); }
  else {
    $('joinCode').value = handoff.code; $('joinName').value = handoff.name || '';
    document.querySelector('[data-pane="paneJoin"]').click();
    joinTries = 8; $('joinBtn').click(); joinTries = 2;
  }
}
